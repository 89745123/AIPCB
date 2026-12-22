#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Render a routed PCB (input.json + routed.json) to a review PNG and/or SVG.

Usage
-----
    python scripts/render_board.py --input input.json --routed routed.json \
        --out out.png [--svg out.svg] [--title "标题"] [--width 1700] \
        [--no-pad-labels] [--no-net-labels] [--no-grid]

Features
--------
* Light sheet with title, subtitle, board outline, subtle metric grid,
  translucent hatched keepouts, pads (top/bottom/NC), class-coloured tracks
  (top solid, bottom dashed), vias, net/route labels and pad reference labels.
* Layer conventions: top tracks solid; bottom tracks dashed, slightly thinner
  and lighter. Pads are gold with a net-class-coloured border; bottom pads use
  a dashed outline; NC/obstacle pads are grey.
* Legend, route statistics (routes, total length, 90/45 degree bends, vias),
  net-class summary, scale bar and "units: mil, 1 mm = 39.37 mil" note.
* ``routed.json`` may be given without ``input.json`` (tracks/vias only; the
  board is then inferred from the routed bounding box plus margin).
* The PNG is rendered at 2x and downsampled for anti-aliasing; the optional
  SVG is produced from the same drawing calls (same primitives and text).

Only the Python standard library and Pillow are required.  The output is
deterministic (no timestamps / randomness).
"""

from __future__ import annotations

import argparse
import os
import sys

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

import render_lib as R  # noqa: E402


# ---------------------------------------------------------------------------
# Layout helpers
# ---------------------------------------------------------------------------

def choose_scale_bar(scale_px_per_mil, board_px_w):
    """Pick a round scale-bar length (mm) that reads well on the board."""
    max_len = max(80.0, 0.36 * board_px_w)
    for mm in (10, 20, 50, 100, 200, 500, 5, 2, 1):
        px = mm * R.MIL_PER_MM * scale_px_per_mil
        if 48.0 <= px <= max_len:
            return float(mm), px
    # Fallback: 10 mm, scaled down if the board is tiny.
    px = 10.0 * R.MIL_PER_MM * scale_px_per_mil
    return 10.0, max(20.0, min(px, max_len))


def draw_header(g, W, margin, title, subtitle):
    top = 32.0
    brand = "jlc-pcb-route · " + R.tr("PCB 布线可视化", "PCB routing visualizer")
    brand_size = 11.5
    brand_w, _ = g.measure(brand, brand_size)
    g.text(W - margin, top + 8.0, brand, size=brand_size, color=R.INK_FAINT, anchor="rt")

    # Accent bar + title
    g.rounded_rect(margin, top + 3.0, margin + 5.0, top + 33.0, radius=2.5, fill=R.INK)
    title_x = margin + 17.0
    title_size = 30.0
    max_title_w = (W - margin - brand_w - 28.0) - title_x
    title_show = g.fit_text(title, max_title_w, title_size, bold=True)
    title_w, title_h = g.measure(title_show, title_size, True)
    g.text(title_x, top, title_show, size=title_size, bold=True, color=R.INK, anchor="lt")

    sub_y = top + title_h + 8.0
    sub_size = 13.0
    sub_show = g.fit_text(subtitle, (W - 2.0 * margin) - 17.0, sub_size)
    _, sub_h = g.measure(sub_show, sub_size)
    g.text(title_x, sub_y, sub_show, size=sub_size, color=R.INK_MUTED, anchor="lt")

    divider_y = sub_y + sub_h + 18.0
    g.line(margin, divider_y, W - margin, divider_y, R.DIVIDER, 1.2)
    return divider_y


def draw_dimensions(g, board_px, case, view, label_bounds):
    """Dimension arrows + labels around the board outline (mm + mil)."""
    w_mil, h_mil, known = R.board_size_mil(case)
    if not known:
        return
    x0, y0, x1, y1 = board_px
    if x1 - x0 < 24.0 or y1 - y0 < 24.0:
        return
    # ---- width (above the board) ---------------------------------------
    yd = y0 - 22.0
    if yd - 19.0 >= label_bounds[1] + 1.0:
        g.line(x0, y0 - 6.0, x0, yd - 4.0, R.with_alpha(R.DIM_COLOR, 150), 1.0)
        g.line(x1, y0 - 6.0, x1, yd - 4.0, R.with_alpha(R.DIM_COLOR, 150), 1.0)
        g.line(x0, yd, x1, yd, R.DIM_COLOR, 1.1)
        g.polygon([(x0, yd), (x0 + 7.0, yd - 2.8), (x0 + 7.0, yd + 2.8)], fill=R.DIM_COLOR)
        g.polygon([(x1, yd), (x1 - 7.0, yd - 2.8), (x1 - 7.0, yd + 2.8)], fill=R.DIM_COLOR)
        label = f"{w_mil * R.MM_PER_MIL:.1f} mm · {R.fmt_num(w_mil)} mil"
        label = g.fit_text(label, max(40.0, (x1 - x0) - 14.0), 11.0)
        g.text((x0 + x1) / 2.0, yd - 6.0, label, size=11.0, color=R.DIM_TEXT,
               anchor="mb", halo=R.WHITE, halo_width=2.2)

    # ---- height (left of the board) ------------------------------------
    xd = x0 - 22.0
    l1 = f"{h_mil * R.MM_PER_MIL:.1f} mm"
    l2 = f"{R.fmt_num(h_mil)} mil"
    w1, _ = g.measure(l1, 11.0)
    w2, _ = g.measure(l2, 9.5)
    if xd - 8.0 - max(w1, w2) >= label_bounds[0] + 1.0:
        g.line(x0 - 6.0, y0, xd - 4.0, y0, R.with_alpha(R.DIM_COLOR, 150), 1.0)
        g.line(x0 - 6.0, y1, xd - 4.0, y1, R.with_alpha(R.DIM_COLOR, 150), 1.0)
        g.line(xd, y0, xd, y1, R.DIM_COLOR, 1.1)
        g.polygon([(xd, y0), (xd - 2.8, y0 + 7.0), (xd + 2.8, y0 + 7.0)], fill=R.DIM_COLOR)
        g.polygon([(xd, y1), (xd - 2.8, y1 - 7.0), (xd + 2.8, y1 - 7.0)], fill=R.DIM_COLOR)
        cy = (y0 + y1) / 2.0
        g.text(xd - 8.0, cy - 7.0, l1, size=11.0, color=R.DIM_TEXT, anchor="rm",
               halo=R.WHITE, halo_width=2.2)
        g.text(xd - 8.0, cy + 8.0, l2, size=9.5, color=R.DIM_TEXT, anchor="rm",
               halo=R.WHITE, halo_width=2.2)


def draw_footer(g, W, margin, footer_y, board_px, scale, case, dims_known):
    w_mil, h_mil, _ = R.board_size_mil(case)
    board_px_w = max(1.0, board_px[2] - board_px[0])
    bar_mm, bar_px = choose_scale_bar(scale, board_px_w)
    y = footer_y + 11.0
    x = margin
    g.line(x, y, x + bar_px, y, R.INK_SOFT, 2.4)
    g.line(x, y - 5.0, x, y + 5.0, R.INK_SOFT, 2.0)
    g.line(x + bar_px, y - 5.0, x + bar_px, y + 5.0, R.INK_SOFT, 2.0)
    bar_label = f"{R.fmt_num(bar_mm)} mm"
    g.text(x + bar_px + 9.0, y, bar_label, size=11.0, color=R.INK_SOFT, anchor="lm")
    blw, _ = g.measure(bar_label, 11.0)

    layers = case["board"]["layers"]
    totals = case["analysis"]["totals"]
    right_txt = (
        f"jlc-pcb-route · {layers} " + R.tr("层", "layer" if layers == 1 else "layers")
        + " · " + R.tr(f"{totals['route_count']} 条路径", f"{totals['route_count']} routes")
    )
    rw, _ = g.measure(right_txt, 10.5)
    g.text(W - margin, y, right_txt, size=10.5, color=R.INK_FAINT, anchor="rm")

    if dims_known:
        dims = (
            f"{w_mil * R.MM_PER_MIL:.1f} × {h_mil * R.MM_PER_MIL:.1f} mm "
            f"({R.fmt_num(w_mil)} × {R.fmt_num(h_mil)} mil)"
        )
    else:
        dims = R.tr("由走线包围盒推断", "inferred from routed bbox")
    note = R.tr(
        f"单位 units: mil · 1 mm = 39.37 mil · 板尺寸 board {dims}",
        f"units: mil · 1 mm = 39.37 mil · board {dims}",
    )
    note_x = x + bar_px + 9.0 + blw + 20.0
    max_note_w = (W - margin - rw - 24.0) - note_x
    if max_note_w > 80.0:
        note_show = g.fit_text(note, max_note_w, 11.0)
        g.text(note_x, y, note_show, size=11.0, color=R.INK_MUTED, anchor="lm")


def draw_sidebar(g, case, x, y, w, h, legend_items, stats_rows, class_rows):
    g.rounded_rect(x, y, x + w, y + h, radius=16.0, fill=R.PANEL_BG,
                   outline=R.PANEL_BORDER, width=1.2)
    ix = x + 20.0
    iw = w - 40.0
    cy = y + 16.0

    # ---- legend ---------------------------------------------------------
    cy = R.draw_section_title(g, ix, cy, "图例", "LEGEND", iw)
    for item in legend_items:
        row_cy = cy + 12.0
        R.draw_sample(g, item["kind"], ix, row_cy, color=item.get("color"), width=36.0)
        label = g.fit_text(item["label"], iw - 46.0, 11.5)
        g.text(ix + 46.0, row_cy, label, size=11.5, color="#334155", anchor="lm")
        cy += 24.0

    # ---- stats ----------------------------------------------------------
    cy += 20.0
    cy = R.draw_section_title(g, ix, cy, "统计", "STATS", iw)
    for label, value in stats_rows:
        row_cy = cy + 12.5
        lw, _ = g.measure(label, 11.5)
        value_show = g.fit_text(value, max(40.0, iw - lw - 14.0), 11.5)
        g.text(ix, row_cy, label, size=11.5, color=R.INK_MUTED, anchor="lm")
        g.text(ix + iw, row_cy, value_show, size=11.5, color=R.INK, anchor="rm")
        cy += 25.0

    # ---- net classes ----------------------------------------------------
    if class_rows:
        cy += 20.0
        cy = R.draw_section_title(g, ix, cy, "网络类", "NET CLASSES", iw)
        for info in class_rows:
            g.circle(ix + 5.0, cy + 9.5, 5.0, fill=info["color"])
            wtext = f"{R.fmt_num(info['width'])} mil" if info["width"] else ""
            ww = g.measure(wtext, 11.0)[0] if wtext else 0.0
            name = g.fit_text(info["display"], max(40.0, iw - 16.0 - ww - 10.0), 11.5, bold=True)
            g.text(ix + 16.0, cy + 1.0, name, size=11.5, bold=True, color=R.INK, anchor="lt")
            if wtext:
                g.text(ix + iw, cy + 2.0, wtext, size=11.0, color=R.INK_SOFT, anchor="rt")
            parts = []
            if info["observed"]:
                parts.append(R.tr("未定义", "observed"))
            if info["net_count"]:
                parts.append(f"{info['net_count']} " + R.tr("网络", "nets"))
            if info["policy"]:
                parts.append(info["policy"])
            if info["max_vias"] is not None:
                parts.append(f"maxVias {R.fmt_num(info['max_vias'])}")
            detail = g.fit_text(" · ".join(parts), iw - 16.0, 10.0)
            if detail:
                g.text(ix + 16.0, cy + 18.0, detail, size=10.0, color=R.INK_MUTED, anchor="lt")
            cy += 38.0


# ---------------------------------------------------------------------------
# Main rendering
# ---------------------------------------------------------------------------

def build_context(case, opts):
    """Compute the sheet layout (pure geometry, independent of the backend)."""
    W = int(opts["width"])
    margin = 40.0
    content_w = W - 2.0 * margin

    # Title / subtitle
    meta_title = case["meta"].get("title") or case["meta"].get("name") or ""
    title = (opts.get("title") or "").strip() or str(meta_title).strip() or case["name"]
    if not title:
        title = R.tr("PCB 布线总览", "PCB Routing Overview")
    title = " ".join(str(title).split())

    w_mil, h_mil, dims_known = R.board_size_mil(case)
    layers = case["board"]["layers"]
    totals = case["analysis"]["totals"]
    parts = []
    if case["name"] and case["name"] != title:
        parts.append(case["name"])
    parts.append(R.tr("PCB 布线总览", "PCB routing overview"))
    parts.append(R.tr(f"{layers} 层板", f"{layers}-layer board"))
    if dims_known:
        parts.append(
            f"{w_mil * R.MM_PER_MIL:.1f} × {h_mil * R.MM_PER_MIL:.1f} mm "
            f"({R.fmt_num(w_mil)} × {R.fmt_num(h_mil)} mil)"
        )
    else:
        parts.append(R.tr("板框由走线包围盒推断", "board inferred from routed bbox"))
    if totals["route_count"] or totals["track_count"]:
        parts.append(R.tr(
            f"{totals['route_count']} 条路径 / {totals['via_count']} 过孔",
            f"{totals['route_count']} routes / {totals['via_count']} vias",
        ))
    else:
        parts.append(R.tr("暂无走线", "no tracks"))
    if case["pads"]:
        parts.append(R.tr(f"{len(case['pads'])} 焊盘", f"{len(case['pads'])} pads"))
    subtitle = " · ".join(parts)

    # Header height (measured with the shared font book).
    title_h = R.FONTS.measure(title, 30.0, True)[1]
    sub_h = R.FONTS.measure(subtitle, 13.0)[1]
    header_bottom = 32.0 + title_h + 8.0 + sub_h + 18.0
    panel_top = header_bottom + 22.0

    # Sidebar items must be known to size the panel.
    legend_items = R.build_legend_items(case)
    stats_rows = R.build_stats_rows(case)
    class_rows = case["analysis"]["class_info"]

    def sidebar_h():
        h = 16.0
        h += 34.0 + 24.0 * len(legend_items)
        h += 20.0 + 34.0 + 25.0 * len(stats_rows)
        if class_rows:
            h += 20.0 + 34.0 + 38.0 * len(class_rows)
        h += 16.0
        return h

    sidebar_w = min(320.0, max(288.0, round(W * 0.18)))
    gap = 28.0
    panel_x = margin
    panel_y = panel_top
    panel_w = content_w - sidebar_w - gap
    sidebar_x = panel_x + panel_w + gap

    # Board area
    pad_l, pad_t, pad_r, pad_b = 88.0, 54.0, 28.0, 30.0
    inner_w = panel_w - pad_l - pad_r
    bounds = R.view_bounds(case)
    aspect = (bounds[2] - bounds[0]) / max(1e-6, bounds[3] - bounds[1])
    max_board_h = max(440.0, min(880.0, 0.52 * W))
    fit_w = inner_w
    fit_h = fit_w / aspect
    if fit_h > max_board_h:
        fit_h = max_board_h
        fit_w = fit_h * aspect
    board_panel_h = pad_t + fit_h + pad_b
    panel_h = max(board_panel_h, sidebar_h())
    board_x = panel_x + pad_l + (inner_w - fit_w) / 2.0
    board_y = panel_y + pad_t + (panel_h - pad_t - pad_b - fit_h) / 2.0
    view = R.View(bounds, (board_x, board_y, fit_w, fit_h))
    board_px = view.rect_px(*R.board_outline_mil(case, view))
    label_bounds = (panel_x + 10.0, panel_y + 10.0, panel_x + panel_w - 10.0, panel_y + panel_h - 10.0)

    footer_top = panel_y + panel_h + 20.0
    H = int(round(footer_top + 36.0))

    content_opts = {
        "grid": opts["grid"],
        "pad_labels": opts["pad_labels"],
        "net_labels": opts["net_labels"],
        "keepout_labels": True,
        "compact": False,
        "label_bounds": label_bounds,
    }
    return {
        "W": W,
        "H": H,
        "margin": margin,
        "title": title,
        "subtitle": subtitle,
        "panel_x": panel_x,
        "panel_y": panel_y,
        "panel_w": panel_w,
        "panel_h": panel_h,
        "sidebar_x": sidebar_x,
        "sidebar_w": sidebar_w,
        "footer_top": footer_top,
        "view": view,
        "board_px": board_px,
        "label_bounds": label_bounds,
        "legend_items": legend_items,
        "stats_rows": stats_rows,
        "class_rows": class_rows,
        "content_opts": content_opts,
        "dims_known": dims_known,
    }


def draw_sheet(g, case, ctx):
    W = ctx["W"]
    margin = ctx["margin"]
    g.rect(0, 0, W, ctx["H"], fill=R.PAGE_BG)

    draw_header(g, W, margin, ctx["title"], ctx["subtitle"])

    # Board panel card
    px, py, pw, ph = ctx["panel_x"], ctx["panel_y"], ctx["panel_w"], ctx["panel_h"]
    g.rounded_rect(px, py, px + pw, py + ph, radius=16.0, fill=R.PANEL_BG,
                   outline=R.PANEL_BORDER, width=1.2)
    R.draw_board_content(g, case, ctx["view"], ctx["content_opts"])
    draw_dimensions(g, ctx["board_px"], case, ctx["view"], ctx["label_bounds"])

    # Sidebar card
    draw_sidebar(g, case, ctx["sidebar_x"], py, ctx["sidebar_w"], ph,
                 ctx["legend_items"], ctx["stats_rows"], ctx["class_rows"])

    # Footer
    draw_footer(g, W, margin, ctx["footer_top"], ctx["board_px"],
                ctx["view"].scale, case, ctx["dims_known"])


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser():
    p = argparse.ArgumentParser(
        prog="render_board.py",
        description=(
            "把 input.json + routed.json 渲染成布线检查图（PNG，可选 SVG）。\n"
            "Render a routed PCB (input.json + routed.json) to a review PNG/SVG."
        ),
        epilog=(
            "示例 / examples:\n"
            "  python scripts/render_board.py --input input.json --routed routed.json --out out.png\n"
            "  python scripts/render_board.py --input input.json --routed routed.json --out out.png "
            "--svg out.svg --title \"ESP32-S3 控制板布线\"\n"
            "  python scripts/render_board.py --routed routed.json --out out.png   "
            "# routed-only: board inferred from bbox\n"
            "说明: units are mil; 1 mm = 39.37 mil; PNG width >= 1600 (default 1700)."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument("--input", metavar="INPUT_JSON", default=None,
                   help="input.json produced by the router (may be omitted when routed.json exists)")
    p.add_argument("--routed", metavar="ROUTED_JSON", default=None,
                   help="routed.json produced by the router (may be omitted to draw placement only)")
    p.add_argument("--out", metavar="OUT_PNG", required=True, help="output PNG path")
    p.add_argument("--svg", metavar="OUT_SVG", default=None, help="optional equivalent SVG output path")
    p.add_argument("--title", metavar="TEXT", default=None,
                   help="sheet title (default: routed.json meta.title, then input.json name)")
    p.add_argument("--width", type=int, default=1700,
                   help="output PNG width in pixels, minimum 1600 (default 1700); height is automatic")
    p.add_argument("--no-pad-labels", action="store_true", help="hide pad reference labels")
    p.add_argument("--no-net-labels", action="store_true", help="hide route/net labels")
    p.add_argument("--no-grid", action="store_true", help="hide the subtle 5 mm metric grid")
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

    if not args.input and not args.routed:
        parser.error("at least one of --input / --routed is required")
    if args.width < 1600:
        sys.stderr.write(
            f"note: --width {args.width} is below the 1600 px minimum; using 1600.\n"
        )
    width = max(1600, int(args.width))

    input_path = args.input
    routed_path = args.routed
    input_ok = bool(input_path) and os.path.isfile(input_path)
    routed_ok = bool(routed_path) and os.path.isfile(routed_path)
    if input_path and not input_ok:
        sys.stderr.write(f"warning: input file not found: {input_path}\n")
    if routed_path and not routed_ok:
        sys.stderr.write(f"warning: routed file not found: {routed_path}\n")
    if not input_ok and not routed_ok:
        sys.stderr.write(
            "error: nothing to render (neither --input nor --routed points to an existing file).\n"
        )
        return 2

    try:
        case = R.load_case(input_path if input_ok else None, routed_path if routed_ok else None)
    except (OSError, ValueError) as exc:
        sys.stderr.write(f"error: failed to read input: {exc}\n")
        return 2

    opts = {
        "width": width,
        "title": args.title,
        "grid": not args.no_grid,
        "pad_labels": not args.no_pad_labels,
        "net_labels": not args.no_net_labels,
    }
    ctx = build_context(case, opts)

    out_path = os.path.abspath(args.out)
    out_dir = os.path.dirname(out_path)
    try:
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
    except OSError as exc:
        sys.stderr.write(f"error: cannot create output directory {out_dir}: {exc}\n")
        return 2
    png = R.make_png_canvas(ctx["W"], ctx["H"], bg=R.PAGE_BG)
    draw_sheet(png, case, ctx)
    try:
        png.save(out_path)
    except OSError as exc:
        sys.stderr.write(f"error: cannot write PNG {out_path}: {exc}\n")
        return 2
    print(f"PNG {ctx['W']}x{ctx['H']} -> {out_path}")

    if args.svg:
        svg_path = os.path.abspath(args.svg)
        svg_dir = os.path.dirname(svg_path)
        try:
            if svg_dir:
                os.makedirs(svg_dir, exist_ok=True)
        except OSError as exc:
            sys.stderr.write(f"error: cannot create SVG directory {svg_dir}: {exc}\n")
            return 2
        svg = R.SvgCanvas(ctx["W"], ctx["H"], bg=R.PAGE_BG)
        draw_sheet(svg, case, ctx)
        try:
            svg.save(svg_path)
        except OSError as exc:
            sys.stderr.write(f"error: cannot write SVG {svg_path}: {exc}\n")
            return 2
        print(f"SVG {ctx['W']}x{ctx['H']} -> {svg_path}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
