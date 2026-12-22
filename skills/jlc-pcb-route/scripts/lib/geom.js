'use strict';
/**
 * geom.js — small 2D geometry kernel for the two-point PCB router.
 * Units are whatever the caller uses (this skill uses mil).
 * PCB coordinates: x right, y up (EasyEDA Pro convention).
 */

const EPS = 1e-7;

function pt(x, y) { return { x, y }; }
function add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
function mul(a, k) { return { x: a.x * k, y: a.y * k }; }
function dot(a, b) { return a.x * b.x + a.y * b.y; }
function cross(a, b) { return a.x * b.y - a.y * b.x; }
function len(a) { return Math.hypot(a.x, a.y); }
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function norm(a) { const l = len(a); return l > EPS ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }; }

/** Closest point on segment ab to p. */
function closestOnSeg(p, a, b) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 <= EPS) return { x: a.x, y: a.y, t: 0 };
  let t = dot(sub(p, a), ab) / l2;
  t = Math.max(0, Math.min(1, t));
  return { x: a.x + ab.x * t, y: a.y + ab.y * t, t };
}

function distPointSeg(p, a, b) {
  return dist(p, closestOnSeg(p, a, b));
}

function orient(a, b, c) { return cross(sub(b, a), sub(c, a)); }

function onSeg(a, b, p, tol = 1e-6) {
  if (Math.abs(orient(a, b, p)) > tol * Math.max(1, len(sub(b, a)))) return false;
  return p.x >= Math.min(a.x, b.x) - tol && p.x <= Math.max(a.x, b.x) + tol
      && p.y >= Math.min(a.y, b.y) - tol && p.y <= Math.max(a.y, b.y) + tol;
}

function segsIntersect(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d);
  const o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return onSeg(a, b, c) || onSeg(a, b, d) || onSeg(c, d, a) || onSeg(c, d, b);
}

/** Minimum distance between two closed segments. */
function distSegSeg(a, b, c, d) {
  if (segsIntersect(a, b, c, d)) return 0;
  return Math.min(
    distPointSeg(a, c, d), distPointSeg(b, c, d),
    distPointSeg(c, a, b), distPointSeg(d, a, b),
  );
}

function rectOf(x1, y1, x2, y2) {
  return { x1: Math.min(x1, x2), y1: Math.min(y1, y2), x2: Math.max(x1, x2), y2: Math.max(y1, y2) };
}
function padRect(p) {
  return rectOf(p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2);
}
function expandRect(r, m) {
  return { x1: r.x1 - m, y1: r.y1 - m, x2: r.x2 + m, y2: r.y2 + m };
}
function pointInRect(p, r) {
  return p.x >= r.x1 && p.x <= r.x2 && p.y >= r.y1 && p.y <= r.y2;
}
function distPointRect(p, r) {
  const dx = Math.max(r.x1 - p.x, 0, p.x - r.x2);
  const dy = Math.max(r.y1 - p.y, 0, p.y - r.y2);
  return Math.hypot(dx, dy);
}
function segIntersectsRect(a, b, r) {
  if (pointInRect(a, r) || pointInRect(b, r)) return true;
  const c1 = { x: r.x1, y: r.y1 }, c2 = { x: r.x2, y: r.y1 };
  const c3 = { x: r.x2, y: r.y2 }, c4 = { x: r.x1, y: r.y2 };
  return segsIntersect(a, b, c1, c2) || segsIntersect(a, b, c2, c3)
      || segsIntersect(a, b, c3, c4) || segsIntersect(a, b, c4, c1);
}
function distSegRect(a, b, r) {
  if (segIntersectsRect(a, b, r)) return 0;
  const c1 = { x: r.x1, y: r.y1 }, c2 = { x: r.x2, y: r.y1 };
  const c3 = { x: r.x2, y: r.y2 }, c4 = { x: r.x1, y: r.y2 };
  return Math.min(
    distSegSeg(a, b, c1, c2), distSegSeg(a, b, c2, c3),
    distSegSeg(a, b, c3, c4), distSegSeg(a, b, c4, c1),
  );
}

function segLen(a, b) { return dist(a, b); }
function polylineLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

/** Remove duplicate and collinear (same direction) interior points. */
function simplify(pts, tol = 1e-6) {
  const out = [];
  for (const p of pts) {
    if (!out.length || dist(out[out.length - 1], p) > tol) out.push({ x: p.x, y: p.y });
  }
  if (out.length < 3) return out;
  const res = [out[0]];
  for (let i = 1; i < out.length - 1; i++) {
    const a = res[res.length - 1], b = out[i], c = out[i + 1];
    const ab = sub(b, a), bc = sub(c, b);
    const l1 = len(ab), l2 = len(bc);
    if (l1 <= tol || l2 <= tol) continue;
    const cos = Math.max(-1, Math.min(1, dot(ab, bc) / (l1 * l2)));
    // collinear & same direction => merge
    if (Math.abs(cross(ab, bc)) <= tol * l1 * l2 && cos > 0.999999) continue;
    res.push(b);
  }
  res.push(out[out.length - 1]);
  return res;
}

/**
 * Bend classification for a polyline. Turn angle = deviation from straight
 * (0 = straight, 45 = 45-degree turn, 90 = right-angle turn, 180 = reversal).
 */
function bends(pts, tolDeg = 2.0) {
  const list = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const v1 = sub(b, a), v2 = sub(c, b);
    const l1 = len(v1), l2 = len(v2);
    if (l1 <= EPS || l2 <= EPS) continue;
    const cos = Math.max(-1, Math.min(1, dot(v1, v2) / (l1 * l2)));
    const deg = Math.acos(cos) * 180 / Math.PI;
    let kind = 'other';
    if (deg <= tolDeg) kind = 'straight';
    else if (Math.abs(deg - 45) <= tolDeg) kind = '45';
    else if (Math.abs(deg - 90) <= tolDeg) kind = '90';
    else if (Math.abs(deg - 135) <= tolDeg) kind = '135';
    list.push({ i, deg, kind, at: b });
  }
  return list;
}

function countBends(pts, tolDeg = 2.0) {
  const b = bends(pts, tolDeg);
  return {
    b90: b.filter(x => x.kind === '90' || x.kind === '135').length,
    b45: b.filter(x => x.kind === '45').length,
    other: b.filter(x => x.kind === 'other'),
    all: b,
  };
}

/** Signed angle of segment in degrees (-180..180). */
function angleDeg(a, b) {
  return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
}

/** True if every point of the capsule (centerline +- halfWidth) is inside rect. */
function capsuleInsideRect(pts, halfWidth, r, tol = 1e-6) {
  for (const p of pts) {
    if (p.x - halfWidth < r.x1 - tol || p.x + halfWidth > r.x2 + tol) return false;
    if (p.y - halfWidth < r.y1 - tol || p.y + halfWidth > r.y2 + tol) return false;
  }
  return true;
}

/** Distance from a circle (cx,cy,r) to rect (gap; negative if overlap). */
function circleRectGap(cx, cy, r, rect) {
  return distPointRect({ x: cx, y: cy }, rect) - r;
}
function circleSegGap(cx, cy, r, a, b, halfW) {
  return distPointSeg({ x: cx, y: cy }, a, b) - r - halfW;
}
function segSegGap(a, b, halfW1, c, d, halfW2) {
  return distSegSeg(a, b, c, d) - halfW1 - halfW2;
}
function segRectGap(a, b, halfW, rect) {
  return distSegRect(a, b, rect) - halfW;
}

module.exports = {
  EPS, pt, add, sub, mul, dot, cross, len, dist, norm, closestOnSeg,
  distPointSeg, orient, onSeg, segsIntersect, distSegSeg,
  rectOf, padRect, expandRect, pointInRect, distPointRect, segIntersectsRect, distSegRect,
  segLen, polylineLength, simplify, bends, countBends, angleDeg,
  capsuleInsideRect, circleRectGap, circleSegGap, segSegGap, segRectGap,
};
