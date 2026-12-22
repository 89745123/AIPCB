'use strict';
/**
 * templates.js — two-point relation analysis + 90°/45° connector templates.
 *
 * The user's routing idea in one sentence:
 *   "Take the positional relation of the two points, pull a short stub out of
 *    each pad, drop a via when changing layer, minimise routing and 90° turns;
 *    you may first drop vertically and then use ONE 45° transition; keep
 *    high-speed and power nets on the top or bottom layer."
 *
 * Templates operate between the two escape endpoints Ea and Eb.  The router
 * prepends/appends the pull-out stubs (pad centre -> Ea / Eb -> pad centre).
 */

const { dist, sub, len, simplify, EPS } = require('./geom');

const TOL = 0.75; // mil: treat <0.75 mil as aligned

function compass(v) {
  if (!v) return null;
  if (Math.abs(v[0]) > 1e-6 && Math.abs(v[1]) > 1e-6) {
    return (v[1] > 0 ? 'N' : 'S') + (v[0] > 0 ? 'E' : 'W');
  }
  if (v[0] > 0) return 'E';
  if (v[0] < 0) return 'W';
  if (v[1] > 0) return 'N';
  if (v[1] < 0) return 'S';
  return null;
}

function dirVec(d) {
  if (!d) return null;
  if (Array.isArray(d)) return d;
  return compass(d);
}

/** Analyse the relation between two endpoint descriptors. */
function analyzeRelation(A, B, exitA, exitB) {
  const dx = B.x - A.x, dy = B.y - A.y;
  const d = Math.hypot(dx, dy);
  const ax = Math.abs(dx), ay = Math.abs(dy);
  // relation classification tolerates a slight offset (e.g. R3.2→U1.14 is
  // 1 mil off the pad row); connector geometry still uses the stricter TOL.
  const relTol = Math.max(1.5, 0.01 * Math.max(ax, ay));
  let axis = 'diagonal';
  if (ax <= relTol && ay > relTol) axis = 'vertical';
  else if (ay <= relTol && ax > relTol) axis = 'horizontal';
  else if (ax <= relTol && ay <= relTol) axis = 'coincident';
  let relation = { horizontal: 'same-row', vertical: 'same-column', diagonal: 'diagonal', coincident: 'coincident' }[axis];
  const dirAB = d > EPS ? { x: dx / d, y: dy / d } : { x: 0, y: 0 };
  const dirBA = { x: -dirAB.x, y: -dirAB.y };
  const ea = exitA ? { x: exitA[0], y: exitA[1] } : null;
  const eb = exitB ? { x: exitB[0], y: exitB[1] } : null;
  const facingA = ea ? +(ea.x * dirAB.x + ea.y * dirAB.y).toFixed(2) : null;
  const facingB = eb ? +(eb.x * dirBA.x + eb.y * dirBA.y).toFixed(2) : null;
  let quadrant = null;
  if (axis === 'diagonal') {
    quadrant = (dy >= 0 ? 'N' : 'S') + (dx >= 0 ? 'E' : 'W');
  } else if (axis === 'horizontal') quadrant = dx >= 0 ? 'E' : 'W';
  else if (axis === 'vertical') quadrant = dy >= 0 ? 'N' : 'S';

  // recommended patterns (for relation CLI / documentation)
  const rec = [];
  if (axis === 'horizontal' || axis === 'vertical') rec.push('straight');
  if (axis === 'diagonal') {
    if (ay >= ax) rec.push('V45', 'V45H', 'H45', 'H45V');
    else rec.push('H45', 'H45V', 'V45', 'V45H');
    if (ay >= 2 && ax >= 2) rec.push('V45H45V', 'H45V45H');
    rec.push('L_VH', 'L_HV');
  }
  return {
    dx: +dx.toFixed(2), dy: +dy.toFixed(2), dist: +d.toFixed(2),
    axis, relation, quadrant,
    delta: { x: +ax.toFixed(2), y: +ay.toFixed(2) },
    is45: axis === 'diagonal' && Math.abs(ax - ay) <= Math.max(2, 0.02 * Math.max(ax, ay)),
    exits: { from: compass(exitA), to: compass(exitB) },
    facing: { from: facingA, to: facingB },
    recommended: rec,
    direction: { x: Math.sign(dx), y: Math.sign(dy) },
  };
}

/**
 * Build connector candidates from Ea to Eb (between escape endpoints).
 * Each candidate: { pattern, points, firstDir, meta }
 * firstDir is the direction of the first non-degenerate segment:
 * 'V' vertical, 'H' horizontal, 'D' 45° diagonal.
 */
function connectorCandidates(Ea, Eb) {
  const dx = Eb.x - Ea.x, dy = Eb.y - Ea.y;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  const sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1;
  const out = [];
  const push = (pattern, points, firstDir, meta = {}) => {
    const pts = simplify(points, 1e-6);
    if (pts.length < 2) return;
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
    if (L < 1) return;
    out.push({ pattern, points: pts, firstDir, length: +L.toFixed(3), meta });
  };
  const P = (x, y) => ({ x, y });

  if (ax <= TOL && ay <= TOL) return out;

  // straight (aligned)
  if (ax <= TOL || ay <= TOL) {
    push(ax <= TOL ? 'straight-V' : 'straight-H', [Ea, Eb], ax <= TOL ? 'V' : 'H', {});
  }

  if (ax > TOL && ay > TOL) {
    // L shapes: one 90° bend
    push('L_HV', [Ea, P(Eb.x, Ea.y), Eb], 'H', { bends: '1x90' });
    push('L_VH', [Ea, P(Ea.x, Eb.y), Eb], 'V', { bends: '1x90' });

    // ---- single-45 family: vertical lead + 45° + horizontal tail
    {
      const s = Math.min(ax, ay);
      const vLead = ay - s;
      const hTail = ax - s;
      const p1 = P(Ea.x, Ea.y + sy * vLead);
      const p2 = P(Ea.x + sx * s, Ea.y + sy * (vLead + s)); // y == Eb.y
      let name = 'V45H';
      if (hTail <= TOL) name = 'V45';
      else if (vLead <= TOL) name = '45H';
      push(name, [Ea, p1, p2, Eb], vLead > TOL ? 'V' : 'D', { vLead: +vLead.toFixed(2), diagonal: +s.toFixed(2), hTail: +hTail.toFixed(2) });
    }
    // ---- single-45 family: horizontal lead + 45° + vertical tail
    {
      const s = Math.min(ax, ay);
      const hLead = ax - s;
      const vTail = ay - s;
      const p1 = P(Ea.x + sx * hLead, Ea.y);
      const p2 = P(Ea.x + sx * (hLead + s), Ea.y + sy * s); // x == Eb.x
      let name = 'H45V';
      if (vTail <= TOL) name = 'H45';
      else if (hLead <= TOL) name = '45V';
      push(name, [Ea, p1, p2, Eb], hLead > TOL ? 'H' : 'D', { hLead: +hLead.toFixed(2), diagonal: +s.toFixed(2), vTail: +vTail.toFixed(2) });
    }

    // ---- two-45 family, vertical ends: V + 45° + H + 45° + V
    {
      const s = Math.min(ax / 2, ay / 2);
      if (s > TOL) {
        const hMid = ax - 2 * s;
        const vRem = ay - 2 * s;
        const vLeads = vRem > TOL
          ? [vRem / 2, vRem, 0]
          : [0];
        for (const vLead of vLeads) {
          const vTail = vRem - vLead;
          const p1 = P(Ea.x, Ea.y + sy * vLead);
          const p2 = P(p1.x + sx * s, p1.y + sy * s);
          const p3 = P(p2.x + sx * hMid, p2.y);
          const p4 = P(p3.x + sx * s, p3.y + sy * s);
          push('V45H45V', [Ea, p1, p2, p3, p4, Eb], vLead > TOL ? 'V' : 'D', {
            vLead: +vLead.toFixed(2), diagonal: +s.toFixed(2), hMid: +hMid.toFixed(2), vTail: +vTail.toFixed(2),
          });
        }
      }
    }
    // ---- two-45 family, horizontal ends: H + 45° + V + 45° + H
    {
      const s = Math.min(ax / 2, ay / 2);
      if (s > TOL) {
        const vMid = ay - 2 * s;
        const hRem = ax - 2 * s;
        const hLeads = hRem > TOL
          ? [hRem / 2, hRem, 0]
          : [0];
        for (const hLead of hLeads) {
          const hTail = hRem - hLead;
          const p1 = P(Ea.x + sx * hLead, Ea.y);
          const p2 = P(p1.x + sx * s, p1.y + sy * s);
          const p3 = P(p2.x, p2.y + sy * vMid);
          const p4 = P(p3.x + sx * s, p3.y + sy * s);
          push('H45V45H', [Ea, p1, p2, p3, p4, Eb], hLead > TOL ? 'H' : 'D', {
            hLead: +hLead.toFixed(2), diagonal: +s.toFixed(2), vMid: +vMid.toFixed(2), hTail: +hTail.toFixed(2),
          });
        }
      }
    }
  }

  // de-duplicate identical geometries (e.g. zero-length lead variants)
  const seen = new Set();
  return out.filter(c => {
    const key = c.points.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Escape endpoint for a pad-like object along cardinal dir. */
function escapeEndpoint(padLike, dir, extra) {
  if (!padLike || padLike.kind === 'point' || !dir) return { x: padLike.x, y: padLike.y };
  // distance from pad centre to the pad boundary along `dir` (cardinal or 45°)
  const hw = (padLike.w || 0) / 2, hh = (padLike.h || 0) / 2;
  const dx = Math.abs(dir[0] || 0), dy = Math.abs(dir[1] || 0);
  let half = Infinity;
  if (dx > 1e-9) half = Math.min(half, hw / dx);
  if (dy > 1e-9) half = Math.min(half, hh / dy);
  if (!Number.isFinite(half)) half = 0;
  const e = Number.isFinite(Number(extra)) ? Number(extra) : 0;
  return { x: padLike.x + dir[0] * (half + e), y: padLike.y + dir[1] * (half + e) };
}

function firstSegDir(points) {
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x, dy = points[i].y - points[i - 1].y;
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax + ay < 1e-6) continue;
    if (ax > 1e-6 && ay > 1e-6 && Math.abs(ax - ay) <= Math.max(1, 0.05 * Math.max(ax, ay))) return 'D';
    return ax >= ay ? 'H' : 'V';
  }
  return 'H';
}

/**
 * Lane detour candidates: go out to a parallel lane and back.
 *  - horizontal lane y=yl: vertical lead -> 45° -> horizontal -> 45° -> vertical lead
 *  - vertical lane x=xl : horizontal lead -> 45° -> vertical -> 45° -> horizontal lead
 * plus pure 90° lane variants.  Used only when the direct 90°/45° candidates are
 * blocked (e.g. a component in between, or a high-speed net that must not via).
 */
function laneDetourCandidates(Ea, Eb, lanes = {}) {
  const out = [];
  const push = (pattern, points, meta = {}) => {
    const pts = simplify(points, 1e-6);
    if (pts.length < 2) return;
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
    if (L < 1) return;
    out.push({ pattern, points: pts, firstDir: firstSegDir(pts), length: +L.toFixed(3), meta });
  };
  const swap = p => ({ x: p.y, y: p.x });

  const horiz = (ea, eb, yl, factor = 1) => {
    const dx = eb.x - ea.x;
    if (Math.abs(dx) < 1) return null;
    const sx = dx >= 0 ? 1 : -1;
    const adx = Math.abs(dx);
    const dA = yl - ea.y, dB = eb.y - yl;
    let sA = Math.min(Math.abs(dA), adx / 2) * factor;
    let sB = Math.min(Math.abs(dB), adx / 2) * factor;
    if (sA + sB > adx && sA + sB > 1e-6) { const k = adx / (sA + sB); sA *= k; sB *= k; }
    const pts = [ea];
    let cur = { x: ea.x, y: ea.y };
    const leadA = Math.abs(dA) - sA;
    if (leadA > 1e-6) { cur = { x: cur.x, y: cur.y + Math.sign(dA) * leadA }; pts.push(cur); }
    if (sA > 1e-6) { cur = { x: cur.x + sx * sA, y: cur.y + Math.sign(dA) * sA }; pts.push(cur); }
    if (sB > 1e-6) {
      pts.push({ x: eb.x - sx * sB, y: yl });
      pts.push({ x: eb.x, y: yl + Math.sign(dB) * sB });
      const leadB = Math.abs(dB) - sB;
      if (leadB > 1e-6) pts.push({ x: eb.x, y: eb.y });
    } else {
      pts.push({ x: eb.x, y: yl });
      if (Math.abs(dB) > 1e-6) pts.push({ x: eb.x, y: eb.y });
    }
    pts.push(eb);
    return pts;
  };

  const FACTORS = [1, 0.5, 0.25];
  for (const yl of lanes.horizontal || []) {
    for (const f of FACTORS) {
      const p = horiz(Ea, Eb, yl, f);
      if (p) push('detour-H', p, { laneY: +yl.toFixed(2), sFactor: f });
    }
    if (Math.abs(Ea.y - yl) > 1e-6 || Math.abs(Eb.y - yl) > 1e-6) {
      push('detour-H90', [Ea, { x: Ea.x, y: yl }, { x: Eb.x, y: yl }, Eb], { laneY: +yl.toFixed(2) });
    }
  }
  for (const xl of lanes.vertical || []) {
    for (const f of FACTORS) {
      const p = horiz(swap(Ea), swap(Eb), xl, f);
      if (p) push('detour-V', p.map(swap), { laneX: +xl.toFixed(2), sFactor: f });
    }
    if (Math.abs(Ea.x - xl) > 1e-6 || Math.abs(Eb.x - xl) > 1e-6) {
      push('detour-V90', [Ea, { x: xl, y: Ea.y }, { x: xl, y: Eb.y }, Eb], { laneX: +xl.toFixed(2) });
    }
  }
  const seen = new Set();
  return out.filter(c => {
    const k = c.points.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Chamfered orthogonal candidates — the style shown in the user's reference:
 * long vertical / horizontal runs joined by SHORT 45° corner cuts, not long
 * diagonals.  Default style of the router (`style: "chamfered"`).
 *
 *   C-VH : vertical lead -> 45° chamfer (c) -> horizontal tail   (image-1 shape)
 *   C-HV : horizontal lead -> 45° chamfer (c) -> vertical tail
 *   C-VV : V -> 45°(c) -> H -> 45°(c) -> V   (both ends vertical)
 *   C-HH : H -> 45°(c) -> V -> 45°(c) -> H   (both ends horizontal)
 *   L_HV / L_VH : plain 90° corners (fallback; penalised by bend90)
 *
 * c = min(chamfer, ax, ay) for single-corner patterns
 * c = min(chamfer, ax/2, ay/2) for double-corner patterns.
 * When a leg is shorter than c the chamfer shrinks (a pure 45° diagonal is the
 * limiting case of C-VH/C-HV).
 */
function chamferCandidates(Ea, Eb, opts = {}) {
  const c0 = Number(opts.chamfer != null ? opts.chamfer : 25);
  const dx = Eb.x - Ea.x, dy = Eb.y - Ea.y;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  const sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1;
  const out = [];
  const push = (pattern, points, firstDir, meta = {}) => {
    const pts = simplify(points, 1e-6);
    if (pts.length < 2) return;
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
    if (L < 1) return;
    out.push({ pattern, points: pts, firstDir, length: +L.toFixed(3), meta });
  };
  const P = (x, y) => ({ x, y });
  if (ax <= TOL && ay <= TOL) return out;
  if (ax <= TOL || ay <= TOL) {
    push(ax <= TOL ? 'straight-V' : 'straight-H', [Ea, Eb], ax <= TOL ? 'V' : 'H', {});
    return out;
  }

  // plain 90° fallbacks (higher cost via bend90; used only when chamfers fail)
  push('L_HV', [Ea, P(Eb.x, Ea.y), Eb], 'H', { bends: '1x90' });
  push('L_VH', [Ea, P(Ea.x, Eb.y), Eb], 'V', { bends: '1x90' });

  // single-corner chamfer
  const c1 = Math.min(Math.max(0, c0), ax, ay);
  if (c1 > TOL) {
    // C-VH: vertical lead, 45° corner cut, horizontal tail (image-1 shape)
    {
      const p1 = P(Ea.x, Ea.y + sy * (ay - c1));
      const p2 = P(Ea.x + sx * c1, Eb.y);
      const name = (ax - c1) <= TOL ? 'C-VH' : 'C-VH';
      push(name, [Ea, p1, p2, Eb], 'V', { chamfer: +c1.toFixed(2), vLead: +(ay - c1).toFixed(2), hTail: +(ax - c1).toFixed(2) });
    }
    // C-HV: horizontal lead, 45° corner cut, vertical tail
    {
      const p1 = P(Ea.x + sx * (ax - c1), Ea.y);
      const p2 = P(Eb.x, Ea.y + sy * c1);
      push('C-HV', [Ea, p1, p2, Eb], 'H', { chamfer: +c1.toFixed(2), hLead: +(ax - c1).toFixed(2), vTail: +(ay - c1).toFixed(2) });
    }
  }

  // two-corner chamfer (both ends vertical / both ends horizontal)
  const c2 = Math.min(Math.max(0, c0), ax / 2, ay / 2);
  if (c2 > TOL) {
    // C-VV: V -> 45 -> H -> 45 -> V
    {
      const hMid = ax - 2 * c2;
      const vRem = ay - 2 * c2;
      const leads = vRem > TOL ? [vRem / 2, vRem, 0] : [0];
      for (const vLead of leads) {
        const vTail = vRem - vLead;
        const p1 = P(Ea.x, Ea.y + sy * vLead);
        const p2 = P(p1.x + sx * c2, p1.y + sy * c2);
        const p3 = P(p2.x + sx * hMid, p2.y);
        const p4 = P(p3.x + sx * c2, p3.y + sy * c2);
        push('C-VV', [Ea, p1, p2, p3, p4, Eb], vLead > TOL ? 'V' : 'D', {
          chamfer: +c2.toFixed(2), vLead: +vLead.toFixed(2), hMid: +hMid.toFixed(2), vTail: +vTail.toFixed(2),
        });
      }
    }
    // C-HH: H -> 45 -> V -> 45 -> H
    {
      const vMid = ay - 2 * c2;
      const hRem = ax - 2 * c2;
      const leads = hRem > TOL ? [hRem / 2, hRem, 0] : [0];
      for (const hLead of leads) {
        const hTail = hRem - hLead;
        const p1 = P(Ea.x + sx * hLead, Ea.y);
        const p2 = P(p1.x + sx * c2, p1.y + sy * c2);
        const p3 = P(p2.x, p2.y + sy * vMid);
        const p4 = P(p3.x + sx * c2, p3.y + sy * c2);
        push('C-HH', [Ea, p1, p2, p3, p4, Eb], hLead > TOL ? 'H' : 'D', {
          chamfer: +c2.toFixed(2), hLead: +hLead.toFixed(2), vMid: +vMid.toFixed(2), hTail: +hTail.toFixed(2),
        });
      }
    }
  }

  const seen = new Set();
  return out.filter(c => {
    const key = c.points.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Cut every 90° interior corner of a polyline with a 45° chamfer of size c
 * (cut back <= 45% of each adjacent leg so neighbouring chamfers never overlap).
 * Non-90° corners are left untouched for the DRC/angle check to judge.
 */
function chamferPolyline(points, c = 25) {
  const pts = simplify(points, 1e-6);
  if (!(c > 0) || pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1], P = pts[i], next = pts[i + 1];
    const v1 = { x: P.x - prev.x, y: P.y - prev.y };
    const v2 = { x: next.x - P.x, y: next.y - P.y };
    const l1 = Math.hypot(v1.x, v1.y), l2 = Math.hypot(v2.x, v2.y);
    if (l1 < 1e-6 || l2 < 1e-6) continue;
    const cos = (v1.x * v2.x + v1.y * v2.y) / (l1 * l2);
    if (Math.abs(cos) <= 0.05) {
      const cut = Math.min(c, l1 * 0.45, l2 * 0.45);
      if (cut > 0.5) {
        const u1 = { x: v1.x / l1, y: v1.y / l1 };
        const u2 = { x: v2.x / l2, y: v2.y / l2 };
        out.push({ x: P.x - u1.x * cut, y: P.y - u1.y * cut });
        out.push({ x: P.x + u2.x * cut, y: P.y + u2.y * cut });
        continue;
      }
    }
    out.push({ x: P.x, y: P.y });
  }
  out.push(pts[pts.length - 1]);
  return simplify(out, 1e-6);
}

/**
 * Waypoint connector: follow plan waypoints (a hand-planned H/V trunk skeleton)
 * from Ea to Eb and cut every 90° corner with a 45° chamfer.
 */
function waypointConnector(Ea, Eb, waypoints, c = 25) {
  const pts = chamferPolyline([Ea, ...waypoints.map(p => ({ x: Number(p[0]), y: Number(p[1]) })), Eb], c);
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return { pattern: 'waypoint', points: pts, firstDir: firstSegDir(pts), length: +L.toFixed(3), meta: { waypoints: waypoints.length, chamfer: c } };
}

module.exports = {
  TOL, compass, dirVec, analyzeRelation, connectorCandidates, chamferCandidates, chamferPolyline, waypointConnector, escapeEndpoint, laneDetourCandidates, firstSegDir,
};
