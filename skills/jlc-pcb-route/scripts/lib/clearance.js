'use strict';
/**
 * clearance.js — design-rule checks shared by the router (fast, first-only)
 * and the verifier (full list).  Different-net copper on the same layer must
 * keep `rules.clearance`; vias are through-hole and are checked on every layer.
 */

const geom = require('./geom');

function makeCtx(model, tracks = [], vias = []) {
  // Pads on a normal copper layer live on that layer; anything else (e.g. the
  // EasyEDA layer 12 THT/slot pads such as the USB-C shell) is through-hole
  // copper and must be respected on every copper layer.
  const padLayers = p => {
    const L = Number(p.layer);
    return model.allLayers.includes(L) ? [L] : model.allLayers.slice();
  };
  return {
    model,
    board: model.board,
    rules: model.rules,
    pads: model.pads.map(p => ({
      id: p.id, ref: p.ref, num: p.num, net: p.net, x: p.x, y: p.y, w: p.w, h: p.h,
      layer: p.layer, layers: padLayers(p), rect: geom.padRect(p),
    })),
    tracks,
    // normalise vias to {net,x,y,diameter,drill}; router/verify store `at:[x,y]`
    vias: vias.map(v => ({
      ...v,
      x: v.x != null ? v.x : v.at[0],
      y: v.y != null ? v.y : v.at[1],
      diameter: v.diameter || (model.rules && model.rules.viaDiameter) || 24,
      drill: v.drill || (model.rules && model.rules.viaDrill) || 12,
    })),
  };
}

function trackSegments(t) {
  const segs = [];
  const pts = t.points || [];
  for (let i = 1; i < pts.length; i++) {
    segs.push([
      { x: pts[i - 1][0], y: pts[i - 1][1] },
      { x: pts[i][0], y: pts[i][1] },
    ]);
  }
  return segs;
}

function pointOf(seg, t) {
  return { x: seg.a.x + (seg.b.x - seg.a.x) * t, y: seg.a.y + (seg.b.y - seg.a.y) * t };
}

/**
 * Check one track segment against the rest of the board.
 * Returns an array of violations (or []).  With {firstOnly:true} stops early.
 */
function segmentViolations(ctx, seg, opts = {}) {
  const { net, layer, width, a, b } = seg;
  const rules = ctx.rules;
  const halfW = width / 2;
  const cl = rules.clearance;
  const tol = 1e-6;
  const out = [];
  const push = (v) => { out.push(v); return opts.firstOnly ? true : false; };

  // board edge: capsule must sit inside the edge-clearance inset
  const inner = {
    x1: rules.edgeClearance, y1: rules.edgeClearance,
    x2: ctx.board.width - rules.edgeClearance, y2: ctx.board.height - rules.edgeClearance,
  };
  if (!geom.capsuleInsideRect([a, b], halfW, inner, 1e-6)) {
    if (push({ code: 'EDGE', level: 'error', net, at: [(a.x + b.x) / 2, (a.y + b.y) / 2], msg: `track (${net}) is inside the ${rules.edgeClearance} mil board-edge keepout` })) return out;
  }

  // keepouts: no copper at all
  for (const k of ctx.board.keepouts || []) {
    if (k.layers && !k.layers.includes(layer)) continue;
    if (geom.segRectGap(a, b, halfW, k) < -tol) {
      if (push({ code: 'KEEPOUT', level: 'error', net, other: k.name, at: [(a.x + b.x) / 2, (a.y + b.y) / 2], msg: `track (${net}) enters keepout "${k.name}"` })) return out;
    }
  }

  // pads (same layer, different net)
  for (const p of ctx.pads) {
    if (p.layers && !p.layers.includes(Number(layer))) continue;
    if (!p.layers && p.layer !== layer) continue;
    if (p.net && p.net === net) continue;
    const gap = geom.segRectGap(a, b, halfW, p.rect);
    if (gap < cl - tol) {
      const c = geom.closestOnSeg({ x: p.x, y: p.y }, a, b);
      if (push({
        code: 'CLEARANCE', level: 'error', net, other: p.net || '(NC)', otherPad: p.id,
        at: [+c.x.toFixed(2), +c.y.toFixed(2)],
        msg: `track (${net}) is ${gap.toFixed(1)} mil from pad ${p.id} (${p.net || 'NC'}) — min ${cl}`,
      })) return out;
    }
  }

  // other tracks (same layer, different net)
  for (const t of ctx.tracks) {
    if (t.layer !== layer) continue;
    if (t.net && t.net === net) continue;
    for (const [c, d] of trackSegments(t)) {
      const gap = geom.segSegGap(a, b, halfW, c, d, (t.width || 0) / 2);
      if (gap < cl - tol) {
        const cpt = geom.closestOnSeg({ x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 }, a, b);
        if (push({
          code: 'CLEARANCE', level: 'error', net, other: t.net,
          at: [+cpt.x.toFixed(2), +cpt.y.toFixed(2)],
          msg: `track (${net}) is ${gap.toFixed(1)} mil from track (${t.net}) — min ${cl}`,
        })) return out;
      }
    }
  }

  // vias (through-hole: checked on every layer)
  for (const v of ctx.vias) {
    if (v.net && v.net === net) continue;
    const gap = geom.circleSegGap(v.x, v.y, (v.diameter || rules.viaDiameter) / 2, a, b, halfW);
    if (gap < cl - tol) {
      const c = geom.closestOnSeg({ x: v.x, y: v.y }, a, b);
      if (push({
        code: 'CLEARANCE', level: 'error', net, other: v.net,
        at: [+c.x.toFixed(2), +c.y.toFixed(2)],
        msg: `track (${net}) is ${gap.toFixed(1)} mil from via (${v.net}) — min ${cl}`,
      })) return out;
    }
  }
  return out;
}

/** Check one through-hole via. Vias span all layers. */
function viaViolations(ctx, via, opts = {}) {
  const { net, x, y } = via;
  const rules = ctx.rules;
  const r = (via.diameter || rules.viaDiameter) / 2;
  const cl = rules.clearance;
  const tol = 1e-6;
  const out = [];
  const push = (v) => { out.push(v); return opts.firstOnly ? true : false; };

  const inner = {
    x1: rules.edgeClearance, y1: rules.edgeClearance,
    x2: ctx.board.width - rules.edgeClearance, y2: ctx.board.height - rules.edgeClearance,
  };
  if (x - r < inner.x1 - tol || x + r > inner.x2 + tol || y - r < inner.y1 - tol || y + r > inner.y2 + tol) {
    if (push({ code: 'EDGE', level: 'error', net, at: [x, y], msg: `via (${net}) is inside the ${rules.edgeClearance} mil board-edge keepout` })) return out;
  }
  for (const k of ctx.board.keepouts || []) {
    if (k.layers && k.layers.length === 0) continue;
    if (geom.distPointRect({ x, y }, k) - r < -tol) {
      if (push({ code: 'KEEPOUT', level: 'error', net, other: k.name, at: [x, y], msg: `via (${net}) enters keepout "${k.name}"` })) return out;
    }
  }
  for (const p of ctx.pads) {
    if (p.net && p.net === net) continue;
    const gap = geom.circleRectGap(x, y, r, p.rect);
    if (gap < cl - tol) {
      if (push({
        code: 'CLEARANCE', level: 'error', net, other: p.net || '(NC)', otherPad: p.id,
        at: [x, y], msg: `via (${net}) is ${gap.toFixed(1)} mil from pad ${p.id} (${p.net || 'NC'}) — min ${cl}`,
      })) return out;
    }
  }
  for (const t of ctx.tracks) {
    if (t.net && t.net === net) continue;
    for (const [c, d] of trackSegments(t)) {
      const gap = geom.circleSegGap(x, y, r, c, d, (t.width || 0) / 2);
      if (gap < cl - tol) {
        if (push({
          code: 'CLEARANCE', level: 'error', net, other: t.net, at: [x, y],
          msg: `via (${net}) is ${gap.toFixed(1)} mil from track (${t.net}) — min ${cl}`,
        })) return out;
      }
    }
  }
  for (const v of ctx.vias) {
    if (v === via) continue;
    if (v.net && v.net === net) continue;
    const gap = Math.hypot(v.x - x, v.y - y) - r - (v.diameter || rules.viaDiameter) / 2;
    if (gap < cl - tol) {
      if (push({
        code: 'CLEARANCE', level: 'error', net, other: v.net, at: [x, y],
        msg: `via (${net}) is ${gap.toFixed(1)} mil from via (${v.net}) — min ${cl}`,
      })) return out;
    }
  }
  return out;
}

module.exports = { makeCtx, segmentViolations, viaViolations };
