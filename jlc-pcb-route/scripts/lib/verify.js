'use strict';
/**
 * verify.js — independent check of routed copper:
 *   - clearance / edge / keepout / width / angle / via ring (DRC-like)
 *   - same-net connectivity (all pads of a net must be joined)
 *   - layer & via policy for high-speed / power nets
 *   - routing completeness (against plan.incompleteNets / GND pour)
 *
 * The local DRC here is a fast sanity gate; EasyEDA client DRC remains the
 * sign-off (see references/integration.md).
 */

const geom = require('./geom');
const clearance = require('./clearance');

const TOUCH = 0.75; // mil: same-net copper considered connected if it touches within this
const r2 = v => Math.round(v * 100) / 100;

class UnionFind {
  constructor(n) { this.p = Array.from({ length: n }, (_, i) => i); }
  find(a) { while (this.p[a] !== a) { this.p[a] = this.p[this.p[a]]; a = this.p[a]; } return a; }
  union(a, b) { a = this.find(a); b = this.find(b); if (a !== b) this.p[b] = a; }
}

function trackSegs(t) {
  const out = [];
  for (let i = 1; i < t.points.length; i++) {
    out.push([{ x: t.points[i - 1][0], y: t.points[i - 1][1] }, { x: t.points[i][0], y: t.points[i][1] }]);
  }
  return out;
}

function netConnectivity(model, tracks, vias, net) {
  const pads = model.pads.filter(p => p.net === net);
  const nts = tracks.filter(t => t.net === net);
  const nvs = vias.filter(v => v.net === net);
  const padLayers = p => {
    const L = Number(p.layer);
    return model.allLayers.includes(L) ? [L] : model.allLayers.slice();
  };
  const items = [];
  for (const p of pads) items.push({ kind: 'pad', obj: p, rect: geom.padRect(p), layer: p.layer, layers: padLayers(p) });
  for (const t of nts) items.push({ kind: 'track', obj: t, layer: t.layer, width: t.width, segs: trackSegs(t) });
  for (const v of nvs) items.push({ kind: 'via', obj: v, x: v.at[0], y: v.at[1], r: (v.diameter || model.rules.viaDiameter) / 2 });
  const uf = new UnionFind(items.length);
  const padIdx = [], trackIdx = [], viaIdx = [];
  items.forEach((it, i) => { if (it.kind === 'pad') padIdx.push(i); else if (it.kind === 'track') trackIdx.push(i); else viaIdx.push(i); });

  const trackTrack = (a, b) => {
    if (a.layer !== b.layer) return false;
    for (const [p1, p2] of a.segs) for (const [q1, q2] of b.segs) {
      if (geom.distSegSeg(p1, p2, q1, q2) - a.width / 2 - b.width / 2 <= TOUCH) return true;
    }
    return false;
  };
  const trackPad = (t, p) => {
    if (p.layers ? !p.layers.includes(Number(t.layer)) : t.layer !== p.layer) return false;
    for (const [a, b] of t.segs) if (geom.segRectGap(a, b, t.width / 2, p.rect) <= TOUCH) return true;
    return false;
  };
  const trackVia = (t, v) => {
    for (const [a, b] of t.segs) if (geom.circleSegGap(v.x, v.y, v.r, a, b, t.width / 2) <= TOUCH) return true;
    return false;
  };
  const viaPad = (v, p) => geom.circleRectGap(v.x, v.y, v.r, p.rect) <= TOUCH;
  const viaVia = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r <= TOUCH;
  const padPad = (a, b) => a.layers.some(l => b.layers.includes(l)) && geom.distSegRect({ x: a.x, y: a.y }, { x: a.x, y: a.y }, b.rect) <= TOUCH;

  for (let i = 0; i < trackIdx.length; i++) {
    for (let j = i + 1; j < trackIdx.length; j++) {
      if (trackTrack(items[trackIdx[i]], items[trackIdx[j]])) uf.union(trackIdx[i], trackIdx[j]);
    }
  }
  for (const ti of trackIdx) {
    const t = items[ti];
    for (const pi of padIdx) if (trackPad(t, items[pi])) uf.union(ti, pi);
    for (const vi of viaIdx) if (trackVia(t, items[vi])) uf.union(ti, vi);
  }
  for (const vi of viaIdx) {
    const v = items[vi];
    for (const pi of padIdx) if (viaPad(v, items[pi])) uf.union(vi, pi);
    for (let j = vi + 1; j < viaIdx.length; j++) if (viaVia(v, items[viaIdx[j]])) uf.union(vi, viaIdx[j]);
  }
  for (let i = 0; i < padIdx.length; i++) {
    for (let j = i + 1; j < padIdx.length; j++) {
      const a = items[padIdx[i]], b = items[padIdx[j]];
      if (a.layers.some(l => b.layers.includes(l)) && geom.distSegRect({ x: a.x, y: a.y }, { x: b.x, y: b.y }, b.rect) <= TOUCH) uf.union(padIdx[i], padIdx[j]);
    }
  }
  const groups = new Map();
  for (const pi of padIdx) {
    const root = uf.find(pi);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(items[pi].obj.id);
  }
  return { pads: pads.length, groups: [...groups.values()], tracks: nts.length, vias: nvs.length };
}

function verify(model, routed, opts = {}) {
  const rules = model.rules;
  const only = opts.onlyNets ? new Set(opts.onlyNets) : null;
  const tracks = (routed && routed.tracks) || [];
  const vias = (routed && routed.vias) || [];
  const routeMeta = (routed && routed.routes) || [];
  const failures = (routed && routed.failures) || [];
  const plan = opts.plan || {};
  const incompleteNets = new Set([
    ...(plan.incompleteNets || []),
    ...Object.entries(model.netsRaw).filter(([, v]) => v && (v.incomplete === true || v.external === true)).map(([k]) => k),
  ]);
  const ctx = clearance.makeCtx(model, tracks, vias);
  const errors = [];
  const warnings = [];
  const exceptions = [];
  const seenErr = new Set();
  const addError = (e) => {
    const key = `${e.code}|${e.net || ''}|${e.other || ''}|${(e.at || []).map(v => Math.round(v)).join(',')}|${e.msg || ''}`;
    if (seenErr.has(key)) return;
    seenErr.add(key);
    errors.push(e);
  };
  const addWarn = (w) => warnings.push(w);

  // ---------- structural + per-track DRC
  const netCache = new Map();
  const policyOf = (net) => {
    if (!netCache.has(net)) {
      try { netCache.set(net, model.policy(net)); } catch (e) { netCache.set(net, { err: String(e.message || e) }); }
    }
    return netCache.get(net);
  };

  for (const t of tracks) {
    const pol = policyOf(t.net);
    if (pol.err) { addError({ code: 'NET', net: t.net, msg: `track uses unknown net/class: ${pol.err}` }); continue; }
    const minWidth = Math.max(rules.trackWidth, Number(pol.minWidth) || 0);
    if (!(Number(t.width) > 0)) { addError({ code: 'WIDTH', net: t.net, msg: `track (${t.net}) has invalid width ${t.width}` }); continue; }
    if (t.width < minWidth - 1e-6) addError({ code: 'WIDTH', net: t.net, at: t.points && t.points[0], msg: `track (${t.net}) width ${t.width} mil < min ${minWidth} mil` });
    if (!model.allLayers.includes(Number(t.layer))) { addError({ code: 'LAYER', net: t.net, msg: `track (${t.net}) uses unsupported layer ${t.layer}` }); continue; }
    if (!Array.isArray(t.points) || t.points.length < 2) { addError({ code: 'FORMAT', net: t.net, msg: `track (${t.net}) has <2 points` }); continue; }
    // bends
    const pts = t.points.map(p => ({ x: p[0], y: p[1] }));
    for (const b of geom.bends(pts)) {
      if (b.kind === 'other' && (b.deg < rules.minAngle - 2 || b.deg > 150)) {
        addError({ code: 'D012', net: t.net, at: [r2(b.at.x), r2(b.at.y)], msg: `track (${t.net}) bends ${b.deg.toFixed(0)}° (min ${rules.minAngle}°, max 150°)` });
      }
    }
    // segments: clearance, edge, keepout
    for (let i = 1; i < pts.length; i++) {
      const seg = { net: t.net, layer: t.layer, width: t.width, a: pts[i - 1], b: pts[i] };
      for (const v of clearance.segmentViolations(ctx, seg)) addError(v);
    }
  }

  for (const v of vias) {
    if (!v.net || !model.netsRaw[v.net]) {
      // allow unknown net? error
      addError({ code: 'NET', net: v.net, msg: `via uses unknown net "${v.net}"` });
    }
    const dia = Number(v.diameter), drill = Number(v.drill);
    if (!(dia > 0) || !(drill > 0)) { addError({ code: 'VIA', net: v.net, msg: `via (${v.net}) has invalid diameter/drill` }); continue; }
    if (drill < rules.minDrill - 1e-6) addError({ code: 'D009', net: v.net, at: v.at, msg: `via (${v.net}) drill ${drill} mil < min ${rules.minDrill} mil` });
    const ring = (dia - drill) / 2;
    if (ring < rules.minRing - 1e-6) addError({ code: 'D010', net: v.net, at: v.at, msg: `via (${v.net}) annular ring ${ring.toFixed(1)} mil < min ${rules.minRing} mil` });
    const vv = { net: v.net, x: v.at[0], y: v.at[1], diameter: dia, drill };
    for (const e of clearance.viaViolations(ctx, vv)) addError(e);
  }

  // ---------- route failures
  for (const f of failures) {
    addError({ code: 'ROUTE_FAIL', net: f.net, msg: `route ${f.id || ''} (${f.net}) failed: ${f.reason}` });
  }

  // ---------- connectivity
  const connectivity = {};
  const allNets = new Set([
    ...Object.keys(model.netsRaw),
    ...model.pads.map(p => p.net).filter(Boolean),
    ...tracks.map(t => t.net), ...vias.map(v => v.net),
  ]);
  const routedNets = new Set([...tracks.map(t => t.net), ...vias.map(v => v.net)]);
  for (const net of [...allNets].sort()) {
    if (!net) continue;
    if (only && !only.has(net)) continue;
    // nets that only exist as obstacles (e.g. OBS pads in tests) are not routed nets
    if (!model.netsRaw[net] && !routedNets.has(net)) continue;
    const pads = model.pads.filter(p => p.net === net).length;
    if (pads === 0 && !routedNets.has(net)) continue;
    if (net === 'GND') {
      connectivity[net] = { status: 'external-pour', pads };
      continue;
    }
    if (!routedNets.has(net)) {
      const exempt = incompleteNets.has(net);
      const w = { code: 'UNROUTED', net, msg: `net "${net}" (${pads} pads) has no tracks${exempt ? ' (declared incomplete)' : ''}` };
      if (exempt) connectivity[net] = { status: 'incomplete', pads, reason: 'plan.incompleteNets' };
      else { connectivity[net] = { status: 'unrouted', pads }; addWarn(w); }
      continue;
    }
    const conn = netConnectivity(model, tracks, vias, net);
    const exempt = incompleteNets.has(net);
    const ok = conn.groups.length <= 1;
    connectivity[net] = {
      status: ok ? 'connected' : (exempt ? 'incomplete' : 'disconnected'),
      pads: conn.pads, groups: conn.groups.length, groupDetail: conn.groups,
      tracks: conn.tracks, vias: conn.vias, exempt,
    };
    if (!ok) {
      if (exempt) addWarn({ code: 'INCOMPLETE', net, msg: `net "${net}" is partially routed (${conn.pads} pads in ${conn.groups.length} groups) — declared incomplete in plan` });
      else addError({ code: 'D004', net, msg: `net "${net}" is not fully routed (${conn.pads} pads in ${conn.groups.length} disconnected groups)` });
    }
  }

  // ---------- policy: layer & vias (high-speed / power on outer layers, via budget)
  const policy = { highSpeedOuter: true, powerOuter: true, exceptions: [], byClass: {}, layers: {} };
  const routeById = new Map(routeMeta.map(r => [r.id, r]));
  const viaCountByNet = {}, viaCountByRoute = {};
  for (const v of vias) { viaCountByNet[v.net] = (viaCountByNet[v.net] || 0) + 1; if (v.route) viaCountByRoute[v.route] = (viaCountByRoute[v.route] || 0) + 1; }
  for (const net of Object.keys(model.netsRaw)) {
    if (only && !only.has(net)) continue;
    const pol = policyOf(net);
    if (pol.err) continue;
    const netTracks = tracks.filter(t => t.net === net);
    for (const t of netTracks) {
      if (['outer', 'top', 'bottom'].includes(pol.layerPolicy)) {
        let allowed = model.outer;
        if (pol.layerPolicy === 'top') allowed = [1];
        else if (pol.layerPolicy === 'bottom') allowed = [model.allLayers[model.allLayers.length - 1]];
        const r = routeById.get(t.route);
        if (!allowed.includes(Number(t.layer))) {
          if (r && r.exception) { exceptions.push({ route: t.route, net, kind: 'layer', msg: r.exception }); continue; }
          const code = pol.cls === 'high_speed' ? 'HS_LAYER' : 'POWER_LAYER';
          addError({ code, net, at: t.points && t.points[0], msg: `${pol.cls} net "${net}" routed on layer ${t.layer}, outside policy (${pol.layerPolicy})` });
        }
      }
    }
    // via budget: non-exception vias must respect maxVias.
    // GND stitching vias (external pour) and declared-incomplete nets are not
    // part of a route's via budget.
    if (!(net === 'GND' || incompleteNets.has(net))) {
      const totalVias = viaCountByNet[net] || 0;
      let excVias = 0;
      for (const r of routeMeta.filter(x => x.net === net)) {
        if (r.exception && r.viaCount) excVias += r.viaCount;
      }
      const nonExc = totalVias - excVias;
      if (nonExc > pol.maxVias) {
        addError({ code: pol.cls === 'high_speed' ? 'HS_VIAS' : 'VIA_BUDGET', net, msg: `${pol.cls} net "${net}" uses ${nonExc} via(s) beyond budget maxVias=${pol.maxVias}${excVias ? ` (+${excVias} exception via(s))` : ''}` });
      }
      for (const r of routeMeta.filter(x => x.net === net)) {
        if (r.viaCount > pol.maxVias) {
          if (r.exception) exceptions.push({ route: r.id, net, kind: 'via', msg: r.exception });
          else addError({ code: 'VIA_BUDGET', net, msg: `route ${r.id} (${net}) uses ${r.viaCount} via(s) > maxVias ${pol.maxVias}` });
        }
      }
    }
    policy.byClass[pol.cls] = (policy.byClass[pol.cls] || 0) + 1;
  }
  // dedupe exceptions
  const excSeen = new Set();
  policy.exceptions = exceptions.filter(e => { const k = `${e.route}|${e.kind}|${e.msg}`; if (excSeen.has(k)) return false; excSeen.add(k); return true; });
  for (const e of policy.exceptions) addWarn({ code: 'POLICY_EXCEPTION', net: e.net, msg: `accepted exception on route ${e.route}: ${e.msg}` });

  // ---------- completeness
  const requiredNets = [];
  for (const [net, spec] of Object.entries(model.netsRaw)) {
    if (only && !only.has(net)) continue;
    if (net === 'GND' || incompleteNets.has(net)) continue;
    const pads = model.pads.filter(p => p.net === net).length;
    if (pads === 0) continue;
    requiredNets.push(net);
    if (!routedNets.has(net)) {
      const w = { code: 'UNROUTED', net, msg: `required net "${net}" (${pads} pads) has no tracks` };
      if (opts.strict) addError(w); else addWarn(w);
    }
  }

  const ok = errors.length === 0 && failures.length === 0;
  return { ok, errors, warnings, exceptions: policy.exceptions, connectivity, policy, requiredNets, incompleteNets: [...incompleteNets] };
}

/** Build a compact summary for report.json. */
function summarize(routed, verification) {
  const tracks = routed.tracks || [];
  const vias = routed.vias || [];
  const routes = routed.routes || [];
  let length = 0, b90 = 0, b45 = 0, b135 = 0;
  const byClass = {}, byPattern = {}, byRelation = {}, byLayer = {};
  for (const t of tracks) {
    let l = 0;
    for (let i = 1; i < t.points.length; i++) l += Math.hypot(t.points[i][0] - t.points[i - 1][0], t.points[i][1] - t.points[i - 1][1]);
    length += l;
    byLayer[t.layer] = (byLayer[t.layer] || 0) + l;
  }
  for (const r of routes) {
    const c = r.class || 'signal';
    byClass[c] = byClass[c] || { routes: 0, length: 0, vias: 0, b90: 0, b45: 0 };
    byClass[c].routes++;
    byClass[c].length += r.length || 0;
    byClass[c].vias += r.viaCount || 0;
    byClass[c].b90 += (r.bends && r.bends[90]) || 0;
    byClass[c].b45 += (r.bends && r.bends[45]) || 0;
    byPattern[r.pattern] = (byPattern[r.pattern] || 0) + 1;
    const rel = r.relation && r.relation.relation || 'unknown';
    byRelation[rel] = (byRelation[rel] || 0) + 1;
    b90 += (r.bends && r.bends[90]) || 0;
    b45 += (r.bends && r.bends[45]) || 0;
    b135 += (r.bends && r.bends[135]) || 0;
  }
  return {
    routes: routes.length,
    failed: (routed.failures || []).length,
    tracks: tracks.length,
    vias: vias.length,
    length: r2(length),
    bends: { 90: b90, 45: b45, 135: b135 },
    byClass, byPattern, byRelation, byLayer,
    verification: {
      ok: !!(verification && verification.ok),
      errors: verification ? verification.errors.length : 0,
      warnings: verification ? verification.warnings.length : 0,
      exceptions: verification ? verification.exceptions.length : 0,
    },
  };
}

/** Assemble report.json from router output + verification. */
function buildReport({ model, plan, routed, verification, title, style, inputPath, planPath }) {
  const summary = summarize(routed, verification);
  return {
    tool: 'jlc-pcb-route',
    format: 'jlc-pcb-route/report/1',
    generatedAt: new Date().toISOString(),
    title: title || model.name || 'board',
    input: { name: model.name, file: inputPath || null, width: model.board.width, height: model.board.height, layers: model.board.layers },
    plan: plan ? { name: plan.name || null, file: planPath || null, style: style || plan.style || null, incompleteNets: plan.incompleteNets || [] } : null,
    ok: summary.verification.ok && summary.failed === 0,
    summary,
    verification: verification || null,
    routes: routed.routes || [],
    failures: routed.failures || [],
  };
}

module.exports = { verify, summarize, netConnectivity, buildReport };
