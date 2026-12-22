'use strict';
/**
 * router.js — two-point router following the skill's method:
 *   relation -> pull-out escape -> 90°/45° candidate -> via if changing layer
 *   -> clearance/angle check -> cheapest candidate (length, 90° penalty, via cost).
 *
 * A route plan is a list of two-point connections.  Multi-pad nets are
 * decomposed by the engineer/agent into pair connections (optionally using
 * coordinate junctions on a trunk).  GND is expected to be a client pour and is
 * not routed here.
 */

const geom = require('./geom');
const clearance = require('./clearance');
const { analyzeRelation, connectorCandidates, chamferCandidates, waypointConnector, escapeEndpoint, laneDetourCandidates, TOL } = require('./templates');
const { parseDir, dirName } = require('./model');

const STYLES = {
  'chamfered': { h: 1, d: 0 },
  'diagonal': { h: 2, d: 1 },
  'vertical-first': { h: 2, d: 1 },
  'shortest': { h: 0, d: 0 },
  'strict-vertical-first': { h: 20, d: 10 },
};

const SQ = Math.SQRT1_2;
const CARDINALS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ALL_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [SQ, SQ], [-SQ, SQ], [SQ, -SQ], [-SQ, -SQ]];
const sameDir = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
const isDiag = d => !!d && Math.abs(d[0]) > 1e-6 && Math.abs(d[1]) > 1e-6;
const r2 = v => Math.round(v * 100) / 100;
const ptKey = p => `${r2(p.x)},${r2(p.y)}`;

class Router {
  constructor(model, opts = {}) {
    this.model = model;
    this.opts = opts || {};
    this.style = STYLES[opts.style] ? opts.style : 'chamfered';
    this.chamfer = Number.isFinite(Number(opts.chamfer)) ? Number(opts.chamfer)
      : (Number.isFinite(Number(model.rules.chamfer)) ? Number(model.rules.chamfer) : 25);
    this.tracks = [];
    this.vias = [];
    this.routes = [];
    this.failures = [];
    this.ctx = clearance.makeCtx(model, this.tracks, this.vias);
  }

  get styleWeights() { return STYLES[this.style] || STYLES['chamfered']; }

  /** Run all routes in a plan. */
  routePlan(plan) {
    if (this.opts.style && STYLES[this.opts.style]) this.style = this.opts.style;
    const routes = (plan && plan.routes) || [];
    for (let i = 0; i < routes.length; i++) {
      const spec = Object.assign({ id: `r${i + 1}` }, routes[i]);
      if (!spec.id) spec.id = `r${i + 1}`;
      const res = this.routePair(spec, plan);
      if (!res) {
        // failure already recorded
      }
    }
    return { tracks: this.tracks, vias: this.vias, routes: this.routes, failures: this.failures };
  }

  /** Resolve an endpoint and its escape variants. */
  _endpointInfo(ref, spec, endKey, net, pol) {
    const ep = this.model.endpoint(ref, { net });
    // coordinate endpoints live on the connector layer (resolved later if layer not forced)
    ep.isPoint = ep.kind === 'point';
    if (ep.isPoint) ep.layer = spec.layer != null ? Number(spec.layer) : pol.preferLayer;
    return ep;
  }

  _escapeVariants(ep, target, pol, escapeSpec) {
    if (ep.kind === 'point') {
      return [{ dir: null, extra: 0, E: { x: ep.x, y: ep.y }, point: true, valid: true }];
    }
    const baseExtra = escapeSpec && escapeSpec.extra != null && Number.isFinite(Number(escapeSpec.extra))
      ? Number(escapeSpec.extra) : pol.escapeExtra;
    const primary = escapeSpec && escapeSpec.dir ? parseDir(escapeSpec.dir) : ep.exit;
    const toT = { x: target.x - ep.x, y: target.y - ep.y };
    const tl = Math.hypot(toT.x, toT.y) || 1;
    const align = d => (d[0] * toT.x + d[1] * toT.y) / tl;
    const dirs = [primary, ...ALL_DIRS.filter(d => !sameDir(d, primary)).sort((a, b) => align(b) - align(a))];
    const extraCands = [baseExtra, baseExtra * 2, baseExtra * 3, baseExtra * 4, Math.round(baseExtra / 2), 0]
      .map(v => Math.max(0, Math.round(v)));
    const extras = [...new Set(extraCands)];
    const ordered = [{ dir: primary, extra: extras[0] }];
    for (const d of dirs.slice(1)) ordered.push({ dir: d, extra: extras[0] });
    for (const e of extras.slice(1)) {
      ordered.push({ dir: primary, extra: e });
      for (const d of dirs.slice(1)) ordered.push({ dir: d, extra: e });
    }
    return ordered.map(({ dir, extra }) => {
      const E = escapeEndpoint(ep, dir, extra);
      const stub = { a: { x: ep.x, y: ep.y }, b: E, layer: ep.layer };
      return { dir, extra, E, stub, valid: true };
    });
  }

  _stubClear(ep, variant, width, net) {
    if (variant.point || ep.kind === 'point') return true;
    const seg = { net, layer: ep.layer, width, a: variant.stub.a, b: variant.stub.b };
    return clearance.segmentViolations(this.ctx, seg, { firstOnly: true }).length === 0;
  }

  _patternAllowed(pattern, forced) {
    if (!forced || forced === 'auto') return true;
    const f = String(forced);
    // family aliases: V45H family = {V45, 45H}; H45V family = {H45, 45V}
    const alias = { V45H: ['V45', '45H'], H45V: ['H45', '45V'], straight: ['straight-V', 'straight-H'] }[f];
    if (alias) return alias.includes(pattern);
    return pattern === f || pattern.toLowerCase() === f.toLowerCase();
  }

  /** Candidate lanes (y for horizontal runs, x for vertical runs) around obstacles. */
  _laneValues(Ea, Eb, width, L, net) {
    const rules = this.model.rules;
    const margin = rules.clearance + width / 2 + 3;
    const inner = {
      x1: rules.edgeClearance + width / 2 + 1, y1: rules.edgeClearance + width / 2 + 1,
      x2: this.model.board.width - rules.edgeClearance - width / 2 - 1,
      y2: this.model.board.height - rules.edgeClearance - width / 2 - 1,
    };
    const obs = [];
    for (const p of this.ctx.pads) {
      const onL = p.layers ? p.layers.includes(Number(L)) : p.layer === L;
      if (onL && p.net !== net) obs.push(p.rect);
    }
    for (const t of this.ctx.tracks) {
      if (t.layer !== L || t.net === net) continue;
      for (let i = 1; i < t.points.length; i++) {
        const [x1, y1] = t.points[i - 1], [x2, y2] = t.points[i];
        obs.push({ x1: Math.min(x1, x2) - t.width / 2, x2: Math.max(x1, x2) + t.width / 2, y1: Math.min(y1, y2) - t.width / 2, y2: Math.max(y1, y2) + t.width / 2 });
      }
    }
    for (const v of this.ctx.vias) {
      if (v.net === net) continue;
      const r = (v.diameter || rules.viaDiameter) / 2;
      obs.push({ x1: v.x - r, x2: v.x + r, y1: v.y - r, y2: v.y + r });
    }
    for (const k of this.model.board.keepouts) {
      if (!k.layers || k.layers.includes(L)) obs.push({ x1: k.x1, x2: k.x2, y1: k.y1, y2: k.y2 });
    }
    const ys = [], xs = [];
    const xEdges = [], yEdges = [];
    for (const o of obs) {
      ys.push(o.y2 + margin, o.y1 - margin);
      xs.push(o.x2 + margin, o.x1 - margin);
      xEdges.push(o.x1, o.x2);
      yEdges.push(o.y1, o.y2);
    }
    // narrow corridors: the midpoint between two obstacle edges often is the
    // only legal lane (e.g. the channel between R4.1 and R4.2 pads)
    const midpoints = (edges) => {
      const es = [...new Set(edges.map(v => Math.round(v * 2) / 2))].sort((a, b) => a - b);
      const out = [];
      for (let i = 1; i < es.length; i++) {
        const gap = es[i] - es[i - 1];
        if (gap >= 2 * (rules.clearance + width / 2) + 0.5 && gap <= 90) out.push((es[i] + es[i - 1]) / 2);
      }
      return out;
    };
    xs.push(...midpoints(xEdges));
    ys.push(...midpoints(yEdges));
    const offs = [30, 60, 100, 160, 240, 360];
    for (const o of offs) {
      ys.push(Ea.y + o, Ea.y - o, Eb.y + o, Eb.y - o);
      xs.push(Ea.x + o, Ea.x - o, Eb.x + o, Eb.x - o);
    }
    ys.push(inner.y1 + 3, inner.y2 - 3);
    xs.push(inner.x1 + 3, inner.x2 - 3);
    const clean = (arr, lo, hi) => {
      const set = new Set();
      for (const v of arr) {
        if (!Number.isFinite(v) || v < lo || v > hi) continue;
        set.add(Math.round(v * 2) / 2);
      }
      return [...set].sort((a, b) => a - b);
    };
    return { horizontal: clean(ys, inner.y1, inner.y2), vertical: clean(xs, inner.x1, inner.x2) };
  }

  /** Build and validate one candidate path for a fixed connector layer. */
  _evalCandidate(epA, epB, vA, vB, conn, L, width, net, pol, spec, routeId) {
    const rules = this.model.rules;
    const viaA = epA.kind === 'pad' && epA.layer !== L;
    const viaB = epB.kind === 'pad' && epB.layer !== L;
    const viaCount = (viaA ? 1 : 0) + (viaB ? 1 : 0);
    const maxVias = spec.maxVias != null ? Number(spec.maxVias) : pol.maxVias;
    if (viaCount > maxVias) return null;

    const connPts = conn.points;
    // connector clearance, segment by segment
    for (let i = 1; i < connPts.length; i++) {
      const seg = { net, layer: L, width, a: connPts[i - 1], b: connPts[i] };
      if (clearance.segmentViolations(this.ctx, seg, { firstOnly: true }).length) return null;
    }
    // vias
    const viaObjs = [];
    if (viaA) {
      const v = { net, x: vA.E.x, y: vA.E.y, diameter: rules.viaDiameter, drill: rules.viaDrill };
      if (clearance.viaViolations(this.ctx, v, { firstOnly: true }).length) return null;
      viaObjs.push(v);
    }
    if (viaB) {
      const v = { net, x: vB.E.x, y: vB.E.y, diameter: rules.viaDiameter, drill: rules.viaDrill };
      if (clearance.viaViolations(this.ctx, v, { firstOnly: true }).length) return null;
      if (viaA && Math.hypot(v.x - viaObjs[0].x, v.y - viaObjs[0].y) < rules.clearance) return null;
      viaObjs.push(v);
    }

    // assemble layer parts (pad stubs + connector)
    const cA = { x: epA.x, y: epA.y }, cB = { x: epB.x, y: epB.y };
    const parts = [];
    if (epA.kind === 'pad' && epA.layer !== L) {
      parts.push({ layer: epA.layer, points: [cA, { x: vA.E.x, y: vA.E.y }] });
      parts.push({ layer: L, points: connPts.map(p => ({ x: p.x, y: p.y })) });
    } else {
      parts.push({ layer: L, points: [cA, ...connPts.map(p => ({ x: p.x, y: p.y }))] });
    }
    if (epB.kind === 'pad' && epB.layer !== L) {
      parts.push({ layer: epB.layer, points: [{ x: vB.E.x, y: vB.E.y }, cB] });
    } else {
      parts[parts.length - 1].points.push(cB);
    }
    for (const part of parts) part.points = geom.simplify(part.points, 1e-6);

    // bends, angle legality, length
    let b90 = 0, b45 = 0, b135 = 0, otherBends = [];
    let length = 0;
    for (const part of parts) {
      if (part.points.length < 2) return null;
      length += geom.polylineLength(part.points);
      const bs = geom.bends(part.points);
      for (const b of bs) {
        if (b.kind === '90') b90++;
        else if (b.kind === '45') b45++;
        else if (b.kind === '135') b135++;
        else if (b.kind === 'other') {
          if (b.deg < rules.minAngle - 2 || b.deg > 150) return null;
          otherBends.push(b);
          b90++; // treat any allowed non-45/non-90 turn as expensive
        }
      }
    }
    // style penalty (vertical-first preference): only for non-straight connectors
    const sw = this.styleWeights;
    let stylePenalty = 0;
    if (!conn.pattern.startsWith('straight')) {
      if (conn.firstDir === 'H') stylePenalty = sw.h;
      else if (conn.firstDir === 'D') stylePenalty = sw.d;
    }
    const layerPenalty = spec.layer != null ? 0
      : (L !== pol.preferLayer ? (pol.cls === 'high_speed' ? 25 : 4) : 0);
    const cost = length
      + b90 * pol.bend90 + b45 * pol.bend45 + b135 * pol.bend90
      + viaCount * pol.viaCost + layerPenalty + stylePenalty;

    return {
      pattern: conn.pattern,
      layer: L, width,
      length: r2(length),
      bends: { 90: b90, 45: b45, 135: b135, other: otherBends.length },
      viaCount,
      vias: viaObjs,
      parts,
      points: parts.flatMap(p => p.points),
      escape: {
        from: { dir: dirName(vA.dir), extra: vA.extra },
        to: { dir: dirName(vB.dir), extra: vB.extra },
      },
      cost: r2(cost),
      stylePenalty, layerPenalty,
      connMeta: conn.meta,
      firstDir: conn.firstDir,
      connLength: conn.length,
    };
  }

  /** Route one two-point connection. */
  routePair(spec, plan) {
    const model = this.model;
    const net = spec.net;
    const id = spec.id;
    try {
      const pol = model.policy(net);
      const width = spec.width != null ? Number(spec.width) : pol.width;
      if (!(width > 0)) throw new Error(`invalid width for route ${id}`);
      const epA = this._endpointInfo(spec.from, spec, 'from', net, pol);
      const epB = this._endpointInfo(spec.to, spec, 'to', net, pol);
      // pad net validation
      for (const [label, ep, ref] of [['from', epA, spec.from], ['to', epB, spec.to]]) {
        if (ep.kind === 'pad' && ep.net && ep.net !== net) {
          throw new Error(`route ${id} ${label} pad ${ep.id} is on net "${ep.net}", not "${net}"`);
        }
        if (ep.kind === 'pad' && ep.layer !== 1 && ep.layer !== 2 && !model.allLayers.includes(ep.layer)) {
          throw new Error(`route ${id} ${label} pad ${ref} has unsupported layer ${ep.layer}`);
        }
      }
      if (spec.layer != null && !model.allLayers.includes(Number(spec.layer))) {
        throw new Error(`route ${id} forces unsupported layer ${spec.layer}`);
      }
      const forcedLayer = spec.layer != null ? Number(spec.layer) : null;

      // layer candidates
      let layers = forcedLayer != null ? [forcedLayer] : pol.connectorLayers.slice();
      const maxVias = spec.maxVias != null ? Number(spec.maxVias) : pol.maxVias;
      const fixedWaypoints = Array.isArray(spec.waypoints) && spec.waypoints.length
        ? spec.waypoints.map(p => [Number(p[0]), Number(p[1])]) : null;
      const chamfer = spec.chamfer != null ? Number(spec.chamfer) : this.chamfer;
      if (maxVias === 0 && forcedLayer == null) {
        const padLayers = [epA.kind === 'pad' ? epA.layer : null, epB.kind === 'pad' ? epB.layer : null].filter(x => x != null);
        const uniq = [...new Set(padLayers)];
        if (uniq.length === 1) layers = [uniq[0]];
        else if (uniq.length === 0) layers = [layers[0]];
        else layers = [];
      }
      if (!layers.length) {
        throw new Error(`route ${id} (${net}): maxVias ${maxVias} cannot bridge pad layers ${epA.layer}/${epB.layer}`);
      }

      // escape variants (primary first; fallbacks only if needed)
      const evA = this._escapeVariants(epA, epB, pol, spec.escape && spec.escape.from);
      const evB = this._escapeVariants(epB, epA, pol, spec.escape && spec.escape.to);
      for (const v of evA) v.valid = this._stubClear(epA, v, width, net);
      for (const v of evB) v.valid = this._stubClear(epB, v, width, net);

      // Preferred short / 45° pull-out candidates pointing toward the other pad
      // (QFP-style fan-out).  They are evaluated alongside the default pull-out
      // and win only on total cost.  Explicit plan escape directions are kept.
      const toward = (ep, v, other) => {
        const dx = other.x - ep.x, dy = other.y - ep.y;
        const l = Math.hypot(dx, dy) || 1;
        return (v.dir[0] * dx + v.dir[1] * dy) / l;
      };
      const escSpecOf = key => (spec.escape && spec.escape[key]) || null;
      const buildSet = (ep, evs, other, explicit) => {
        if (!evs[0].valid) return [];
        if (explicit && explicit.dir) return [evs[0]];
        const base = evs[0].extra;
        const extras = [...new Set([base, Math.round(base / 2), 0])];
        const out = [];
        const seen = new Set();
        const add = v => {
          if (!v || !v.valid) return;
          const k = `${v.dir ? v.dir.map(z => z.toFixed(3)).join(',') : 'p'}@${v.extra}`;
          if (seen.has(k)) return;
          seen.add(k);
          out.push(v);
        };
        for (const e of extras) add(evs.find(v => sameDir(v.dir, evs[0].dir) && v.extra === e));
        for (const v of evs) {
          if (!v.valid || !isDiag(v.dir) || !extras.includes(v.extra)) continue;
          if (toward(ep, v, other) > 0.25) add(v);
        }
        return out;
      };
      const setA = buildSet(epA, evA, epB, escSpecOf('from'));
      const setB = buildSet(epB, evB, epA, escSpecOf('to'));

      const evalCombo = (vA, vB, L, allowedPatterns) => {
        if (!vA.valid || !vB.valid) return null;
        const conns = fixedWaypoints
          ? [waypointConnector(vA.E, vB.E, fixedWaypoints, chamfer)]
          : (this.style === 'chamfered'
            ? chamferCandidates(vA.E, vB.E, { chamfer })
            : connectorCandidates(vA.E, vB.E));
        let best = null;
        for (const c of conns) {
          if (spec.pattern && spec.pattern !== 'auto') {
            if (!this._patternAllowed(c.pattern, spec.pattern)) continue;
          }
          const cand = this._evalCandidate(epA, epB, vA, vB, c, L, width, net, pol, spec, id);
          if (!cand) continue;
          if (!best || cand.cost < best.cost - 1e-9
              || (Math.abs(cand.cost - best.cost) < 1e-9 && (cand.viaCount < best.viaCount
                || (cand.viaCount === best.viaCount && cand.bends['90'] < best.bends['90'])))) {
            best = cand;
          }
        }
        return best;
      };

      let best = null;
      for (const L of layers) {
        let layerBest = null;
        // pass 1: default pull-out direction only
        const c1 = (evA[0].valid && evB[0].valid) ? evalCombo(evA[0], evB[0], L) : null;
        if (c1) layerBest = c1;
        // pass 1b: short pull-outs / 45° fan-out pull-outs; keep only if cheaper
        if (!fixedWaypoints && (setA.length > 1 || setB.length > 1)) {
          let dBest = null;
          for (const vA of setA) {
            for (const vB of setB) {
              if (vA === evA[0] && vB === evB[0]) continue;
              if (!vA.valid || !vB.valid) continue;
              const c = evalCombo(vA, vB, L);
              if (c && (!dBest || c.cost < dBest.cost - 1e-9)) dBest = c;
            }
          }
          if (dBest && (!layerBest || dBest.cost < layerBest.cost - 1e-9)) layerBest = dBest;
        }
        // pass 2: alternate escapes / shorter pull-outs
        if (!layerBest && !fixedWaypoints) {
          for (let i = 0; i < evA.length; i++) {
            for (let j = 0; j < evB.length; j++) {
              if (i === 0 && j === 0) continue;
              const c = evalCombo(evA[i], evB[j], L);
              if (c && (!layerBest || c.cost < layerBest.cost - 1e-9)) layerBest = c;
            }
          }
        }
        // pass 3: lane detours (go to a parallel lane and back; 45° chamfers).
        // Only reachable when all direct 90°/45° candidates are blocked.
        if (!layerBest) {
          const combos = [];
          for (let i = 0; i < evA.length; i++) {
            for (let j = 0; j < evB.length; j++) {
              if (!evA[i].valid || !evB[j].valid) continue;
              combos.push([evA[i], evB[j]]);
            }
          }
          for (const [vA, vB] of combos.slice(0, 16)) {
            const lanes = this._laneValues(vA.E, vB.E, width, L, net);
            const dets = laneDetourCandidates(vA.E, vB.E, lanes);
            let dBest = null;
            for (const c of dets) {
              if (spec.pattern && spec.pattern !== 'auto' && !this._patternAllowed(c.pattern, spec.pattern)) continue;
              const cand = this._evalCandidate(epA, epB, vA, vB, c, L, width, net, pol, spec, id);
              if (!cand) continue;
              if (!dBest || cand.cost < dBest.cost - 1e-9) dBest = cand;
            }
            if (dBest) { layerBest = dBest; break; }
          }
        }
        // first feasible layer wins unless a later layer is genuinely cheaper
        // (e.g. a short via route beats a long detour)
        if (layerBest && (!best || layerBest.cost < best.cost - 1e-9)) best = layerBest;
      }
      if (!best) {
        const reason = spec.pattern && spec.pattern !== 'auto'
          ? `no clear ${spec.pattern} candidate (net ${net})`
          : `no clear 90°/45° candidate on layer(s) ${layers.join(',')}`;
        this.failures.push({ id, net, from: spec.from, to: spec.to, reason });
        return null;
      }

      // commit
      const routeTracks = [];
      for (const part of best.parts) {
        const track = {
          net, layer: part.layer, width,
          points: part.points.map(p => [r2(p.x), r2(p.y)]),
          route: id,
        };
        this.tracks.push(track);
        routeTracks.push(track);
      }
      const routeVias = [];
      for (const v of best.vias) {
        // reuse an identical same-net via (e.g. two routes sharing the J1 D- via)
        const reuse = this.vias.find(x => x.net === net && Math.hypot(x.at[0] - v.x, x.at[1] - v.y) <= 0.5);
        if (reuse) { routeVias.push(reuse); continue; }
        const via = {
          net, at: [r2(v.x), r2(v.y)], diameter: v.diameter, drill: v.drill, route: id,
        };
        this.vias.push(via);
        routeVias.push(via);
      }
      const newVias = routeVias.filter(v => v.route === id);
      // keep the shared clearance context in sync with committed through-hole vias
      this.ctx.vias = this.vias.map(v => ({ ...v, x: v.at[0], y: v.at[1] }));
      const rel = analyzeRelation(epA, epB, best.escape.from.dir ? parseDir(best.escape.from.dir) : null,
        best.escape.to.dir ? parseDir(best.escape.to.dir) : null);
      const meta = {
        id, net, class: pol.cls,
        from: epA.id, to: epB.id,
        fromPoint: [r2(epA.x), r2(epA.y)], toPoint: [r2(epB.x), r2(epB.y)],
        relation: rel,
        pattern: best.pattern,
        layer: best.layer,
        width,
        length: best.length,
        bends: best.bends,
        viaCount: newVias.length,
        vias: routeVias.map(v => v.at),
        escape: best.escape,
        layerPaths: best.parts.map(p => ({ layer: p.layer, points: p.points.map(p2 => [r2(p2.x), r2(p2.y)]) })),
        points: best.points.map(p => [r2(p.x), r2(p.y)]),
        cost: best.cost,
        style: this.style,
        exception: spec.exception || null,
        policy: {
          class: pol.cls, layerPolicy: pol.layerPolicy, preferLayer: pol.preferLayer,
          maxVias, allowedLayers: layers,
        },
      };
      this.routes.push(meta);
      return meta;
    } catch (e) {
      this.failures.push({ id, net, from: spec.from, to: spec.to, reason: String(e && e.message || e) });
      return null;
    }
  }
}

module.exports = { Router, STYLES, CARDINALS };
