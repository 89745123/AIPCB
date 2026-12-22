#!/usr/bin/env python3
"""render_eda.py — EDA-style (EasyEDA-like) preview: dark canvas, red top copper,
blue bottom copper, gold pads, grey vias.  Mirrors the reference look the user
showed (top red / bottom blue / 45° chamfered traces).

Usage:
  python scripts/render_eda.py --input input.json --routed routed.json --out board-eda.png [--title "..."]
Optional: --width 1600 (image width).
Only Pillow + stdlib; no other renderer dependency.
"""
import argparse
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

BG = (11, 13, 17)
BOARD = (15, 16, 20)
GRID = (26, 28, 34)
TOPC = (222, 34, 34)
BOTC = (32, 63, 224)
PADTOP = (200, 28, 28)
PADBOT = (30, 56, 200)
PADEDGE = (232, 195, 74)
NC = (120, 124, 132)
VIA = (168, 173, 180)
VIAH = (18, 19, 22)
KEEP = (224, 46, 46)
TEXT = (232, 236, 242)
MUTED = (140, 146, 158)
YELLOW = (232, 195, 74)


def load_font(size, bold=False):
    cands = [
        "C:/Windows/Fonts/msyhbd.ttc" if bold else "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
    ]
    for c in cands:
        try:
            if os.path.exists(c):
                return ImageFont.truetype(c, size)
        except Exception:
            pass
    return ImageFont.load_default()


def fnum(v, d=0.0):
    try:
        return float(v)
    except Exception:
        return d


def text_w(draw, s, font):
    try:
        b = draw.textbbox((0, 0), s, font=font)
        return b[2] - b[0], b[3] - b[1]
    except Exception:
        return len(s) * 6, 10


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--routed", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--title", default=None)
    ap.add_argument("--width", type=int, default=1600)
    args = ap.parse_args()
    inp = json.load(open(args.input, encoding="utf-8"))
    routed = json.load(open(args.routed, encoding="utf-8"))
    board = inp.get("board", {})
    BW = fnum(board.get("width"), 3937.0)
    BH = fnum(board.get("height"), 2165.0)
    W = max(1400, args.width)
    pad = 48
    header = 58
    footer = 42
    scale = (W - 2 * pad) / BW
    H = int(round(header + BH * scale + footer))
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)

    def X(x):
        return pad + fnum(x) * scale

    def Y(y):
        return header + (BH - fnum(y)) * scale

    # faint grid (100 mil)
    for gx in range(0, int(BW) + 1, 100):
        d.line([(X(gx), Y(0)), (X(gx), Y(BH))], fill=GRID, width=1)
    for gy in range(0, int(BH) + 1, 100):
        d.line([(X(0), Y(gy)), (X(BW), Y(gy))], fill=GRID, width=1)
    # board fill + outline
    x0, y0, x1, y1 = X(0), Y(BH), X(BW), Y(0)
    d.rectangle([x0, y0, x1, y1], fill=BOARD, outline=(150, 122, 40), width=2)

    # keepouts
    for k in board.get("keepouts", []):
        a = [X(k.get("x1", 0)), Y(k.get("y2", 0)), X(k.get("x2", 0)), Y(k.get("y1", 0))]
        d.rectangle(a, outline=KEEP, width=1)
        w = a[2] - a[0]
        h = a[3] - a[1]
        step = 10
        for off in range(-int(h), int(w), step):
            xa = max(0.0, off)
            xb = min(w, off + h)
            if xb <= xa:
                continue
            d.line([(a[0] + xa, a[1] + (xa - off)), (a[0] + xb, a[1] + (xb - off))], fill=(88, 26, 26), width=1)

    netclass = {}
    for n, spec in (inp.get("nets") or {}).items():
        netclass[n] = (spec or {}).get("class", "signal")

    def pad_xy(p):
        return X(p["x"]), Y(p["y"]), fnum(p.get("w"), 20) * scale, fnum(p.get("h"), 20) * scale

    # bottom tracks then top tracks (rounded joins)
    def draw_track(t):
        pts = [(X(p[0]), Y(p[1])) for p in t.get("points", [])]
        if len(pts) < 2:
            return
        col = TOPC if int(t.get("layer", 1)) == 1 else BOTC
        w = max(2, int(round(fnum(t.get("width"), 10) * scale)))
        try:
            d.line(pts, fill=col, width=w, joint="curve")
        except Exception:
            d.line(pts, fill=col, width=w)
        r = w / 2.0
        for (px, py) in pts:
            d.ellipse([px - r, py - r, px + r, py + r], fill=col)

    for t in routed.get("tracks", []):
        if int(t.get("layer", 1)) == 2:
            draw_track(t)
    for t in routed.get("tracks", []):
        if int(t.get("layer", 1)) == 1:
            draw_track(t)

    # pads
    for p in inp.get("pads", []):
        px, py, pw, ph = pad_xy(p)
        if pw <= 0 or ph <= 0:
            continue
        layer = int(p.get("layer", 1) or 1)
        net = p.get("net") or ""
        fill = PADTOP if layer == 1 else PADBOT
        if not net:
            fill = NC
        d.rectangle([px - pw / 2, py - ph / 2, px + pw / 2, py + ph / 2], fill=fill, outline=PADEDGE, width=1)

    # vias
    for v in routed.get("vias", []):
        at = v.get("at") or [0, 0]
        vx, vy = X(at[0]), Y(at[1])
        r = max(4.0, fnum(v.get("diameter"), 24) * scale / 2.0)
        d.ellipse([vx - r, vy - r, vx + r, vy + r], fill=VIA, outline=(90, 94, 100), width=1)
        h = max(1.4, r * 0.42)
        d.ellipse([vx - h, vy - h, vx + h, vy + h], fill=VIAH)

    # component refs (bbox centres) in gold, small
    byref = {}
    for p in inp.get("pads", []):
        r = p.get("ref")
        if not r:
            continue
        byref.setdefault(r, []).append(p)
    font_ref = load_font(max(9, int(round(10 * (W / 1600.0)))), bold=True)
    for r, ps in byref.items():
        xs = [p["x"] for p in ps]
        ys = [p["y"] for p in ps]
        cx = (min(xs) + max(xs)) / 2.0
        cy = (min(ys) + max(ys)) / 2.0
        bw = (max(xs) - min(xs)) * scale
        bh = (max(ys) - min(ys)) * scale
        if r.startswith("C") and r[1:].isdigit() and int(r[1:]) >= 10:
            continue
        if bw < 16 and bh < 16:
            continue
        tx, ty = X(cx), Y(cy)
        tw, th = text_w(d, r, font_ref)
        d.rectangle([tx - tw / 2 - 2, ty - th / 2 - 1, tx + tw / 2 + 2, ty + th / 2 + 2], fill=(15, 16, 20))
        d.text((tx, ty), r, font=font_ref, fill=YELLOW, anchor="mm")

    # title + footer stats
    title = args.title or (routed.get("meta", {}) or {}).get("title") or inp.get("name") or "PCB"
    font_t = load_font(20, bold=True)
    d.text((pad, 18), f"{title}  ·  EDA-style preview", font=font_t, fill=TEXT, anchor="lt")
    routes = routed.get("routes", [])
    vias = routed.get("vias", [])
    length = 0.0
    for t in routed.get("tracks", []):
        pts = t.get("points", [])
        for i in range(1, len(pts)):
            length += math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    b45 = sum(((r.get("bends") or {}).get("45", 0)) for r in routes)
    b90 = sum(((r.get("bends") or {}).get("90", 0)) for r in routes)
    b135 = sum(((r.get("bends") or {}).get("135", 0)) for r in routes)
    foot = f"{len(routes)} routes  ·  {len(routed.get('tracks', []))} tracks  ·  {len(vias)} vias  ·  {length:.1f} mil / {length * 0.0254:.1f} mm  ·  90°×{b90}  45°×{b45}  135°×{b135}"
    font_f = load_font(12)
    note = "top copper (red) · bottom copper (blue) · pads gold · vias grey · keepout hatched   |   generated by jlc-pcb-route"
    d.text((pad, H - 28), foot, font=font_f, fill=TEXT, anchor="lt")
    nw, _ = text_w(d, note, font_f)
    d.text((W - pad, H - 28), note, font=font_f, fill=MUTED, anchor="rt")
    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
    img.save(args.out)
    print(f"PNG {W}x{H} -> {args.out}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"render_eda error: {e}", file=sys.stderr)
        sys.exit(2)
