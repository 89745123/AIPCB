#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Render a contact sheet of routing test cases (small boards, usually 1 route).

Usage
-----
    python scripts/render_cases.py --dir <cases_dir> --out <sheet.png> [--cols 3] [--title "标题"]

``<cases_dir>`` is scanned for subdirectories.  Every subdirectory containing
``input.json`` and/or ``routed.json`` becomes one cell of the sheet; other
entries are skipped.  Each cell shows the board outline, pads (with reference
labels), obstacle/NC pads in grey, keepouts, routed tracks (top solid / bottom
dashed), vias and a caption with:

    case name · net
    relation: axis / dx / dy / exits
    pattern · length · 90° / 45° bends · vias

The caption takes relation/pattern from ``routes[0]`` and uses aggregate
length/bends/vias when a case contains several routes.  Missing fields fall
back to values derived from tracks/points (or "—"), so partial files render
instead of crashing.

Only the Python standard library and Pillow are required.  Output is
deterministic (no timestamps / randomness).
"""

from __future__ import annotations

import argparse
import math
import os
import sys

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

import render_lib as R  # noqa: E402

MARGIN = 40.0
GAP = 22.0
CELL_W = 492.0            # fixed cell width; 3 columns -> 1600 px sheet
VIEW_H = 256.0
CELL_PAD = 10.0
CAP_GAP = 10.0
CAP_H = 56.0
CELL_BOTTOM = 12.0
CELL_H = CELL_PAD + VIEW_H + CAP_GAP + CAP_H + CELL_BOTTOM  # 344


# ---------------------------------------------------------------------------
# Case discovery
# ---------------------------------------------------------------------------

def discover_cases(cases_dir):
    """Return (cases, skipped_names).  Deterministic natural ordering."""
    cases = []
    skipped = []
    try:
        entries = os.listdir(cases_dir)
    except OSError as exc:
        raise ValueError(f"cannot read directory {cases_dir}: {exc}") from exc
    for entry in sorted(entries, key=lambda name: (R.natural_key(name), name)):
        path = os.path.join(cases_dir, entry)
        if not os.path.isdir(path):
            continue
        if entry.startswith(".") or entry == "__pycache__":
            continue
        input_path = os.path.join(path, "input.json")
        routed_path = os.path.join(path, "routed.json")
        has_input = os.path.isfile(input_path)
        has_routed = os.path.isfile(routed_path)
        if not has_input and not has_routed:
            skipped.append(entry)
            continue
        try:
            case = R.load_case(input_path if has_input else None,
                               routed_path if has_routed else None)
        except (OSError, ValueError) as exc:
            sys.stderr.write(f"warning: skipping case '{entry}': {exc}\n")
            skipped.append(entry)
            continue
        case["dir_name"] = entry
        cases.append(case)
    return cases, skipped


# ---------------------------------------------------------------------------
# Caption text
# ---------------------------------------------------------------------------

def relation_line(case):
    summaries = case["analysis"]["summaries"]
    if not summaries:
        return R.tr("relation —（无 routes / tracks）", "relation — (no routes / tracks)")
    rv = R.relation_view(summaries[0])
    parts = [f"axis {rv['axis']}"]
    if rv["dx"] is not None:
        parts.append(f"dx {R.fmt_num(rv['dx'])}")
    if rv["dy"] is not None:
        parts.append(f"dy {R.fmt_num(rv['dy'])}")
    if rv["exits_text"]:
        parts.append("exits " + rv["exits_text"])
    return "relation: " + " · ".join(parts)


def stats_line(case):
    summaries = case["analysis"]["summaries"]
    totals = case["analysis"]["totals"]
    if summaries:
        s0 = summaries[0]
        pattern = s0["pattern"] or "—"
        if len(summaries) > 1:
            length = totals["length"]
            b90 = totals["bends90"]
            b45 = totals["bends45"]
            vias = totals["via_count"]
            len_label = "total len"
        else:
            length = s0["length"]
            b90 = s0["bends90"]
            b45 = s0["bends45"]
            # totals falls back to len(vias) when routes do not carry viaCount
            vias = totals["via_count"]
            len_label = "len"
    else:
        pattern = "—"
        length = 0.0
        b90 = 0
        b45 = 0
        vias = totals["via_count"]
        len_label = "len"
    return " · ".join([
        f"pattern {pattern}",
        f"{len_label} {R.fmt_len_pair(length)}",
        f"90° {b90}",
        f"45° {b45}",
        f"via {vias}",
    ])


# ---------------------------------------------------------------------------
# Sheet layout
# ---------------------------------------------------------------------------

def build_sheet_legend(cases):
    items = [
        {"kind": "class", "color": R.CLASS_COLORS["high_speed"], "label": R.tr("高速 high_speed", "high_speed")},
        {"kind": "class", "color": R.CLASS_COLORS["power"], "label": R.tr("电源 power", "power")},
        {"kind": "class", "color": R.CLASS_COLORS["signal"], "label": R.tr("信号 signal", "signal")},
    ]
    custom = []
    for case in cases:
        for info in case["analysis"].get("class_info", []):
            c = info["name"]
            if c not in R.CLASS_ORDER and c not in custom:
                custom.append(c)
    for c in custom:
        items.append({"kind": "class", "color": R.UNKNOWN_CLASS_COLOR, "label": c})
    items.append({"kind": "class", "color": R.UNKNOWN_CLASS_COLOR,
                  "label": R.tr("未知 unknown", "unknown")})
    items.append({"kind": "top", "label": R.tr("顶层走线 L1", "top track L1")})
    items.append({"kind": "bottom", "label": R.tr("底层走线 L2 · 虚线", "bottom track L2 · dashed")})
    items.append({"kind": "via", "label": R.tr("过孔 via", "via")})
    items.append({"kind": "pad", "label": R.tr("焊盘 · 类色边框", "pad · class border")})
    if any(p["layer"] != 1 for c in cases for p in c["pads"]):
        items.append({"kind": "pad_bottom", "label": R.tr("底层焊盘 L2", "bottom pad L2")})
    if any(R.is_nc_net(p["net"]) for c in cases for p in c["pads"]):
        items.append({"kind": "pad_nc", "label": R.tr("障碍 / NC 焊盘", "obstacle / NC pad")})
    items.append({"kind": "keepout", "label": R.tr("禁布区 keepout", "keepout")})
    return items


def layout_legend(items, inner_w):
    """Wrap legend items into rows; returns list of rows of (item, x_off, width)."""
    rows = []
    row = []
    x = 0.0
    spacing = 20.0
    for it in items:
        tw, _ = R.FONTS.measure(it["label"], 10.5)
        iw = 30.0 + 7.0 + tw
        if row and x + iw > inner_w + 0.01:
            rows.append(row)
            row = []
            x = 0.0
        row.append((it, x, iw))
        x += iw + spacing
    if row:
        rows.append(row)
    return rows


def build_context(cases, cols_arg, title_arg):
    n = len(cases)
    cols_requested = max(1, int(cols_arg))
    # Keep the cell width fixed (~492 px, matching the 480 px brief); fewer
    # cases than --cols simply yields a narrower sheet with fewer columns.
    cols = max(1, min(cols_requested, n))
    cell_w = CELL_W
    W = int(round(2.0 * MARGIN + cols * cell_w + (cols - 1) * GAP))
    content_w = W - 2.0 * MARGIN
    rows = int(math.ceil(n / float(cols)))

    title = (title_arg or "").strip() or R.tr("PCB 布线案例集", "PCB Routing Cases")
    title = " ".join(title.split())
    subtitle = R.tr(
        f"{n} 个案例 · 每格显示板框 / 焊盘 / 走线 / 过孔 / 禁布区 + relation 摘要 · 每格按各自板框缩放 · 单位 mil (1 mm = 39.37 mil)",
        f"{n} cases · each cell: outline / pads / tracks / vias / keepout + relation summary · scaled per board · units: mil (1 mm = 39.37 mil)",
    )

    title_h = R.FONTS.measure(title, 30.0, True)[1]
    sub_h = R.FONTS.measure(subtitle, 13.0)[1]
    header_bottom = 32.0 + title_h + 8.0 + sub_h + 18.0
    legend_top = header_bottom + 22.0

    legend_items = build_sheet_legend(cases)
    legend_inner_w = content_w - 28.0
    legend_rows = layout_legend(legend_items, legend_inner_w)
    legend_h = 12.0 + 24.0 * len(legend_rows) + 8.0

    cells_top = legend_top + legend_h + 22.0
    cells_bottom = cells_top + rows * CELL_H + (rows - 1) * GAP
    footer_top = cells_bottom + 20.0
    H = int(round(footer_top + 36.0))

    cells = []
    for i, case in enumerate(cases):
        row = i // cols
        col = i % cols
        cells.append({
            "index": i,
            "case": case,
            "x": MARGIN + col * (cell_w + GAP),
            "y": cells_top + row * (CELL_H + GAP),
            "w": cell_w,
            "h": CELL_H,
        })

    return {
        "W": W,
        "H": H,
        "n": n,
        "cols": cols,
        "cols_requested": cols_requested,
        "rows": rows,
        "title": title,
        "subtitle": subtitle,
        "legend_top": legend_top,
        "legend_h": legend_h,
        "legend_rows": legend_rows,
        "cells_top": cells_top,
        "footer_top": footer_top,
        "cells": cells,
        "margin": MARGIN,
    }


# ---------------------------------------------------------------------------
# Drawing
# ---------------------------------------------------------------------------

def draw_header(g, ctx):
    W = ctx["W"]
    margin = ctx["margin"]
    top = 32.0
    brand = f"jlc-pcb-route · {ctx['n']} " + R.tr("个案例", "cases")
    brand_size = 11.5
    brand_w, _ = g.measure(brand, brand_size)
    g.text(W - margin, top + 8.0, brand, size=brand_size, color=R.INK_FAINT, anchor="rt")

    g.rounded_rect(margin, top + 3.0, margin + 5.0, top + 33.0, radius=2.5, fill=R.INK)
    title_x = margin + 17.0
    max_title_w = (W - margin - brand_w - 28.0) - title_x
    title_show = g.fit_text(ctx["title"], max_title_w, 30.0, bold=True)
    _, title_h = g.measure(title_show, 30.0, True)
    g.text(title_x, top, title_show, size=30.0, bold=True, color=R.INK, anchor="lt")

    sub_y = top + title_h + 8.0
    sub_show = g.fit_text(ctx["subtitle"], (W - 2.0 * margin) - 17.0, 13.0)
    _, sub_h = g.measure(sub_show, 13.0)
    g.text(title_x, sub_y, sub_show, size=13.0, color=R.INK_MUTED, anchor="lt")

    divider_y = sub_y + sub_h + 18.0
    g.line(margin, divider_y, W - margin, divider_y, R.DIVIDER, 1.2)
    return divider_y


def draw_legend(g, ctx):
    x = ctx["margin"]
    y = ctx["legend_top"]
    w = ctx["W"] - 2.0 * ctx["margin"]
    h = ctx["legend_h"]
    g.rounded_rect(x, y, x + w, y + h, radius=12.0, fill=R.PANEL_BG,
                   outline=R.PANEL_BORDER, width=1.2)
    for ri, row in enumerate(ctx["legend_rows"]):
        cy = y + 12.0 + ri * 24.0 + 12.0
        for it, xoff, _iw in row:
            sx = x + 14.0 + xoff
            R.draw_sample(g, it["kind"], sx, cy, color=it.get("color"), width=30.0, compact=True)
            g.text(sx + 37.0, cy, it["label"], size=10.5, color="#334155", anchor="lm")


def draw_cell(g, cell):
    case = cell["case"]
    x, y, w, h = cell["x"], cell["y"], cell["w"], cell["h"]
    idx = cell["index"]
    summaries = case["analysis"]["summaries"]

    # Card
    g.rounded_rect(x, y, x + w, y + h, radius=14.0, fill=R.PANEL_BG,
                   outline=R.PANEL_BORDER, width=1.2)

    # Viewport
    vp_x = x + CELL_PAD
    vp_y = y + CELL_PAD
    vp_w = w - 2.0 * CELL_PAD
    vp_h = VIEW_H
    g.rounded_rect(vp_x, vp_y, vp_x + vp_w, vp_y + vp_h, radius=10.0,
                   fill="#f8fafc", outline="#edf1f5", width=1.0)

    # Board drawing
    view_rect = (vp_x + 6.0, vp_y + 6.0, vp_w - 12.0, vp_h - 12.0)
    view = R.compute_view(case, view_rect)
    content_opts = {
        "grid": False,
        "pad_labels": True,
        "net_labels": False,
        "keepout_labels": True,
        "compact": True,
        "label_bounds": (vp_x + 2.0, vp_y + 2.0, vp_x + vp_w - 2.0, vp_y + vp_h - 2.0),
    }
    R.draw_board_content(g, case, view, content_opts)

    # ---- caption --------------------------------------------------------
    cap_y = vp_y + vp_h + CAP_GAP
    inner_x = x + 12.0
    inner_right = x + w - 12.0

    # net pill (right side of line 1)
    pill_rect = None
    if summaries:
        s0 = summaries[0]
        net = s0.get("net") or ""
        if net:
            text = net + (f" +{len(summaries) - 1}" if len(summaries) > 1 else "")
            size = 10.5
            text = g.fit_text(text, max(60.0, w * 0.42), size) or "…"
            tw, th = g.measure(text, size, False)
            dot = 5.5
            pad_x = 6.0
            pw = pad_x * 2 + dot + 4.0 + tw
            ph = 19.0
            px = inner_right - pw
            py = cap_y - 2.0
            color = R.parse_color(R.class_color(s0.get("class") or case["class_by_net"].get(net, "")))
            R.draw_pill(g, px, py, pw, ph, border=color, fill_alpha=240,
                        border_alpha=160, border_width=1.1)
            g.circle(px + pad_x + dot / 2.0, py + ph / 2.0, 2.6, fill=color)
            g.text(px + pad_x + dot + 4.0, py + (ph - th) / 2.0, text,
                   size=size, color=R.darken(color, 0.72), anchor="lt")
            pill_rect = (px, py, px + pw, py + ph)

    # index badge + case name (left side of line 1)
    badge_w, badge_h = 24.0, 17.0
    g.rounded_rect(inner_x, cap_y, inner_x + badge_w, cap_y + badge_h, radius=5.0,
                   fill="#eef2f6")
    g.text(inner_x + badge_w / 2.0, cap_y + badge_h / 2.0, f"{idx + 1:02d}",
           size=9.5, bold=True, color="#475569", anchor="mm")
    name_x = inner_x + badge_w + 8.0
    name_right = (pill_rect[0] - 10.0) if pill_rect else inner_right
    max_name_w = name_right - name_x
    if max_name_w >= 24.0:
        name = case.get("dir_name") or case.get("name") or f"case {idx + 1}"
        name_show = g.fit_text(name, max_name_w, 15.0, bold=True)
        g.text(name_x, cap_y, name_show, size=15.0, bold=True, color=R.INK, anchor="lt")

    # relation + stats lines
    cap_w = inner_right - inner_x
    rel = g.fit_text(relation_line(case), cap_w, 11.0)
    g.text(inner_x, cap_y + 24.0, rel, size=11.0, color=R.INK_SOFT, anchor="lt")
    stats = g.fit_text(stats_line(case), cap_w, 11.0)
    g.text(inner_x, cap_y + 42.0, stats, size=11.0, color=R.INK_MUTED, anchor="lt")


def draw_footer(g, ctx):
    y = ctx["footer_top"] + 11.0
    W = ctx["W"]
    margin = ctx["margin"]
    right_txt = (
        f"{ctx['n']} cases · {ctx['rows']} 行 × {ctx['cols']} 列"
        if R.FONTS.cjk else f"{ctx['n']} cases · {ctx['rows']} rows × {ctx['cols']} cols"
    )
    rw, _ = g.measure(right_txt, 10.5)
    g.text(W - margin, y, right_txt, size=10.5, color=R.INK_FAINT, anchor="rm")

    note = R.tr(
        "单位 units: mil · 1 mm = 39.37 mil · 每格独立缩放 (per-cell scale) · 由 jlc-pcb-route 生成",
        "units: mil · 1 mm = 39.37 mil · per-cell scale · generated by jlc-pcb-route",
    )
    max_w = (W - margin - rw - 24.0) - margin
    if max_w > 80.0:
        g.text(margin, y, g.fit_text(note, max_w, 11.0), size=11.0,
               color=R.INK_MUTED, anchor="lm")


def draw_sheet(g, ctx):
    W = ctx["W"]
    g.rect(0, 0, W, ctx["H"], fill=R.PAGE_BG)
    draw_header(g, ctx)
    draw_legend(g, ctx)
    for cell in ctx["cells"]:
        draw_cell(g, cell)
    draw_footer(g, ctx)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser():
    p = argparse.ArgumentParser(
        prog="render_cases.py",
        description=(
            "把一组布线案例目录（每个子目录含 input.json / routed.json）拼成一张对比图。\n"
            "Render a contact sheet of routing cases (one cell per subdirectory)."
        ),
        epilog=(
            "示例 / examples:\n"
            "  python scripts/render_cases.py --dir cases --out cases.png --cols 3\n"
            "说明: <cases_dir> 的子目录需含 input.json 和/或 routed.json；其他目录会被跳过。\n"
            "      单位 mil；每格独立按板框缩放；无案例时以非零状态退出。"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument("--dir", metavar="CASES_DIR", required=True, help="directory containing case subdirectories")
    p.add_argument("--out", metavar="OUT_PNG", required=True, help="output contact-sheet PNG path")
    p.add_argument("--cols", type=int, default=3, help="number of columns (default 3)")
    p.add_argument("--title", metavar="TEXT", default=None, help="optional sheet title")
    return p


def main(argv=None):
    # Avoid UnicodeEncodeError on legacy consoles when printing non-ASCII paths.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.cols < 1:
        parser.error("--cols must be >= 1")

    cases_dir = args.dir
    if not os.path.isdir(cases_dir):
        sys.stderr.write(f"error: cases directory not found: {cases_dir}\n")
        return 2
    try:
        cases, skipped = discover_cases(cases_dir)
    except ValueError as exc:
        sys.stderr.write(f"error: {exc}\n")
        return 2
    if not cases:
        sys.stderr.write(
            f"error: no cases found under {cases_dir}\n"
            "       expected subdirectories containing input.json and/or routed.json\n"
        )
        if skipped:
            sys.stderr.write("       skipped entries: " + ", ".join(skipped[:20]) + "\n")
        return 2
    if skipped:
        shown = ", ".join(skipped[:12]) + (" …" if len(skipped) > 12 else "")
        sys.stderr.write(f"note: skipped {len(skipped)} non-case/invalid entr{'y' if len(skipped) == 1 else 'ies'}: {shown}\n")
    if len(cases) < args.cols:
        sys.stderr.write(
            f"note: --cols {args.cols} > {len(cases)} cases; using {len(cases)} column(s).\n"
        )

    ctx = build_context(cases, args.cols, args.title)

    out_path = os.path.abspath(args.out)
    out_dir = os.path.dirname(out_path)
    try:
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
    except OSError as exc:
        sys.stderr.write(f"error: cannot create output directory {out_dir}: {exc}\n")
        return 2
    png = R.make_png_canvas(ctx["W"], ctx["H"], bg=R.PAGE_BG)
    draw_sheet(png, ctx)
    try:
        png.save(out_path)
    except OSError as exc:
        sys.stderr.write(f"error: cannot write PNG {out_path}: {exc}\n")
        return 2
    print(f"PNG {ctx['W']}x{ctx['H']} -> {out_path}")
    print(f"cases: {ctx['n']} ({ctx['cols']} cols x {ctx['rows']} rows)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
