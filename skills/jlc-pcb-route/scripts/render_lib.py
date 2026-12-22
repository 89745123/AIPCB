#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Shared rendering helpers for the optional jlc-pcb-route visualization scripts.

Only the Python standard library and Pillow are required.

Coordinate conventions
----------------------
* Geometry in ``input.json`` / ``routed.json`` is in mil with the PCB y axis
  pointing up (already converted for image use).
* :class:`View` maps board coordinates (mil, y-up) to logical image pixels
  (y-down); ``PngCanvas`` renders at a supersampled resolution and downsamples
  with LANCZOS, while ``SvgCanvas`` emits an equivalent vector document from
  the exact same drawing calls.

The module is deterministic: no randomness, no timestamps, stable ordering.
"""

from __future__ import annotations

import json
import math
import os
import sys
from xml.sax.saxutils import escape as xml_escape

try:  # Pillow is the only third-party dependency.
    from PIL import Image, ImageDraw, ImageFont
except Exception as exc:  # pragma: no cover - environment guard
    sys.stderr.write(
        "error: Pillow is required for the jlc-pcb-route render scripts "
        "(python -m pip install pillow)\n"
        f"       import failure: {exc}\n"
    )
    raise SystemExit(2)

MIL_PER_MM = 39.37
MM_PER_MIL = 1.0 / MIL_PER_MM


# ---------------------------------------------------------------------------
# Palette
# ---------------------------------------------------------------------------

PAGE_BG = "#f4f6f9"
PANEL_BG = "#ffffff"
PANEL_BORDER = "#dfe5ec"
BOARD_BG = "#f2f7f2"
BOARD_BORDER = "#334155"
GRID_COLOR = (148, 163, 184, 42)

INK = "#1f2937"
INK_SOFT = "#475569"
INK_MUTED = "#64748b"
INK_FAINT = "#94a3b8"
DIVIDER = "#e6ebf1"

CLASS_COLORS = {
    "high_speed": "#e74c3c",  # red / orange
    "power": "#2e86de",       # blue
    "signal": "#27ae60",      # green
}
UNKNOWN_CLASS_COLOR = "#7f8c8d"
CLASS_ORDER = ("high_speed", "power", "signal")

PAD_FILL = "#f0d78c"
PAD_FILL_BOTTOM = "#f7efd8"
NC_FILL = "#dfe3e8"
NC_FILL_BOTTOM = "#e9ecf0"
NC_BORDER = "#98a2b3"

VIA_GOLD = "#e6b93f"
VIA_RING = "#6b5210"
VIA_HOLE = "#33383d"

KEEPOUT_RED = "#e74c3c"
KEEPOUT_BORDER = "#c0392b"
KEEPOUT_TEXT = "#b03a2e"

WHITE = "#ffffff"
DIM_COLOR = "#94a3b8"
DIM_TEXT = "#64748b"


# ---------------------------------------------------------------------------
# Colour helpers (all colours become (r, g, b, a) tuples internally)
# ---------------------------------------------------------------------------

def parse_color(color, alpha=None):
    """Return an ``(r, g, b, a)`` tuple for a hex string or RGB/RGBA tuple."""
    if color is None:
        color = "#000000"
    if isinstance(color, str):
        s = color.strip()
        if s.startswith("#"):
            h = s[1:]
            if len(h) == 3:
                h = "".join(ch * 2 for ch in h)
            if len(h) == 6:
                r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
                a = 255
            elif len(h) == 8:
                r, g, b, a = (int(h[i:i + 2], 16) for i in (0, 2, 4, 6))
            else:
                raise ValueError(f"bad colour {color!r}")
            return (r, g, b, 255 if alpha is None else _clamp255(alpha))
    if isinstance(color, (tuple, list)):
        if len(color) == 4:
            r, g, b, a = color
        elif len(color) == 3:
            r, g, b = color
            a = 255
        else:
            raise ValueError(f"bad colour {color!r}")
        return (
            _clamp255(r),
            _clamp255(g),
            _clamp255(b),
            _clamp255(a if alpha is None else alpha),
        )
    raise ValueError(f"bad colour {color!r}")


def _clamp255(v):
    try:
        return max(0, min(255, int(round(float(v)))))
    except (TypeError, ValueError):
        return 0


def with_alpha(color, alpha):
    r, g, b, _ = parse_color(color)
    return (r, g, b, _clamp255(alpha))


def mix(c1, c2, t):
    """Linear blend between two colours; alpha follows ``c1``."""
    r1, g1, b1, a1 = parse_color(c1)
    r2, g2, b2, _ = parse_color(c2)
    t = max(0.0, min(1.0, float(t)))
    return (
        int(round(r1 + (r2 - r1) * t)),
        int(round(g1 + (g2 - g1) * t)),
        int(round(b1 + (b2 - b1) * t)),
        a1,
    )


def darken(color, factor=0.75):
    r, g, b, a = parse_color(color)
    return (_clamp255(r * factor), _clamp255(g * factor), _clamp255(b * factor), a)


def color_to_hex_alpha(color):
    r, g, b, a = parse_color(color)
    return f"#{r:02x}{g:02x}{b:02x}", a


# ---------------------------------------------------------------------------
# Fonts
# ---------------------------------------------------------------------------

FONT_CANDIDATES = {
    "regular": [
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/msyh.ttf",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/simsun.ttc",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/Library/Fonts/Arial.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
    ],
    "bold": [
        "C:/Windows/Fonts/msyhbd.ttc",
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/Library/Fonts/Arial Bold.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    ],
}

_CJK_HINTS = (
    "msyh", "simhei", "simsun", "yahei", "notosanscjk", "sourcehansans",
    "wqy", "pingfang", "hiragino", "stheiti", "heiti", "songti", "noto sans cjk",
)


class FontBook:
    """Resolve CJK-capable fonts with graceful fallbacks and cache faces."""

    def __init__(self):
        self.regular_path = self._first_existing(FONT_CANDIDATES["regular"])
        self.bold_path = self._first_existing(FONT_CANDIDATES["bold"]) or self.regular_path
        self.cjk = self._is_cjk(self.regular_path) or self._is_cjk(self.bold_path)
        self._cache = {}

    @staticmethod
    def _first_existing(paths):
        for p in paths:
            try:
                if os.path.isfile(p):
                    return p
            except OSError:
                continue
        return None

    @staticmethod
    def _is_cjk(path):
        if not path:
            return False
        low = path.replace("\\", "/").lower()
        return any(h in low for h in _CJK_HINTS)

    def _path(self, bold):
        if bold and self.bold_path:
            return self.bold_path
        return self.regular_path

    def font(self, size, bold=False, ss=1):
        """Return a Pillow font at ``size * ss`` pixels."""
        px = max(1, int(round(float(size) * float(ss))))
        key = (px, bool(bold))
        cached = self._cache.get(key)
        if cached is not None:
            return cached
        path = self._path(bold)
        face = None
        if path:
            try:
                face = ImageFont.truetype(path, px)
            except Exception:
                face = None
        if face is None:
            try:
                face = ImageFont.load_default(size=px)
            except Exception:
                face = ImageFont.load_default()
        self._cache[key] = face
        return face

    def measure(self, text, size, bold=False):
        """Logical ``(width, height)`` of a single line of text."""
        text = "" if text is None else str(text)
        if not text:
            return (0.0, 0.0)
        face = self.font(size, bold, 1)
        try:
            b = face.getbbox(text, anchor="lt")
            return (float(b[2] - b[0]), float(b[3] - b[1]))
        except Exception:
            try:
                return (float(face.getlength(text)), float(size) * 1.25)
            except Exception:
                return (len(text) * float(size) * 0.6, float(size) * 1.25)

    def baseline_delta(self, size, bold, anchor):
        """Offset from a Pillow anchor y to the SVG alphabetic baseline y."""
        face = self.font(size, bold, 1)
        try:
            ascent, _descent = face.getmetrics()
        except Exception:
            ascent = float(size)
        ref = "Ag图" if self.cjk else "Ag"
        try:
            la = face.getbbox(ref, anchor="la")
            an = face.getbbox(ref, anchor=anchor)
            return float(an[3] - la[3]) + float(ascent)
        except Exception:
            return float(ascent)


FONTS = FontBook()


def tr(zh, en):
    """Pick the Chinese or English UI string depending on CJK font support."""
    return zh if FONTS.cjk else en


def fit_text(text, max_width, size, bold=False, ellipsis="…"):
    """Truncate ``text`` so it fits ``max_width`` logical pixels."""
    text = "" if text is None else str(text)
    if not text:
        return ""
    if max_width <= 0:
        return ""
    w, _ = FONTS.measure(text, size, bold)
    if w <= max_width + 0.01:
        return text
    ew, _ = FONTS.measure(ellipsis, size, bold)
    if ew >= max_width:
        return ""
    lo, hi = 0, len(text)
    best = 0
    while lo <= hi:
        mid = (lo + hi) // 2
        cand = text[:mid].rstrip() + ellipsis
        cw, _ = FONTS.measure(cand, size, bold)
        if cw <= max_width + 0.01:
            best = mid
            lo = mid + 1
        else:
            hi = mid - 1
    return text[:best].rstrip() + ellipsis


# ---------------------------------------------------------------------------
# Canvas backends
# ---------------------------------------------------------------------------

class Canvas:
    """Common text-measurement helpers shared by the PNG and SVG backends."""

    def __init__(self, width, height):
        self.width = width
        self.height = height
        self.fonts = FONTS

    def measure(self, text, size, bold=False):
        return FONTS.measure(text, size, bold)

    def fit_text(self, text, max_width, size, bold=False):
        return fit_text(text, max_width, size, bold)

    # The methods below are implemented by the concrete backends.
    def line(self, x1, y1, x2, y2, color, width=1.0):
        raise NotImplementedError

    def round_polyline(self, points, color, width=1.0):
        raise NotImplementedError

    def polygon(self, points, fill=None, outline=None, width=1.0):
        raise NotImplementedError

    def rounded_rect(self, x1, y1, x2, y2, radius=0.0, fill=None, outline=None, width=1.0):
        raise NotImplementedError

    def rect(self, x1, y1, x2, y2, fill=None, outline=None, width=1.0):
        raise NotImplementedError

    def circle(self, cx, cy, r, fill=None, outline=None, width=1.0):
        raise NotImplementedError

    def text(self, x, y, text, size=12.0, bold=False, color=INK, anchor="lt",
             halo=None, halo_width=2.2):
        raise NotImplementedError


class PngCanvas(Canvas):
    """Raster canvas: drawn at ``ss`` x supersampling, downsampled on save."""

    def __init__(self, width, height, bg=PAGE_BG, ss=2):
        super().__init__(int(round(width)), int(round(height)))
        self.ss = max(1, int(ss))
        r, g, b, _ = parse_color(bg)
        self.img = Image.new(
            "RGB",
            (self.width * self.ss, self.height * self.ss),
            (r, g, b),
        )
        # ImageDraw's "RGBA" mode alpha-blends onto the RGB image.
        self.draw = ImageDraw.Draw(self.img, "RGBA")

    # -- internal helpers -------------------------------------------------
    def _px(self, x):
        return float(x) * self.ss

    def _pts(self, points):
        return [(self._px(x), self._px(y)) for x, y in points]

    def _w(self, width):
        return max(1, int(round(float(width) * self.ss)))

    @staticmethod
    def _order(x1, y1, x2, y2):
        if x2 < x1:
            x1, x2 = x2, x1
        if y2 < y1:
            y1, y2 = y2, y1
        return x1, y1, x2, y2

    # -- primitives -------------------------------------------------------
    def line(self, x1, y1, x2, y2, color, width=1.0):
        c = parse_color(color)
        self.draw.line(
            [(self._px(x1), self._px(y1)), (self._px(x2), self._px(y2))],
            fill=c,
            width=self._w(width),
        )

    def round_polyline(self, points, color, width=1.0):
        pts = list(points or [])
        if not pts:
            return
        c = parse_color(color)
        P = self._pts(pts)
        w = self._w(width)
        if len(P) == 1:
            r = w / 2.0
            x, y = P[0]
            self.draw.ellipse([x - r, y - r, x + r, y + r], fill=c)
            return
        self.draw.line(P, fill=c, width=w, joint="curve")
        r = w / 2.0
        for x, y in (P[0], P[-1]):
            self.draw.ellipse([x - r, y - r, x + r, y + r], fill=c)

    def polygon(self, points, fill=None, outline=None, width=1.0):
        pts = list(points or [])
        if len(pts) < 3:
            return
        P = self._pts(pts)
        if fill is not None:
            self.draw.polygon(P, fill=parse_color(fill))
        if outline is not None:
            self.draw.line(P + [P[0]], fill=parse_color(outline), width=self._w(width), joint="curve")

    def rounded_rect(self, x1, y1, x2, y2, radius=0.0, fill=None, outline=None, width=1.0):
        x1, y1, x2, y2 = self._order(x1, y1, x2, y2)
        if x2 - x1 < 0.5 or y2 - y1 < 0.5:
            return
        box = [self._px(x1), self._px(y1), self._px(x2), self._px(y2)]
        r = max(0.0, min(float(radius), (x2 - x1) / 2.0, (y2 - y1) / 2.0))
        kwargs = {}
        if fill is not None:
            kwargs["fill"] = parse_color(fill)
        if outline is not None:
            kwargs["outline"] = parse_color(outline)
            kwargs["width"] = self._w(width)
        if r > 0.02:
            self.draw.rounded_rectangle(box, radius=self._px(r), **kwargs)
        else:
            self.draw.rectangle(box, **kwargs)

    def rect(self, x1, y1, x2, y2, fill=None, outline=None, width=1.0):
        self.rounded_rect(x1, y1, x2, y2, 0.0, fill=fill, outline=outline, width=width)

    def circle(self, cx, cy, r, fill=None, outline=None, width=1.0):
        if r <= 0:
            return
        box = [
            self._px(cx - r), self._px(cy - r),
            self._px(cx + r), self._px(cy + r),
        ]
        kwargs = {}
        if fill is not None:
            kwargs["fill"] = parse_color(fill)
        if outline is not None:
            kwargs["outline"] = parse_color(outline)
            kwargs["width"] = self._w(width)
        self.draw.ellipse(box, **kwargs)

    def text(self, x, y, text, size=12.0, bold=False, color=INK, anchor="lt",
             halo=None, halo_width=2.2):
        text = "" if text is None else str(text)
        if not text:
            return
        face = FONTS.font(size, bold, self.ss)
        kwargs = {"font": face, "fill": parse_color(color), "anchor": anchor}
        if halo is not None and halo_width and halo_width > 0:
            kwargs["stroke_width"] = max(1, int(round(float(halo_width) * self.ss)))
            kwargs["stroke_fill"] = parse_color(halo)
        self.draw.text((self._px(x), self._px(y)), text, **kwargs)

    def save(self, path):
        out = self.img
        if self.ss != 1:
            out = self.img.resize((self.width, self.height), Image.LANCZOS)
        out.save(path, "PNG")


_SVG_FONT_FAMILY = (
    "'Microsoft YaHei', 'Microsoft YaHei UI', 'SimHei', 'Noto Sans CJK SC', "
    "'PingFang SC', 'Hiragino Sans GB', Arial, sans-serif"
)


class SvgCanvas(Canvas):
    """Vector backend emitting the same primitives as :class:`PngCanvas`."""

    def __init__(self, width, height, bg=PAGE_BG):
        super().__init__(int(round(width)), int(round(height)))
        self.bg = parse_color(bg)
        self.elements = []

    # -- internal helpers -------------------------------------------------
    @staticmethod
    def _f(v):
        try:
            fv = float(v)
        except (TypeError, ValueError):
            return "0"
        if abs(fv) < 1e-9:
            fv = 0.0
        s = f"{fv:.2f}"
        if "." in s:
            s = s.rstrip("0").rstrip(".")
        return s or "0"

    def _attrs(self, attrs):
        return " ".join(f'{k}="{v}"' for k, v in attrs.items() if v is not None)

    def _paint(self, attrs, kind, color):
        if color is None:
            return
        hx, a = color_to_hex_alpha(color)
        attrs[kind] = hx
        if a < 254:
            attrs[f"{kind}-opacity"] = f"{a / 255.0:.3f}"

    def _emit(self, tag, attrs):
        self.elements.append(f"<{tag} {self._attrs(attrs)}/>")

    # -- primitives -------------------------------------------------------
    def line(self, x1, y1, x2, y2, color, width=1.0):
        attrs = {
            "x1": self._f(x1), "y1": self._f(y1),
            "x2": self._f(x2), "y2": self._f(y2),
            "stroke-width": self._f(width),
            "stroke-linecap": "round",
            "fill": "none",
        }
        self._paint(attrs, "stroke", color)
        self._emit("line", attrs)

    def round_polyline(self, points, color, width=1.0):
        pts = list(points or [])
        if not pts:
            return
        if len(pts) == 1:
            x, y = pts[0]
            r = max(0.3, float(width) / 2.0)
            attrs = {"cx": self._f(x), "cy": self._f(y), "r": self._f(r)}
            self._paint(attrs, "fill", color)
            self._emit("circle", attrs)
            return
        pts_attr = " ".join(f"{self._f(x)},{self._f(y)}" for x, y in pts)
        attrs = {
            "points": pts_attr,
            "fill": "none",
            "stroke-width": self._f(width),
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
        }
        self._paint(attrs, "stroke", color)
        self._emit("polyline", attrs)

    def polygon(self, points, fill=None, outline=None, width=1.0):
        pts = list(points or [])
        if len(pts) < 3:
            return
        pts_attr = " ".join(f"{self._f(x)},{self._f(y)}" for x, y in pts)
        attrs = {
            "points": pts_attr,
            "stroke-linejoin": "round",
        }
        if fill is not None:
            self._paint(attrs, "fill", fill)
        else:
            attrs["fill"] = "none"
        if outline is not None:
            self._paint(attrs, "stroke", outline)
            attrs["stroke-width"] = self._f(width)
        self._emit("polygon", attrs)

    def rounded_rect(self, x1, y1, x2, y2, radius=0.0, fill=None, outline=None, width=1.0):
        if x2 < x1:
            x1, x2 = x2, x1
        if y2 < y1:
            y1, y2 = y2, y1
        if x2 - x1 < 0.5 or y2 - y1 < 0.5:
            return
        r = max(0.0, min(float(radius), (x2 - x1) / 2.0, (y2 - y1) / 2.0))
        attrs = {
            "x": self._f(x1), "y": self._f(y1),
            "width": self._f(x2 - x1), "height": self._f(y2 - y1),
        }
        if r > 0.02:
            attrs["rx"] = self._f(r)
            attrs["ry"] = self._f(r)
        if fill is not None:
            self._paint(attrs, "fill", fill)
        else:
            attrs["fill"] = "none"
        if outline is not None:
            self._paint(attrs, "stroke", outline)
            attrs["stroke-width"] = self._f(width)
        self._emit("rect", attrs)

    def rect(self, x1, y1, x2, y2, fill=None, outline=None, width=1.0):
        self.rounded_rect(x1, y1, x2, y2, 0.0, fill=fill, outline=outline, width=width)

    def circle(self, cx, cy, r, fill=None, outline=None, width=1.0):
        if r <= 0:
            return
        attrs = {"cx": self._f(cx), "cy": self._f(cy), "r": self._f(r)}
        if fill is not None:
            self._paint(attrs, "fill", fill)
        else:
            attrs["fill"] = "none"
        if outline is not None:
            self._paint(attrs, "stroke", outline)
            attrs["stroke-width"] = self._f(width)
        self._emit("circle", attrs)

    def text(self, x, y, text, size=12.0, bold=False, color=INK, anchor="lt",
             halo=None, halo_width=2.2):
        text = "" if text is None else str(text)
        if not text:
            return
        anchor = anchor if len(anchor) == 2 else "lt"
        hx = anchor[0]  # l / m / r
        vy = anchor[1]  # t / m / b / a
        text_anchor = {"l": "start", "m": "middle", "r": "end"}.get(hx, "start")
        # Convert the Pillow anchor's y to a baseline y for SVG.
        if vy == "a":
            base_y = y
        else:
            base_y = y + FONTS.baseline_delta(size, bold, anchor)
        attrs = {
            "x": self._f(x),
            "y": self._f(base_y),
            "font-family": xml_escape(_SVG_FONT_FAMILY, {'"': "&quot;"}),
            "font-size": self._f(size),
            "text-anchor": text_anchor,
            "xml:space": "preserve",
        }
        if bold:
            attrs["font-weight"] = "700"
        hxcol, a = color_to_hex_alpha(color)
        attrs["fill"] = hxcol
        if a < 254:
            attrs["fill-opacity"] = f"{a / 255.0:.3f}"
        if halo is not None and halo_width and halo_width > 0:
            shx, sa = color_to_hex_alpha(halo)
            attrs["stroke"] = shx
            if sa < 254:
                attrs["stroke-opacity"] = f"{sa / 255.0:.3f}"
            # Pillow's stroke is centred; paint-order keeps the fill on top.
            attrs["stroke-width"] = self._f(max(1.0, float(halo_width) * 2.0))
            attrs["stroke-linejoin"] = "round"
            attrs["paint-order"] = "stroke"
        self.elements.append(
            f"<text {self._attrs(attrs)}>{xml_escape(text)}</text>"
        )

    def save(self, path):
        hx, _ = color_to_hex_alpha(self.bg)
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            (
                f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.width}" '
                f'height="{self.height}" viewBox="0 0 {self.width} {self.height}">'
            ),
            f'  <rect width="100%" height="100%" fill="{hx}"/>',
        ]
        lines.extend("  " + e for e in self.elements)
        lines.append("</svg>")
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write("\n".join(lines) + "\n")


def make_png_canvas(width, height, bg=PAGE_BG):
    """Create a PNG canvas with adaptive supersampling (2x for normal sizes)."""
    ss = 2 if int(width) * int(height) <= 14_000_000 else 1
    return PngCanvas(width, height, bg=bg, ss=ss)


# ---------------------------------------------------------------------------
# Small numeric / text formatting helpers
# ---------------------------------------------------------------------------

def _num(value, default=None):
    if isinstance(value, bool) or value is None:
        return default
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return f


def fmt_num(value, decimals=1):
    """Compact number: integers without decimals, otherwise fixed decimals."""
    v = _num(value)
    if v is None:
        return "—"
    if abs(v - round(v)) < 0.005:
        return f"{int(round(v))}"
    return f"{v:.{decimals}f}"


def fmt_mil(value, decimals=1):
    v = _num(value)
    if v is None:
        return "—"
    return f"{v:,.{decimals}f} mil"


def fmt_mm_from_mil(value, decimals=2):
    v = _num(value)
    if v is None:
        return "—"
    return f"{v * MM_PER_MIL:,.{decimals}f} mm"


def fmt_len_pair(length_mil):
    """e.g. ``1,286.4 mil (32.7 mm)``."""
    v = _num(length_mil, 0.0) or 0.0
    return f"{v:,.1f} mil ({v * MM_PER_MIL:,.2f} mm)"


def natural_key(name):
    """Sort key that orders ``case2`` before ``case10``."""
    import re
    parts = re.split(r"(\d+)", str(name).lower())
    return [(0, int(p)) if p.isdigit() else (1, p) for p in parts]


# ---------------------------------------------------------------------------
# Data loading and normalisation
# ---------------------------------------------------------------------------

def load_json(path):
    with open(path, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def normalize_class(name):
    """Canonical class id; only spelling variants are folded.

    Standard classes are ``high_speed`` / ``power`` / ``signal``; any other
    class name is kept as-is and rendered with the unknown (grey) colour.
    """
    if name is None:
        return ""
    s = str(name).strip().lower().replace("-", "_").replace(" ", "_")
    if s in ("highspeed", "high_speed"):
        return "high_speed"
    if s in ("pwr", "power"):
        return "power"
    if s in ("sig", "signal"):
        return "signal"
    return s


def class_color(cls):
    c = normalize_class(cls)
    return CLASS_COLORS.get(c, UNKNOWN_CLASS_COLOR)


def is_nc_net(net):
    """True for empty nets and obvious obstacle / no-connect nets."""
    if net is None:
        return True
    s = str(net).strip()
    if not s:
        return True
    u = s.upper()
    if u in {"NC", "N/C", "NONE", "N/A", "OBS", "OBSTACLE", "NO_NET", "NONET", "UNCONNECTED"}:
        return True
    if u.startswith(("OBS_", "OBS-", "OBS.", "NC_", "NC-", "NC.")):
        return True
    # OBS1 / NC1 style names; "NCS" (chip select) is intentionally NOT matched.
    if u.startswith("OBS") and u[3:].isdigit():
        return True
    if u.startswith("NC") and u[2:].isdigit():
        return True
    return False


def normalize_points(raw):
    out = []
    if not isinstance(raw, (list, tuple)):
        return out
    for p in raw:
        x = y = None
        if isinstance(p, (list, tuple)) and len(p) >= 2:
            x, y = _num(p[0]), _num(p[1])
        elif isinstance(p, dict):
            x, y = _num(p.get("x")), _num(p.get("y"))
        if x is None or y is None:
            continue
        if out and abs(out[-1][0] - x) < 1e-9 and abs(out[-1][1] - y) < 1e-9:
            continue
        out.append([x, y])
    return out


def normalize_keepout(raw):
    if not isinstance(raw, dict):
        return None
    rect = raw.get("rect") if isinstance(raw.get("rect"), (list, tuple)) and len(raw["rect"]) == 4 else None
    if rect is not None:
        x1, y1, x2, y2 = (_num(v) for v in rect)
    else:
        x1, y1, x2, y2 = (
            _num(raw.get("x1")), _num(raw.get("y1")),
            _num(raw.get("x2")), _num(raw.get("y2")),
        )
        if None in (x1, y1, x2, y2):
            x, y = _num(raw.get("x")), _num(raw.get("y"))
            w, h = _num(raw.get("w"), _num(raw.get("width"))), _num(raw.get("h"), _num(raw.get("height")))
            if None not in (x, y, w, h):
                x1, y1, x2, y2 = x, y, x + w, y + h
    if None in (x1, y1, x2, y2):
        return None
    if x2 < x1:
        x1, x2 = x2, x1
    if y2 < y1:
        y1, y2 = y2, y1
    if x2 - x1 <= 0 or y2 - y1 <= 0:
        return None
    layers_raw = raw.get("layers")
    layers = None
    if isinstance(layers_raw, (list, tuple)):
        layers = sorted({int(round(v)) for v in (_num(x) for x in layers_raw) if v is not None and v >= 1})
        if not layers:
            layers = None
    elif _num(layers_raw) is not None:
        lv = int(round(_num(layers_raw)))
        if lv >= 1:
            layers = [lv]
    name = raw.get("name") or raw.get("label") or raw.get("title") or ""
    return {
        "name": str(name).strip(),
        "x1": float(x1), "y1": float(y1), "x2": float(x2), "y2": float(y2),
        "layers": layers,
    }


def normalize_pad(raw, index=0):
    if not isinstance(raw, dict):
        return None
    x = _num(raw.get("x"), _num(raw.get("cx")))
    y = _num(raw.get("y"), _num(raw.get("cy")))
    x1 = _num(raw.get("x1"))
    y1 = _num(raw.get("y1"))
    x2 = _num(raw.get("x2"))
    y2 = _num(raw.get("y2"))
    rect = raw.get("rect") if isinstance(raw.get("rect"), (list, tuple)) and len(raw["rect"]) == 4 else None
    if rect is not None:
        x1, y1, x2, y2 = (_num(v) for v in rect)
    if x is None and x1 is not None and x2 is not None:
        x = (x1 + x2) / 2.0
    if y is None and y1 is not None and y2 is not None:
        y = (y1 + y2) / 2.0
    if x is None or y is None:
        return None
    w = _num(raw.get("w"), _num(raw.get("width")))
    h = _num(raw.get("h"), _num(raw.get("height")))
    if rect is not None or (x1 is not None and x2 is not None):
        if w is None and x1 is not None and x2 is not None:
            w = abs(x2 - x1)
        if h is None and y1 is not None and y2 is not None:
            h = abs(y2 - y1)
    if w is None or w <= 0:
        w = 40.0
    if h is None or h <= 0:
        h = 40.0
    layer = _num(raw.get("layer"), 1)
    layer = int(round(layer)) if layer is not None and layer >= 1 else 1
    ref = raw.get("ref")
    ref = "" if ref is None else str(ref).strip()
    num_raw = raw.get("num", raw.get("pin", raw.get("number", raw.get("pad", ""))))
    num = "" if num_raw is None else str(num_raw).strip()
    net_raw = raw.get("net")
    net = "" if net_raw is None else str(net_raw).strip()
    ident = raw.get("id")
    ident = "" if ident is None else str(ident).strip()
    if not ident:
        ident = f"{ref}.{num}" if ref and num else (ref or num or f"pad{index + 1}")
    rot = _num(raw.get("rot"), _num(raw.get("rotation"), _num(raw.get("angle"), 0.0))) or 0.0
    return {
        "id": ident, "ref": ref, "num": num, "net": net,
        "x": float(x), "y": float(y), "w": float(w), "h": float(h),
        "layer": layer, "rot": float(rot), "index": index,
    }


def pad_corners(pad):
    """Pad corner points (mil, y-up), rotation in degrees CCW."""
    x, y, w, h = pad["x"], pad["y"], pad["w"], pad["h"]
    rot = pad.get("rot") or 0.0
    if abs(rot) < 1e-9:
        return [
            (x - w / 2.0, y - h / 2.0),
            (x + w / 2.0, y - h / 2.0),
            (x + w / 2.0, y + h / 2.0),
            (x - w / 2.0, y + h / 2.0),
        ]
    cs = math.cos(math.radians(rot))
    sn = math.sin(math.radians(rot))
    out = []
    for dx, dy in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)):
        out.append((x + dx * cs - dy * sn, y + dx * sn + dy * cs))
    return out


def normalize_track(raw, default_width=8.0):
    if not isinstance(raw, dict):
        return None
    pts = normalize_points(raw.get("points", raw.get("pts")))
    if not pts:
        return None
    width = _num(raw.get("width"), default_width)
    if width is None or width <= 0:
        width = default_width
    layer = _num(raw.get("layer"), 1)
    layer = int(round(layer)) if layer is not None and layer >= 1 else 1
    net_raw = raw.get("net")
    net = "" if net_raw is None else str(net_raw).strip()
    route_raw = raw.get("route", raw.get("routeId", raw.get("route_id", "")))
    route = "" if route_raw is None else str(route_raw).strip()
    cls_raw = raw.get("class")
    cls = normalize_class(cls_raw) if cls_raw else ""
    return {
        "net": net, "layer": layer, "width": float(width),
        "points": pts, "route": route, "class": cls,
    }


def normalize_via(raw, default_diameter=24.0, default_drill=12.0):
    if not isinstance(raw, dict):
        return None
    at = raw.get("at", raw.get("pos", raw.get("position")))
    x = y = None
    if isinstance(at, (list, tuple)) and len(at) >= 2:
        x, y = _num(at[0]), _num(at[1])
    else:
        x, y = _num(raw.get("x")), _num(raw.get("y"))
    if x is None or y is None:
        return None
    diameter = _num(raw.get("diameter"), default_diameter)
    drill = _num(raw.get("drill"), default_drill)
    if diameter is None or diameter <= 0:
        diameter = default_diameter
    if drill is None or drill <= 0:
        drill = min(default_drill, diameter * 0.5)
    net_raw = raw.get("net")
    net = "" if net_raw is None else str(net_raw).strip()
    route_raw = raw.get("route", raw.get("routeId", raw.get("route_id", "")))
    route = "" if route_raw is None else str(route_raw).strip()
    return {
        "net": net, "x": float(x), "y": float(y),
        "diameter": float(diameter), "drill": float(drill), "route": route,
    }


def normalize_route(raw, index=0):
    if not isinstance(raw, dict):
        return None
    rid_raw = raw.get("id", raw.get("route", ""))
    rid = "" if rid_raw is None else str(rid_raw).strip()
    if not rid:
        rid = f"r{index + 1}"
    net_raw = raw.get("net")
    net = "" if net_raw is None else str(net_raw).strip()
    cls_raw = raw.get("class")
    cls = normalize_class(cls_raw) if cls_raw else ""
    pattern = raw.get("pattern")
    pattern = "" if pattern is None else str(pattern).strip()
    layer = _num(raw.get("layer"), 1)
    layer = int(round(layer)) if layer is not None and layer >= 1 else 1
    length = _num(raw.get("length"))
    bends = raw.get("bends") if isinstance(raw.get("bends"), dict) else None
    via_count = _num(raw.get("viaCount", raw.get("via_count")))
    if via_count is None and isinstance(raw.get("vias"), (list, tuple)):
        via_count = float(len(raw["vias"]))
    relation = raw.get("relation") if isinstance(raw.get("relation"), dict) else None
    pts = normalize_points(raw.get("points", raw.get("pts")))
    return {
        "id": rid, "net": net, "class": cls, "pattern": pattern,
        "layer": layer, "length": length, "bends": bends,
        "viaCount": via_count, "relation": relation, "points": pts,
    }


def normalize_net_classes(raw):
    out = {}
    items = []
    if isinstance(raw, dict):
        items = list(raw.items())
    elif isinstance(raw, (list, tuple)):
        for item in raw:
            if isinstance(item, dict):
                name = item.get("name") or item.get("class") or ""
                items.append((name, item))
    for key, val in items:
        display = str(key or "").strip()
        cname = normalize_class(display)
        if not cname:
            continue
        d = val if isinstance(val, dict) else {}
        out[cname] = {
            "name": display or cname,
            "width": _num(d.get("width")),
            "layerPolicy": str(d.get("layerPolicy") or d.get("layer_policy") or "").strip(),
            "preferLayer": _num(d.get("preferLayer", d.get("prefer_layer"))),
            "maxVias": _num(d.get("maxVias", d.get("max_vias"))),
        }
    return out


def normalize_nets(raw):
    out = {}
    items = []
    if isinstance(raw, dict):
        items = list(raw.items())
    elif isinstance(raw, (list, tuple)):
        for item in raw:
            if isinstance(item, dict):
                name = item.get("name") or item.get("net") or ""
                items.append((name, item))
    for key, val in items:
        name = str(key or "").strip()
        if not name:
            continue
        d = val if isinstance(val, dict) else {}
        out[name] = {
            "class": normalize_class(d.get("class")),
            "width": _num(d.get("width")),
        }
    return out


def normalize_board(raw_board, input_raw, routed_raw):
    b = raw_board if isinstance(raw_board, dict) else {}
    w = _num(b.get("width"), _num(b.get("w")))
    h = _num(b.get("height"), _num(b.get("h")))
    if w is not None and w <= 0:
        w = None
    if h is not None and h <= 0:
        h = None
    layers = _num(b.get("layers"), 2)
    layers = int(round(layers)) if layers is not None and layers >= 1 else 2
    layers = max(1, min(layers, 8))
    kos_raw = []
    for source in (b, input_raw):
        if isinstance(source, dict) and isinstance(source.get("keepouts"), list):
            kos_raw = source["keepouts"]
            break
    if not kos_raw and isinstance(routed_raw, dict) and isinstance(routed_raw.get("keepouts"), list):
        kos_raw = routed_raw["keepouts"]
    keepouts = []
    for k in kos_raw:
        nk = normalize_keepout(k)
        if nk is not None:
            keepouts.append(nk)
    return {"width": w, "height": h, "layers": layers, "keepouts": keepouts}


def load_case(input_path=None, routed_path=None):
    """Load and normalise one board/case.

    Paths may be ``None`` (input-only or routed-only rendering is supported).
    Raises ``FileNotFoundError`` if a supplied path does not exist and
    ``ValueError`` for malformed JSON structure.
    """
    input_raw = {}
    routed_raw = {}
    if input_path:
        data = load_json(input_path)
        if not isinstance(data, dict):
            raise ValueError(f"{input_path}: top-level JSON value must be an object")
        input_raw = data
    if routed_path:
        data = load_json(routed_path)
        if not isinstance(data, dict):
            raise ValueError(f"{routed_path}: top-level JSON value must be an object")
        routed_raw = data

    meta = routed_raw.get("meta") if isinstance(routed_raw.get("meta"), dict) else {}
    board = normalize_board(input_raw.get("board"), input_raw, routed_raw)

    rules_raw = input_raw.get("rules") if isinstance(input_raw.get("rules"), dict) else {}
    rules = {
        "clearance": _num(rules_raw.get("clearance"), 6.0),
        "trackWidth": _num(rules_raw.get("trackWidth"), 8.0),
        "edgeClearance": _num(rules_raw.get("edgeClearance"), 12.0),
        "viaDiameter": _num(rules_raw.get("viaDiameter"), 24.0),
        "viaDrill": _num(rules_raw.get("viaDrill"), 12.0),
    }
    default_tw = rules["trackWidth"] if rules["trackWidth"] and rules["trackWidth"] > 0 else 8.0

    net_classes = normalize_net_classes(input_raw.get("netClasses"))
    nets = normalize_nets(input_raw.get("nets"))

    pads_raw = input_raw.get("pads")
    if not isinstance(pads_raw, list):
        pads_raw = routed_raw.get("pads") if isinstance(routed_raw.get("pads"), list) else []
    pads = []
    for i, raw in enumerate(pads_raw):
        p = normalize_pad(raw, i)
        if p is not None:
            p["index"] = len(pads)
            pads.append(p)

    tracks_raw = routed_raw.get("tracks")
    if not isinstance(tracks_raw, list):
        tracks_raw = input_raw.get("tracks") if isinstance(input_raw.get("tracks"), list) else []
    tracks = []
    for raw in tracks_raw:
        t = normalize_track(raw, default_tw)
        if t is not None:
            tracks.append(t)

    vias_raw = routed_raw.get("vias")
    if not isinstance(vias_raw, list):
        vias_raw = input_raw.get("vias") if isinstance(input_raw.get("vias"), list) else []
    vias = []
    for raw in vias_raw:
        v = normalize_via(raw, rules["viaDiameter"] or 24.0, rules["viaDrill"] or 12.0)
        if v is not None:
            vias.append(v)

    routes_raw = routed_raw.get("routes")
    if not isinstance(routes_raw, list):
        routes_raw = []
    routes = []
    for i, raw in enumerate(routes_raw):
        r = normalize_route(raw, i)
        if r is not None:
            routes.append(r)

    # Fallback: routes with `points` but no `tracks` are still drawable.
    tracks_inferred = False
    if not tracks and routes:
        for r in routes:
            if len(r["points"]) < 2:
                continue
            net = r["net"]
            width = None
            ni = nets.get(net) if net else None
            if ni and ni.get("width"):
                width = ni["width"]
            if width is None:
                ci = net_classes.get(r["class"] or "")
                if ci and ci.get("width"):
                    width = ci["width"]
            if width is None or width <= 0:
                width = default_tw
            tracks.append({
                "net": net,
                "layer": r["layer"],
                "width": float(width),
                "points": [list(p) for p in r["points"]],
                "route": r["id"],
                "class": r["class"],
            })
        tracks_inferred = bool(tracks)

    name_raw = input_raw.get("name") or routed_raw.get("name") or meta.get("name") or ""
    name = str(name_raw).strip()

    case = {
        "input": input_raw,
        "routed": routed_raw,
        "name": name,
        "meta": meta,
        "board": board,
        "rules": rules,
        "net_classes": net_classes,
        "nets": nets,
        "pads": pads,
        "tracks": tracks,
        "vias": vias,
        "routes": routes,
        "tracks_inferred": tracks_inferred,
        "has_input": bool(input_raw),
        "has_routed": bool(routed_raw),
        "warnings": [],
    }
    analyze_case(case)
    return case


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def track_length(points):
    total = 0.0
    for a, b in zip(points, points[1:]):
        total += math.hypot(b[0] - a[0], b[1] - a[1])
    return total


polyline_length = track_length


def angle_diff(a, b):
    d = a - b
    while d > math.pi:
        d -= 2.0 * math.pi
    while d < -math.pi:
        d += 2.0 * math.pi
    return d


def detect_bends(points):
    """Fallback bend counter: returns ``(count90, count45, count_other)``."""
    dirs = []
    for a, b in zip(points, points[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        if abs(dx) < 1e-9 and abs(dy) < 1e-9:
            continue
        ang = math.atan2(dy, dx)
        if dirs and abs(angle_diff(ang, dirs[-1])) < math.radians(1.0):
            continue
        dirs.append(ang)
    b90 = b45 = other = 0
    for prev, cur in zip(dirs, dirs[1:]):
        deg = abs(math.degrees(angle_diff(cur, prev)))
        if deg < 20.0:
            continue
        if abs(deg - 45.0) <= 20.0:
            b45 += 1
        elif abs(deg - 90.0) <= 20.0:
            b90 += 1
        else:
            other += 1
    return b90, b45, other


def axis_from_delta(dx, dy):
    tol = max(0.5, 0.01 * max(abs(dx), abs(dy)))
    if abs(dx) <= tol and abs(dy) <= tol:
        return "point"
    if abs(dy) <= tol:
        return "horizontal"
    if abs(dx) <= tol:
        return "vertical"
    return "diagonal"


def point_at_fraction(points, frac):
    if not points:
        return None
    if len(points) == 1:
        return (points[0][0], points[0][1])
    total = polyline_length(points)
    if total <= 1e-9:
        return (points[0][0], points[0][1])
    target = max(0.0, min(1.0, float(frac))) * total
    acc = 0.0
    for a, b in zip(points, points[1:]):
        seg = math.hypot(b[0] - a[0], b[1] - a[1])
        if seg <= 1e-9:
            continue
        if acc + seg >= target:
            t = (target - acc) / seg
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        acc += seg
    return (points[-1][0], points[-1][1])


def pad_bbox_mil(pad):
    corners = pad_corners(pad)
    xs = [c[0] for c in corners]
    ys = [c[1] for c in corners]
    return (min(xs), min(ys), max(xs), max(ys))


def geometry_bbox(case):
    """Bounding box of pads / tracks / vias in mil (keepouts excluded)."""
    xs, ys = [], []
    for p in case["pads"]:
        for x, y in pad_corners(p):
            xs.append(x)
            ys.append(y)
    for t in case["tracks"]:
        for x, y in t["points"]:
            xs.append(x)
            ys.append(y)
    for v in case["vias"]:
        r = (v["diameter"] or 24.0) / 2.0
        xs.extend([v["x"] - r, v["x"] + r])
        ys.extend([v["y"] - r, v["y"] + r])
    if not xs or not ys:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


def view_bounds(case):
    """Board view box in mil: board outline, expanded to include all copper."""
    b = case["board"]
    has_board = bool(b["width"] and b["height"])
    geom = geometry_bbox(case)
    if has_board:
        bb = (0.0, 0.0, float(b["width"]), float(b["height"]))
        if geom:
            bb = (
                min(bb[0], geom[0]), min(bb[1], geom[1]),
                max(bb[2], geom[2]), max(bb[3], geom[3]),
            )
        return bb
    if geom:
        gw = geom[2] - geom[0]
        gh = geom[3] - geom[1]
        margin = max(120.0, 0.10 * max(gw, gh, 1.0))
        return (geom[0] - margin, geom[1] - margin, geom[2] + margin, geom[3] + margin)
    return (0.0, 0.0, 1000.0, 600.0)


def board_outline_mil(case, view):
    b = case["board"]
    if b["width"] and b["height"]:
        return (0.0, 0.0, float(b["width"]), float(b["height"]))
    return view.bounds


def board_size_mil(case):
    b = case["board"]
    if b["width"] and b["height"]:
        return (float(b["width"]), float(b["height"]), True)
    vb = view_bounds(case)
    return (vb[2] - vb[0], vb[3] - vb[1], False)


class View:
    """Map board coordinates (mil, y-up) to logical image pixels (y-down)."""

    def __init__(self, bounds, rect):
        self.bounds = tuple(float(v) for v in bounds)
        self.minx, self.miny, self.maxx, self.maxy = self.bounds
        self.rect = tuple(float(v) for v in rect)
        self.x, self.y, self.w, self.h = self.rect
        bw = max(1e-6, self.maxx - self.minx)
        bh = max(1e-6, self.maxy - self.miny)
        self.scale = min(self.w / bw, self.h / bh)
        self.dw = bw * self.scale
        self.dh = bh * self.scale
        self.ox = self.x + (self.w - self.dw) / 2.0
        self.oy = self.y + (self.h - self.dh) / 2.0

    def map(self, x, y):
        return (
            self.ox + (float(x) - self.minx) * self.scale,
            self.oy + (self.maxy - float(y)) * self.scale,
        )

    def map_len(self, v):
        return float(v) * self.scale

    def rect_px(self, x1, y1, x2, y2):
        if x2 < x1:
            x1, x2 = x2, x1
        if y2 < y1:
            y1, y2 = y2, y1
        px1, py1 = self.map(x1, y2)
        px2, py2 = self.map(x2, y1)
        return (min(px1, px2), min(py1, py2), max(px1, px2), max(py1, py2))


def compute_view(case, rect):
    return View(view_bounds(case), rect)


# ---------------------------------------------------------------------------
# Case analysis: class resolution, route summaries, class info
# ---------------------------------------------------------------------------

def track_class(case, track):
    """Colour class for a track: net class first, route class as fallback."""
    return (
        track.get("class")
        or case["class_by_net"].get(track["net"], "")
        or case["route_class"].get(track["route"], "")
    )


def pad_class(case, pad):
    if is_nc_net(pad["net"]):
        return ""
    return case["class_by_net"].get(pad["net"], "")


def summarize(case):
    tracks = case["tracks"]
    vias = case["vias"]
    routes = case["routes"]

    via_by_route = {}
    for v in vias:
        if v["route"]:
            via_by_route[v["route"]] = via_by_route.get(v["route"], 0) + 1

    tracks_by_route = {}
    for i, t in enumerate(tracks):
        key = t["route"] or f"__t{i}"
        tracks_by_route.setdefault(key, []).append(t)

    summaries = []
    if routes:
        for r in routes:
            rid = r["id"]
            rpoints = r["points"]
            rtracks = tracks_by_route.get(rid, []) if rid else []
            if r["length"] is not None and r["length"] >= 0:
                length = float(r["length"])
            elif len(rpoints) >= 2:
                length = polyline_length(rpoints)
            else:
                length = sum(track_length(t["points"]) for t in rtracks)
            b90 = b45 = None
            if isinstance(r["bends"], dict):
                b90 = _num(r["bends"].get("90", r["bends"].get("b90")), 0.0)
                b45 = _num(r["bends"].get("45", r["bends"].get("b45")), 0.0)
                b90 = int(round(b90 or 0))
                b45 = int(round(b45 or 0))
            if b90 is None or b45 is None:
                d90 = d45 = 0
                if len(rpoints) >= 2:
                    d90, d45, _ = detect_bends(rpoints)
                else:
                    for t in rtracks:
                        x90, x45, _ = detect_bends(t["points"])
                        d90 += x90
                        d45 += x45
                if b90 is None:
                    b90 = d90
                if b45 is None:
                    b45 = d45
            if r["viaCount"] is not None:
                vc = int(round(r["viaCount"]))
            else:
                vc = via_by_route.get(rid, 0) if rid else 0
            net = r["net"] or (rtracks[0]["net"] if rtracks else "")
            cls = case["class_by_net"].get(net, "") or r["class"]
            if len(rpoints) >= 2:
                endpoints = ((rpoints[0][0], rpoints[0][1]), (rpoints[-1][0], rpoints[-1][1]))
                label_pt = (rpoints[0][0], rpoints[0][1])
            elif rtracks:
                endpoints = ((rtracks[0]["points"][0][0], rtracks[0]["points"][0][1]),
                             (rtracks[-1]["points"][-1][0], rtracks[-1]["points"][-1][1]))
                label_pt = (rtracks[0]["points"][0][0], rtracks[0]["points"][0][1])
            else:
                endpoints = None
                label_pt = None
            summaries.append({
                "id": rid,
                "net": net,
                "class": cls,
                "pattern": r["pattern"],
                "layer": r["layer"],
                "length": float(length),
                "bends90": b90,
                "bends45": b45,
                "via_count": vc,
                "via_given": r["viaCount"] is not None,
                "relation": r["relation"],
                "points": rpoints,
                "label_point": label_pt,
                "endpoints": endpoints,
                "tracks": rtracks,
                "source": "routes",
            })
        if any(r["viaCount"] is not None for r in routes):
            via_total = sum(int(round(r["viaCount"])) for r in routes if r["viaCount"] is not None)
            if vias and any(r["viaCount"] is None for r in routes):
                via_total = max(via_total, len(vias))
        else:
            via_total = len(vias)
    else:
        # Derive pseudo routes from tracks grouped by their ``route`` id.
        keys = []
        for i, t in enumerate(tracks):
            key = t["route"] or f"__t{i}"
            if key not in keys:
                keys.append(key)
        for key in keys:
            grp = tracks_by_route[key]
            rid = "" if key.startswith("__t") else key
            length = sum(track_length(t["points"]) for t in grp)
            d90 = d45 = 0
            for t in grp:
                x90, x45, _ = detect_bends(t["points"])
                d90 += x90
                d45 += x45
            net = grp[0]["net"]
            cls = track_class(case, grp[0])
            vc = via_by_route.get(rid, 0) if rid else 0
            p0 = grp[0]["points"][0]
            pn = grp[-1]["points"][-1]
            summaries.append({
                "id": rid,
                "net": net,
                "class": cls,
                "pattern": "",
                "layer": grp[0]["layer"],
                "length": float(length),
                "bends90": d90,
                "bends45": d45,
                "via_count": vc,
                "via_given": bool(rid and via_by_route.get(rid)),
                "relation": None,
                "points": grp[0]["points"] if len(grp) == 1 else [],
                "label_point": (p0[0], p0[1]),
                "endpoints": ((p0[0], p0[1]), (pn[0], pn[1])),
                "tracks": grp,
                "source": "derived",
            })
        via_total = len(vias)

    route_count = len(summaries)
    totals = {
        "route_count": route_count,
        "track_count": len(tracks),
        "length": sum(s["length"] for s in summaries),
        "bends90": sum(s["bends90"] for s in summaries),
        "bends45": sum(s["bends45"] for s in summaries),
        "via_count": via_total,
        "derived": not bool(routes),
    }
    return {"summaries": summaries, "totals": totals}


def relation_view(summary):
    """Normalised relation dict: axis, dx, dy, exits (+ whether derived).

    ``exits`` is accepted in three shapes: a list (``["E", "W"]``), a dict
    (``{"from": "E", "to": "W"}``, as produced by the reference router), or a
    plain string.  ``exits_text`` is ready for captions.
    """
    rel = summary.get("relation") if isinstance(summary.get("relation"), dict) else {}
    axis = rel.get("axis")
    axis = str(axis).strip() if axis is not None else None
    dx = _num(rel.get("dx"))
    dy = _num(rel.get("dy"))
    exits = []
    exits_text = ""
    exits_raw = rel.get("exits")
    if isinstance(exits_raw, (list, tuple)):
        exits = [str(e).strip() for e in exits_raw if e is not None and str(e).strip()]
        exits_text = ",".join(exits)
    elif isinstance(exits_raw, dict):
        frm = exits_raw.get("from", exits_raw.get("from_exit", exits_raw.get("fromExit")))
        to = exits_raw.get("to", exits_raw.get("to_exit", exits_raw.get("toExit")))
        parts = [str(v).strip() for v in (frm, to) if v is not None and str(v).strip()]
        exits = parts
        exits_text = "→".join(parts) if len(parts) == 2 else (parts[0] if parts else "")
    elif isinstance(exits_raw, str):
        exits_text = exits_raw.strip()
        if exits_text:
            exits = [exits_text]
    derived = False
    endpoints = summary.get("endpoints")
    if endpoints and (axis is None or dx is None or dy is None):
        p0, pn = endpoints
        cdx, cdy = pn[0] - p0[0], pn[1] - p0[1]
        if dx is None:
            dx = cdx
        if dy is None:
            dy = cdy
        if axis is None:
            axis = axis_from_delta(cdx, cdy)
        derived = True
    return {
        "axis": axis or "—",
        "dx": dx,
        "dy": dy,
        "exits": exits,
        "exits_text": exits_text,
        "derived": derived,
    }


def build_class_info(case, class_by_net):
    nc = case["net_classes"]
    observed = []

    def _add(c):
        if c and c not in observed:
            observed.append(c)

    for c in class_by_net.values():
        _add(c)
    for r in case["routes"]:
        _add(class_by_net.get(r["net"], "") or r["class"])
    for t in case["tracks"]:
        _add(track_class(case, t))

    keys = []
    for c in CLASS_ORDER:
        if c in nc:
            keys.append(c)
    for c in nc:
        if c not in keys:
            keys.append(c)
    for c in sorted(observed):
        if c not in keys:
            keys.append(c)

    out = []
    for c in keys:
        info = nc.get(c, {})
        nets = [n for n, v in case["nets"].items() if normalize_class(v.get("class")) == c]
        if not nets:
            seen = []
            for r in case["routes"]:
                n = r["net"]
                if n and (class_by_net.get(n, "") or r["class"]) == c and n not in seen:
                    seen.append(n)
            for t in case["tracks"]:
                n = t["net"]
                if n and track_class(case, t) == c and n not in seen:
                    seen.append(n)
            nets = seen
        width = info.get("width")
        if width is None:
            widths = [
                v.get("width") for v in case["nets"].values()
                if normalize_class(v.get("class")) == c and v.get("width")
            ]
            if not widths:
                widths = [t["width"] for t in case["tracks"] if track_class(case, t) == c and t["width"]]
            if widths:
                counts = {}
                for wv in widths:
                    key = round(float(wv), 3)
                    counts[key] = counts.get(key, 0) + 1
                width = max(counts.items(), key=lambda kv: (kv[1], -kv[0]))[0]
        out.append({
            "name": c,
            "display": info.get("name") or c,
            "color": class_color(c),
            "width": width,
            "policy": info.get("layerPolicy") or "",
            "max_vias": info.get("maxVias"),
            "net_count": len(nets),
            "observed": c not in nc,
        })
    return out


def analyze_case(case):
    class_by_net = {}
    route_class = {}
    for net, info in case["nets"].items():
        c = normalize_class(info.get("class"))
        if c:
            class_by_net[net] = c
    # nets[net].class wins; route.class is only a fallback for nets not in `nets`
    for r in case["routes"]:
        if r["net"] and r["net"] not in class_by_net and r["class"]:
            class_by_net[r["net"]] = r["class"]
    for r in case["routes"]:
        c = class_by_net.get(r["net"], "") or r["class"]
        if c and r["id"]:
            route_class[r["id"]] = c
    for t in case["tracks"]:
        c = t.get("class") or class_by_net.get(t["net"], "") or route_class.get(t["route"], "")
        if c:
            if t["route"]:
                route_class.setdefault(t["route"], c)
            if t["net"]:
                class_by_net.setdefault(t["net"], c)
    case["class_by_net"] = class_by_net
    case["route_class"] = route_class

    analysis = summarize(case)
    analysis["class_info"] = build_class_info(case, class_by_net)
    net_names = set(class_by_net.keys())
    net_names.update(r["net"] for r in case["routes"] if r["net"])
    net_names.update(t["net"] for t in case["tracks"] if t["net"])
    analysis["net_count"] = len(net_names)
    case["analysis"] = analysis
    return case


# ---------------------------------------------------------------------------
# Low-level drawing helpers shared by both scripts
# ---------------------------------------------------------------------------

def round_polyline(g, points, color, width=1.0):
    g.round_polyline(points, color, width)


def dash_polyline(points, dash, gap, closed=False):
    """Split a polyline into dash sub-polylines (arc-length based)."""
    pts = [(float(p[0]), float(p[1])) for p in (points or [])]
    if closed and pts:
        pts = pts + [pts[0]]
    if len(pts) < 2:
        return []
    dash = max(0.5, float(dash))
    gap = max(0.5, float(gap))
    out = []
    draw_on = True
    remaining = dash
    current = []
    for a, b in zip(pts, pts[1:]):
        seg_len = math.hypot(b[0] - a[0], b[1] - a[1])
        if seg_len <= 1e-9:
            continue
        pos = 0.0
        while pos < seg_len - 1e-9:
            step = min(remaining, seg_len - pos)
            t0 = pos / seg_len
            t1 = (pos + step) / seg_len
            p0 = (a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0)
            p1 = (a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1)
            if draw_on:
                if not current:
                    current = [p0]
                if current[-1] != p1:
                    current.append(p1)
            pos += step
            remaining -= step
            if remaining <= 1e-9:
                if draw_on and len(current) >= 2:
                    out.append(current)
                current = []
                draw_on = not draw_on
                remaining = dash if draw_on else gap
    if draw_on and len(current) >= 2:
        out.append(current)
    return out


def dashes_for_width(width_px, compact=False):
    """Dash/gap lengths tuned to a track's rendered width."""
    w = max(1.5, float(width_px))
    dash = max(6.0, w * (1.9 if not compact else 1.8))
    gap = max(4.5, w * (1.1 if not compact else 1.05))
    return dash, gap


def dash_closed_polyline(g, points, color, width, dash=5.0, gap=3.5):
    for seg in dash_polyline(points, dash, gap, closed=True):
        g.round_polyline(seg, color, width)


def hatch_rect(x1, y1, x2, y2, spacing=9.0, direction="\\"):
    """45-degree hatch segments clipped to an axis-aligned rectangle."""
    segs = []
    if x2 <= x1 or y2 <= y1:
        return segs
    spacing = max(2.0, float(spacing))
    step = spacing * math.sqrt(2.0)
    if direction == "/":
        # lines y + x = c  ->  y = c - x
        c = y1 + x1 + step * 0.5
        limit = y2 + x2
        while c < limit:
            xa = max(x1, c - y2)
            xb = min(x2, c - y1)
            if xb - xa > 0.4:
                segs.append(((xa, c - xa), (xb, c - xb)))
            c += step
    else:
        # lines y - x = c  ->  y = x + c
        c = y1 - x2 + step * 0.5
        limit = y2 - x1
        while c < limit:
            xa = max(x1, y1 - c)
            xb = min(x2, y2 - c)
            if xb - xa > 0.4:
                segs.append(((xa, xa + c), (xb, xb + c)))
            c += step
    return segs


def expand_rect(rect, margin):
    x0, y0, x1, y1 = rect
    return (x0 - margin, y0 - margin, x1 + margin, y1 + margin)


def rect_within(rect, bounds):
    x0, y0, x1, y1 = rect
    return x0 >= bounds[0] - 0.01 and y0 >= bounds[1] - 0.01 and x1 <= bounds[2] + 0.01 and y1 <= bounds[3] + 0.01


def rects_overlap(a, b, margin=0.0):
    return (
        a[0] < b[2] + margin and a[2] > b[0] - margin
        and a[1] < b[3] + margin and a[3] > b[1] - margin
    )


def point_in_rect(px, py, rect):
    return rect[0] <= px <= rect[2] and rect[1] <= py <= rect[3]


def _orient(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def segments_intersect(a, b, c, d):
    o1 = _orient(a, b, c)
    o2 = _orient(a, b, d)
    o3 = _orient(c, d, a)
    o4 = _orient(c, d, b)
    return (o1 > 0) != (o2 > 0) and (o3 > 0) != (o4 > 0)


def point_segment_distance(px, py, a, b):
    dx = b[0] - a[0]
    dy = b[1] - a[1]
    denom = dx * dx + dy * dy
    if denom <= 1e-12:
        return math.hypot(px - a[0], py - a[1])
    t = ((px - a[0]) * dx + (py - a[1]) * dy) / denom
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy))


def segment_segment_distance(a, b, c, d):
    if segments_intersect(a, b, c, d):
        return 0.0
    return min(
        point_segment_distance(a[0], a[1], c, d),
        point_segment_distance(b[0], b[1], c, d),
        point_segment_distance(c[0], c[1], a, b),
        point_segment_distance(d[0], d[1], a, b),
    )


def segment_hits_rect(a, b, half_width, rect, margin=0.0):
    """True when a thick segment (capsule) touches an axis-aligned rect."""
    x0, y0, x1, y1 = rect
    w = max(0.0, float(half_width)) + max(0.0, float(margin))
    # Fast bounding-box rejection (most segments are far away from a label).
    if max(a[0], b[0]) + w < x0 or min(a[0], b[0]) - w > x1:
        return False
    if max(a[1], b[1]) + w < y0 or min(a[1], b[1]) - w > y1:
        return False
    if point_in_rect(a[0], a[1], (x0 - w, y0 - w, x1 + w, y1 + w)):
        return True
    if point_in_rect(b[0], b[1], (x0 - w, y0 - w, x1 + w, y1 + w)):
        return True
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    edges = [(corners[0], corners[1]), (corners[1], corners[2]),
             (corners[2], corners[3]), (corners[3], corners[0])]
    for c, d in edges:
        if segment_segment_distance(a, b, c, d) <= w:
            return True
    return False


def anchored_box(x, y, w, h, anchor):
    """Bounding box of text drawn at (x, y) with a Pillow anchor."""
    hx, vy = anchor[0], anchor[1]
    if hx == "l":
        x0, x1 = x, x + w
    elif hx == "m":
        x0, x1 = x - w / 2.0, x + w / 2.0
    else:
        x0, x1 = x - w, x
    if vy == "t":
        y0, y1 = y, y + h
    elif vy == "m":
        y0, y1 = y - h / 2.0, y + h / 2.0
    elif vy == "b":
        y0, y1 = y - h, y
    else:  # 'a' (ascender) or unknown: approximate as top
        y0, y1 = y, y + h
    return (x0, y0, x1, y1)


def draw_pill(g, x, y, w, h, border=None, fill=None, fill_alpha=238,
              border_alpha=150, border_width=1.1):
    fill_color = with_alpha(fill if fill is not None else WHITE, fill_alpha)
    outline = with_alpha(border, border_alpha) if border is not None else None
    g.rounded_rect(x, y, x + w, y + h, radius=min(h / 2.0, 9.0),
                   fill=fill_color, outline=outline, width=border_width)


def draw_via_glyph(g, cx, cy, r, compact=False):
    """Gold via: dark outer ring, gold annulus, dark drill hole."""
    r = max(1.5, float(r))
    hr = r * (0.36 if compact else 0.40)
    hr = min(max(1.0, hr), r * 0.62)
    g.circle(cx, cy, r, fill=VIA_GOLD, outline=VIA_RING, width=max(1.0, r * 0.26))
    g.circle(cx, cy, hr, fill=VIA_HOLE, outline=VIA_RING, width=max(0.8, r * 0.12))


def draw_sample(g, kind, x, cy, color=None, width=34.0, compact=False, pad_outline="#e74c3c"):
    """Draw one legend sample glyph beginning at logical x, centred on cy."""
    if kind == "class":
        col = parse_color(color or UNKNOWN_CLASS_COLOR)
        g.round_polyline([(x, cy), (x + width, cy)], col, 4.0 if not compact else 3.4)
    elif kind == "top":
        g.round_polyline([(x, cy), (x + width, cy)], INK_SOFT, 3.2 if not compact else 2.8)
    elif kind == "bottom":
        col = mix(INK_SOFT, WHITE, 0.38)
        for seg in dash_polyline([(x, cy), (x + width, cy)], 7.0, 5.0):
            g.round_polyline(seg, col, 2.6 if not compact else 2.2)
    elif kind == "via":
        r = 6.2 if not compact else 5.2
        draw_via_glyph(g, x + width / 2.0, cy, r, compact=False)
    elif kind == "pad":
        w, h = (22.0, 13.0) if not compact else (18.0, 11.0)
        px = x + (width - w) / 2.0
        g.polygon(
            [(px, cy - h / 2), (px + w, cy - h / 2), (px + w, cy + h / 2), (px, cy + h / 2)],
            fill=PAD_FILL, outline=pad_outline, width=1.5,
        )
    elif kind == "pad_bottom":
        w, h = (22.0, 13.0) if not compact else (18.0, 11.0)
        px = x + (width - w) / 2.0
        corners = [(px, cy - h / 2), (px + w, cy - h / 2), (px + w, cy + h / 2), (px, cy + h / 2)]
        g.polygon(corners, fill=PAD_FILL_BOTTOM)
        dash_closed_polyline(g, corners, mix(pad_outline, WHITE, 0.2), 1.4, 4.5, 3.0)
    elif kind == "pad_nc":
        w, h = (22.0, 13.0) if not compact else (18.0, 11.0)
        px = x + (width - w) / 2.0
        g.polygon(
            [(px, cy - h / 2), (px + w, cy - h / 2), (px + w, cy + h / 2), (px, cy + h / 2)],
            fill=NC_FILL, outline=NC_BORDER, width=1.4,
        )
    elif kind == "keepout":
        w, h = (26.0, 15.0) if not compact else (22.0, 13.0)
        px = x + (width - w) / 2.0
        x1, y1, x2, y2 = px, cy - h / 2, px + w, cy + h / 2
        g.rounded_rect(x1, y1, x2, y2, radius=2.0, fill=with_alpha(KEEPOUT_RED, 22))
        for (a, b) in hatch_rect(x1 + 0.5, y1 + 0.5, x2 - 0.5, y2 - 0.5, 6.0 if compact else 7.0):
            g.line(a[0], a[1], b[0], b[1], with_alpha(KEEPOUT_RED, 100), 1.0)
        g.rounded_rect(x1, y1, x2, y2, radius=2.0, outline=with_alpha(KEEPOUT_BORDER, 165), width=1.2)
    elif kind == "grid":
        g.line(x, cy, x + width, cy, GRID_COLOR, 1.0)
        g.line(x + width / 2.0, cy - 6, x + width / 2.0, cy + 6, GRID_COLOR, 1.0)


# ---------------------------------------------------------------------------
# Keepout / route label text builders
# ---------------------------------------------------------------------------

def keepout_label_candidates(keepout, compact=False):
    name = keepout.get("name") or ""
    layers = keepout.get("layers")
    layer_suffix = ""
    if layers and set(layers) != {1, 2}:
        layer_suffix = " · " + "+".join(f"L{l}" for l in layers)
    if compact:
        out = []
        if name:
            out.append(name)
        out.append(tr("禁布区", "keepout"))
        return out
    base = tr("禁布区 KEEPOUT", "KEEPOUT")
    full = (base + " " + name) if name else base
    return [full + layer_suffix, full]


def route_label_text(summary):
    net = summary.get("net") or ""
    rid = summary.get("id") or ""
    if net and rid:
        return f"{net} · {rid}"
    return net or rid


# ---------------------------------------------------------------------------
# Main board content renderer (shared by render_board.py and render_cases.py)
# ---------------------------------------------------------------------------

def _pin_sort_key(pad):
    """Sort pads of a multi-pin component by numeric pin number, then input order."""
    raw = str(pad.get("num") or "").strip()
    try:
        return (0, int(raw), pad["index"])
    except (TypeError, ValueError):
        return (1, 0, pad["index"])


def _place_pad_labels(case, g, view, opts, pad_boxes, keepout_label_boxes,
                      route_label_boxes, via_boxes, track_obstacles, compact):
    """Place and draw pad reference labels; returns list of placed boxes."""
    pad_label_size = 10.5 if compact else 9.5
    label_bounds = opts.get("label_bounds")
    if label_bounds is None:
        label_bounds = (view.x - 8, view.y - 8, view.x + view.w + 8, view.y + view.h + 8)
    color_out = "#334155" if compact else "#5b6776"
    halo = WHITE

    pads = case["pads"]
    groups = {}
    for p in pads:
        key = p["ref"] or p["id"] or p["num"]
        groups.setdefault(key, []).append(p)

    labels = []  # (priority, index, pad, text)
    for _key, plist in groups.items():
        plist = sorted(plist, key=lambda p: p["index"])
        n = len(plist)
        if n == 1:
            p = plist[0]
            text = p["ref"] or p["id"] or p["num"]
            if text:
                labels.append((1, p["index"], p, text))
        elif n <= 6:
            seen = set()
            for p in plist:
                if p["ref"] and p["num"]:
                    text = f"{p['ref']}.{p['num']}"
                elif p["ref"]:
                    text = p["ref"] if p["id"] in ("", p["ref"]) else (p["id"] if len(plist) <= 2 else p["ref"])
                else:
                    text = p["id"] or p["num"]
                if text and text not in seen:
                    seen.add(text)
                    labels.append((1, p["index"], p, text))
        else:
            # IC-style: the ref label replaces the pin number on the first
            # pad (lowest pin number); the remaining pads show pin numbers.
            ordered = sorted(plist, key=_pin_sort_key)
            ref_pad = ordered[0]
            ref_text = ref_pad["ref"] or ""
            for p in ordered:
                if p is ref_pad and ref_text:
                    labels.append((0, p["index"], p, ref_text))
                    continue
                if p["num"] and p["num"] != p["ref"]:
                    text = p["num"]
                elif ref_text:
                    text = ""
                else:
                    text = p["num"] or p["id"] or ""
                if text:
                    labels.append((1, p["index"], p, text))
    labels.sort(key=lambda item: (item[0], item[1]))

    placed = []
    for _prio, idx, pad, text in labels:
        own_box = pad_boxes[idx]
        x0, y0, x1, y1 = own_box
        cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        pw, ph = x1 - x0, y1 - y0

        chosen = None
        # 1) inside the pad when the text comfortably fits
        tw, th = g.measure(text, pad_label_size, False)
        if tw + 2.0 <= pw - 2.0 and th + 1.0 <= ph - 2.0:
            bold_inside = len(text) <= 3
            tw2, th2 = g.measure(text, pad_label_size, bold_inside)
            box = anchored_box(cx, cy, tw2, th2, "mm")
            obs = [b for i, b in enumerate(pad_boxes) if i != idx]
            obs += keepout_label_boxes + route_label_boxes + placed + via_boxes
            if rect_within(box, label_bounds) and not any(rects_overlap(box, o, 0.8) for o in obs):
                chosen = {
                    "x": cx, "y": cy, "anchor": "mm", "bold": bold_inside,
                    "inside": True, "box": box,
                }
        # 2) adjacent positions; first pass also avoids tracks, second pass
        #    (fallback) only avoids pads / labels / vias so labels stay visible.
        if chosen is None:
            cands = [
                ("lm", x1 + 4.0, cy),
                ("rm", x0 - 4.0, cy),
                ("mb", cx, y0 - 4.0),
                ("mt", cx, y1 + 4.0),
            ]
            obs = pad_boxes + keepout_label_boxes + route_label_boxes + placed + via_boxes
            for avoid_tracks in (True, False):
                for anchor, ax, ay in cands:
                    box = anchored_box(ax, ay, tw, th, anchor)
                    if not rect_within(box, label_bounds):
                        continue
                    if any(rects_overlap(box, o, 1.2) for o in obs):
                        continue
                    if avoid_tracks and any(
                        segment_hits_rect(a, b, hw, box, 1.5) for a, b, hw in track_obstacles
                    ):
                        continue
                    chosen = {"x": ax, "y": ay, "anchor": anchor, "bold": False,
                              "inside": False, "box": box}
                    break
                if chosen is not None:
                    break
        if chosen is None:
            continue
        inside = chosen["inside"]
        if inside:
            if is_nc_net(pad["net"]):
                col = "#3c434d"
            else:
                col = "#3b3320"
            g.text(chosen["x"], chosen["y"], text, size=pad_label_size,
                   bold=chosen["bold"], color=col, anchor=chosen["anchor"])
        else:
            g.text(chosen["x"], chosen["y"], text, size=pad_label_size,
                   bold=False, color=color_out, anchor=chosen["anchor"],
                   halo=halo, halo_width=2.2)
        placed.append(expand_rect(chosen["box"], 1.5))
    return placed


def draw_board_content(g, case, view, opts=None):
    """Draw board outline, grid, keepouts, tracks, pads, vias and labels.

    ``view`` must already map :func:`view_bounds` into the target pixel rect.
    Returns a dict with useful pixel geometry (``board_px``, etc.).
    """
    opts = opts or {}
    compact = bool(opts.get("compact", False))
    grid_on = opts.get("grid", not compact)
    pad_labels_on = opts.get("pad_labels", True)
    net_labels_on = opts.get("net_labels", not compact)
    keepout_labels_on = opts.get("keepout_labels", True)
    label_bounds = opts.get("label_bounds")
    if label_bounds is None:
        label_bounds = (view.x - 8, view.y - 8, view.x + view.w + 8, view.y + view.h + 8)

    board_mil = board_outline_mil(case, view)
    bpx = view.rect_px(*board_mil)
    board_px = (bpx[0], bpx[1], bpx[2], bpx[3])
    bw_px = max(1.0, board_px[2] - board_px[0])
    bh_px = max(1.0, board_px[3] - board_px[1])

    # ---- board body -----------------------------------------------------
    radius = min(14.0 if not compact else 9.0, bw_px * 0.04, bh_px * 0.04)
    g.rounded_rect(board_px[0], board_px[1], board_px[2], board_px[3],
                   radius=radius, fill=BOARD_BG, outline=BOARD_BORDER,
                   width=2.1 if not compact else 1.7)

    # ---- subtle grid ----------------------------------------------------
    if grid_on:
        b_mil_w = board_mil[2] - board_mil[0]
        b_mil_h = board_mil[3] - board_mil[1]
        b_mm = max(b_mil_w, b_mil_h) * MM_PER_MIL
        step_mm = opts.get("grid_step_mm")
        if not step_mm:
            step_mm = 5.0 if b_mm >= 30 else (2.0 if b_mm >= 12 else 1.0)
        step_mil = float(step_mm) * MIL_PER_MM
        if step_mil > 0:
            nx = int(b_mil_w / step_mil) + 2
            ny = int(b_mil_h / step_mil) + 2
            if nx <= 120:
                k = 0
                while k * step_mil <= b_mil_w + 1e-6:
                    gx = board_mil[0] + k * step_mil
                    px, _ = view.map(gx, board_mil[1])
                    g.line(px, board_px[1] + 1, px, board_px[3] - 1, GRID_COLOR, 1.0)
                    k += 1
            if ny <= 120:
                k = 0
                while k * step_mil <= b_mil_h + 1e-6:
                    gy = board_mil[1] + k * step_mil
                    _, py = view.map(board_mil[0], gy)
                    g.line(board_px[0] + 1, py, board_px[2] - 1, py, GRID_COLOR, 1.0)
                    k += 1

    # ---- keepouts (under copper) ----------------------------------------
    keepout_rects = []
    for k in case["board"]["keepouts"]:
        ix1 = max(k["x1"], board_mil[0])
        iy1 = max(k["y1"], board_mil[1])
        ix2 = min(k["x2"], board_mil[2])
        iy2 = min(k["y2"], board_mil[3])
        if ix2 - ix1 <= 1e-6 or iy2 - iy1 <= 1e-6:
            continue
        px = view.rect_px(ix1, iy1, ix2, iy2)
        if px[2] - px[0] < 1.5 or px[3] - px[1] < 1.5:
            continue
        kr = min(3.0, (px[2] - px[0]) / 2.0, (px[3] - px[1]) / 2.0)
        g.rounded_rect(px[0], px[1], px[2], px[3], radius=kr,
                       fill=with_alpha(KEEPOUT_RED, 20))
        spacing = 7.0 if compact else 9.0
        for a, b in hatch_rect(px[0] + 1.0, px[1] + 1.0, px[2] - 1.0, px[3] - 1.0, spacing):
            g.line(a[0], a[1], b[0], b[1], with_alpha(KEEPOUT_RED, 82), 1.0)
        g.rounded_rect(px[0], px[1], px[2], px[3], radius=kr,
                       outline=with_alpha(KEEPOUT_BORDER, 160), width=1.35)
        keepout_rects.append((px, k))

    # ---- tracks ---------------------------------------------------------
    def _draw_track_group(bottom):
        for t in case["tracks"]:
            is_bottom = t["layer"] != 1
            if is_bottom != bottom:
                continue
            cls = track_class(case, t)
            color = parse_color(class_color(cls))
            pts = [view.map(x, y) for x, y in t["points"]]
            if not pts:
                continue
            w_px = view.map_len(t["width"])
            if bottom:
                w_px = max(1.9 if compact else 2.0, w_px * 0.78)
                tinted = mix(color, WHITE, 0.40)
                dash, gap = dashes_for_width(w_px, compact)
                for seg in dash_polyline(pts, dash, gap):
                    g.round_polyline(seg, tinted, w_px)
            else:
                w_px = max(2.0 if compact else 2.2, w_px)
                g.round_polyline(pts, color, w_px)

    _draw_track_group(True)
    _draw_track_group(False)

    # Thick track capsules, used as soft obstacles when placing net labels.
    track_obstacles = []
    for t in case["tracks"]:
        pts = [view.map(x, y) for x, y in t["points"]]
        hw = max(2.0 if compact else 2.2, view.map_len(t["width"])) * 0.5
        for a, b in zip(pts, pts[1:]):
            track_obstacles.append((a, b, hw))

    # ---- pads -----------------------------------------------------------
    pad_boxes = []
    for p in case["pads"]:
        corners = [view.map(x, y) for x, y in pad_corners(p)]
        xs = [c[0] for c in corners]
        ys = [c[1] for c in corners]
        pad_boxes.append((min(xs), min(ys), max(xs), max(ys)))

    def _draw_pad(p, box):
        corners = [view.map(x, y) for x, y in pad_corners(p)]
        nc = is_nc_net(p["net"])
        bottom = p["layer"] != 1
        if nc:
            fill = NC_FILL_BOTTOM if bottom else NC_FILL
            border = NC_BORDER
        else:
            fill = PAD_FILL_BOTTOM if bottom else PAD_FILL
            border = class_color(pad_class(case, p))
        wbox = max(1.0, box[2] - box[0])
        hbox = max(1.0, box[3] - box[1])
        outline_w = 1.9 if not compact else 1.6
        if wbox < 7.0 or hbox < 7.0:
            outline_w = min(outline_w, 1.2)
        if bottom:
            g.polygon(corners, fill=fill)
            bc = mix(border, WHITE, 0.18) if not nc else border
            dash = 5.0 if not compact else 4.2
            gap = 3.4 if not compact else 3.0
            for seg in dash_polyline(corners, dash, gap, closed=True):
                g.round_polyline(seg, bc, outline_w * 0.82)
        else:
            g.polygon(corners, fill=fill)
            g.polygon(corners, fill=None, outline=border, width=outline_w)

    for i, p in enumerate(case["pads"]):
        if p["layer"] != 1:
            _draw_pad(p, pad_boxes[i])
    for i, p in enumerate(case["pads"]):
        if p["layer"] == 1:
            _draw_pad(p, pad_boxes[i])

    # ---- vias -----------------------------------------------------------
    via_boxes = []
    for v in case["vias"]:
        cx, cy = view.map(v["x"], v["y"])
        r_mil = v["diameter"] / 2.0
        r = max(3.8 if compact else 4.6, r_mil * view.scale)
        drill_mil = v["drill"] / 2.0 if v["drill"] and v["drill"] > 0 else r_mil * 0.45
        hr = drill_mil * view.scale
        hr = min(max(1.35 if compact else 1.55, hr), r * 0.62)
        g.circle(cx, cy, r, fill=VIA_GOLD, outline=VIA_RING, width=max(1.1, r * 0.26))
        g.circle(cx, cy, hr, fill=VIA_HOLE, outline=VIA_RING, width=max(0.85, r * 0.12))
        via_boxes.append((cx - r - 2.0, cy - r - 2.0, cx + r + 2.0, cy + r + 2.0))

    # ---- keepout labels -------------------------------------------------
    keepout_label_boxes = []
    if keepout_labels_on:
        ksize = 9.0 if compact else 10.5
        for px, k in keepout_rects:
            kw = px[2] - px[0]
            kh = px[3] - px[1]
            cands = keepout_label_candidates(k, compact=compact)
            pad_x, pad_y = (4.5, 2.0) if compact else (6.0, 3.0)
            max_kw = None
            if not compact:
                max_kw = max(60.0, min((label_bounds[2] - label_bounds[0]) * 0.5, kw + 120.0))
            placed_info = None
            # 1) try inside the keepout box
            for cand in cands:
                if not cand:
                    continue
                cand_text = g.fit_text(cand, max_kw, ksize) if max_kw else cand
                if not cand_text:
                    continue
                tw, th = g.measure(cand_text, ksize, False)
                pw = tw + pad_x * 2
                ph = th + pad_y * 2
                if compact:
                    if not (tw + 10.0 <= kw - 4.0 and th + 7.0 <= kh - 4.0 and kw >= 26.0 and kh >= 16.0):
                        continue
                    x = px[0] + 3.0
                    y = px[1] + 3.0
                else:
                    x = px[0] + 5.0
                    y = px[1] + 5.0
                    x = min(x, label_bounds[2] - pw - 2.0)
                    x = max(x, label_bounds[0] + 2.0)
                    y = min(y, label_bounds[3] - ph - 2.0)
                    y = max(y, label_bounds[1] + 2.0)
                rect = (x, y, x + pw, y + ph)
                if any(rects_overlap(rect, b, 1.5) for b in keepout_label_boxes + (pad_boxes if compact else [])):
                    continue
                placed_info = (cand_text, tw, th, x, y, pw, ph, rect)
                break
            # 2) compact cells: small keepouts get a label just above the box
            if placed_info is None and compact:
                for cand in cands:
                    if not cand:
                        continue
                    cand_text = cand
                    tw, th = g.measure(cand_text, ksize, False)
                    pw = tw + pad_x * 2
                    ph = th + pad_y * 2
                    x = px[0]
                    x = min(x, label_bounds[2] - pw - 2.0)
                    x = max(x, label_bounds[0] + 2.0)
                    y = px[1] - ph - 3.0
                    rect = (x, y, x + pw, y + ph)
                    if not rect_within(rect, label_bounds):
                        continue
                    if any(rects_overlap(rect, b, 1.5) for b in keepout_label_boxes + pad_boxes):
                        continue
                    placed_info = (cand_text, tw, th, x, y, pw, ph, rect)
                    break
            if placed_info is None:
                continue
            text, tw, th, x, y, pw, ph, rect = placed_info
            draw_pill(g, x, y, pw, ph, border=KEEPOUT_BORDER,
                      fill_alpha=236, border_alpha=150, border_width=1.1)
            g.text(x + pad_x, y + pad_y, text, size=ksize, bold=False,
                   color=KEEPOUT_TEXT, anchor="lt")
            keepout_label_boxes.append(expand_rect(rect, 2.0))

    # ---- route / net labels --------------------------------------------
    route_label_boxes = []
    if net_labels_on and case["analysis"]["summaries"]:
        rsize = 10.5
        dot = 6.0
        pad_x, pad_y = 6.0, 3.0
        max_labels = 80
        for s in case["analysis"]["summaries"][:max_labels]:
            text = route_label_text(s)
            if not text or not s.get("label_point"):
                continue
            max_label_text = max(80.0, (label_bounds[2] - label_bounds[0]) * 0.45)
            text = g.fit_text(text, max_label_text, rsize)
            if not text:
                continue
            tw, th = g.measure(text, rsize, False)
            pw = pad_x * 2 + dot + 4.0 + tw
            ph = th + pad_y * 2
            cls = s.get("class") or case["class_by_net"].get(s.get("net") or "", "")
            color = parse_color(class_color(cls))
            pts = s.get("points") or []
            if len(pts) < 2 and s.get("tracks"):
                longest = max(s["tracks"], key=lambda t: track_length(t["points"]))
                pts = longest["points"]
            anchors = []  # (x, y) in mil; prefer along the route, then the start pad
            if len(pts) >= 2:
                for frac in (0.42, 0.58, 0.3, 0.72):
                    p = point_at_fraction(pts, frac)
                    if p is not None:
                        anchors.append(p)
            anchors.append(tuple(s["label_point"]))
            obstacles = (
                pad_boxes + keepout_label_boxes + route_label_boxes + via_boxes
                + [px for px, _k in keepout_rects]
            )

            def _anchor_clearance(ax_px, ay_px):
                pad_x = pad_y = 0.0
                for (bx0, by0, bx1, by1) in pad_boxes:
                    if bx0 - 2.0 <= ax_px <= bx1 + 2.0 and by0 - 2.0 <= ay_px <= by1 + 2.0:
                        pad_x = max(pad_x, ax_px - bx0, bx1 - ax_px)
                        pad_y = max(pad_y, ay_px - by0, by1 - ay_px)
                hw = 0.0
                for (sa, sb, thw) in track_obstacles:
                    if point_segment_distance(ax_px, ay_px, sa, sb) <= 34.0:
                        hw = max(hw, thw)
                off_h = max(10.0, 6.0 + pad_x)
                off_v = max(10.0, 6.0 + pad_y, hw + 8.0)
                return off_h, off_v

            chosen = None
            for ax_mil, ay_mil in anchors:
                ax, ay = view.map(ax_mil, ay_mil)
                off_h, off_v = _anchor_clearance(ax, ay)
                cands = [
                    (ax - pw / 2.0, ay - off_v - ph),               # above
                    (ax - pw / 2.0, ay + off_v),                    # below
                    (ax + off_h, ay - ph / 2.0),                    # right
                    (ax - off_h - pw, ay - ph / 2.0),               # left
                    (ax + off_h * 0.75, ay - off_v * 0.75 - ph),    # above-right
                    (ax - off_h * 0.75 - pw, ay - off_v * 0.75 - ph),  # above-left
                    (ax + off_h * 0.75, ay + off_v * 0.75),         # below-right
                    (ax - off_h * 0.75 - pw, ay + off_v * 0.75),    # below-left
                ]
                for lx, ly in cands:
                    rect = (lx, ly, lx + pw, ly + ph)
                    if not rect_within(rect, label_bounds):
                        continue
                    if any(rects_overlap(rect, o, 2.0) for o in obstacles):
                        continue
                    if any(segment_hits_rect(a, b, hw, rect, 1.2) for a, b, hw in track_obstacles):
                        continue
                    chosen = rect
                    break
                if chosen is not None:
                    break
            if chosen is None:
                continue
            lx, ly = chosen[0], chosen[1]
            draw_pill(g, lx, ly, pw, ph, border=color, fill_alpha=240,
                      border_alpha=160, border_width=1.1)
            g.circle(lx + pad_x + dot / 2.0, ly + ph / 2.0, 2.7, fill=color)
            g.text(lx + pad_x + dot + 4.0, ly + pad_y, text, size=rsize,
                   bold=False, color=darken(color, 0.72), anchor="lt")
            route_label_boxes.append(expand_rect(chosen, 2.0))

    # ---- pad labels -----------------------------------------------------
    pad_label_boxes = []
    if pad_labels_on:
        pad_label_boxes = _place_pad_labels(
            case, g, view, opts, pad_boxes, keepout_label_boxes,
            route_label_boxes, via_boxes, track_obstacles, compact,
        )

    return {
        "board_px": board_px,
        "keepout_rects": keepout_rects,
        "pad_boxes": pad_boxes,
        "keepout_label_boxes": keepout_label_boxes,
        "route_label_boxes": route_label_boxes,
        "pad_label_boxes": pad_label_boxes,
    }


# ---------------------------------------------------------------------------
# Shared header / section helpers
# ---------------------------------------------------------------------------

def draw_section_title(g, x, y, zh, en, width):
    """Draw a small section heading with accent bar and hairline; returns y of content."""
    g.rounded_rect(x, y + 2.0, x + 3.2, y + 15.5, radius=1.6, fill=INK)
    g.text(x + 10.0, y, tr(zh, en), size=12.5, bold=True, color=INK, anchor="lt")
    g.line(x, y + 23.0, x + width, y + 23.0, DIVIDER, 1.0)
    return y + 33.0


def build_legend_items(case):
    """Legend rows for the board sidebar."""
    items = []
    for c in CLASS_ORDER:
        items.append({
            "kind": "class", "color": CLASS_COLORS[c],
            "label": tr(
                {"high_speed": "高速 high_speed", "power": "电源 power", "signal": "信号 signal"}[c],
                {"high_speed": "high_speed (HS)", "power": "power", "signal": "signal"}[c],
            ),
        })
    custom = []
    for info in case["analysis"].get("class_info", []):
        c = info["name"]
        if c not in CLASS_ORDER and c not in custom:
            custom.append(c)
    for c in custom:
        items.append({"kind": "class", "color": UNKNOWN_CLASS_COLOR, "label": c})
    items.append({"kind": "class", "color": UNKNOWN_CLASS_COLOR,
                  "label": tr("未知 / 未分类", "unknown / unclassified")})
    items.append({"kind": "top", "label": tr("顶层走线 L1 · 实线", "top track L1 · solid")})
    items.append({"kind": "bottom", "label": tr("底层走线 L2 · 虚线", "bottom track L2 · dashed")})
    items.append({"kind": "via", "label": tr("过孔 via", "via")})
    items.append({"kind": "pad", "label": tr("顶层焊盘 · 类色边框", "top pad · class border")})
    has_bottom_pad = any(p["layer"] != 1 for p in case["pads"])
    has_nc_pad = any(is_nc_net(p["net"]) for p in case["pads"])
    if has_bottom_pad:
        items.append({"kind": "pad_bottom", "label": tr("底层焊盘 L2 · 虚线", "bottom pad L2 · dashed")})
    if has_nc_pad:
        items.append({"kind": "pad_nc", "label": tr("NC / 障碍焊盘", "NC / obstacle pad")})
    items.append({"kind": "keepout", "label": tr("禁布区 keepout", "keepout")})
    return items


def build_stats_rows(case):
    """Sidebar stats rows: (label, value) pairs (strings already formatted)."""
    case_an = case["analysis"]
    totals = case_an["totals"]
    rows = []
    rows.append((tr("布线路径", "Routes"), f"{totals['route_count']}"))
    rows.append((tr("走线段数", "Tracks"), f"{totals['track_count']}"))
    length = totals["length"]
    rows.append((
        tr("总长度", "Total length"),
        f"{length:,.1f} mil / {length * MM_PER_MIL:,.2f} mm",
    ))
    rows.append((tr("90° 弯", "90° bends"), f"{totals['bends90']}"))
    rows.append((tr("45° 弯", "45° bends"), f"{totals['bends45']}"))
    rows.append((tr("过孔", "Vias"), f"{totals['via_count']}"))
    rows.append((tr("焊盘", "Pads"), f"{len(case['pads'])}"))
    if case["board"]["keepouts"]:
        rows.append((tr("禁布区", "Keepouts"), f"{len(case['board']['keepouts'])}"))
    layers = case["board"]["layers"]
    layer_txt = f"{layers}"
    if layers <= 4:
        layer_txt += " · " + "+".join(f"L{i}" for i in range(1, layers + 1))
    rows.append((tr("层数", "Layers"), layer_txt))
    return rows
