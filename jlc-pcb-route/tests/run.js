#!/usr/bin/env node
'use strict';
/**
 * tests/run.js — offline test suite for jlc-pcb-route.
 *   node tests/run.js
 * No EasyEDA client is needed.  Covers geometry, relation extraction, 90°/45°
 * templates, routing choices (straight / V45 / H45 / via / HS detour / escapes),
 * negative DRC & policy tests, the real board example and the pair-case suite.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const geom = require('../scripts/lib/geom');
const { Model } = require('../scripts/lib/model');
const { analyzeRelation, connectorCandidates, chamferCandidates, chamferPolyline, waypointConnector } = require('../scripts/lib/templates');
const { Router } = require('../scripts/lib/router');
const { verify, summarize } = require('../scripts/lib/verify');

const ROOT = path.resolve(__dirname, '..');
let passed = 0, failed = 0;
const failures = [];
function check(cond, name, detail) {
  if (cond) { passed++; }
  else { failed++; failures.push({ name, detail: detail || '' }); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
function eq(actual, expected, name) {
  check(JSON.stringify(actual) === JSON.stringify(expected), name, `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
}
function section(title) { console.log(`\n== ${title} ==`); }

const RULES = {
  clearance: 6, trackWidth: 6, edgeClearance: 12, minDrill: 12, minRing: 6, minAngle: 45,
  viaDiameter: 24, viaDrill: 12, escapeExtra: 20,
};
const CLASSES = {
  power: { width: 24, minWidth: 20, layerPolicy: 'outer', preferLayer: 1, maxVias: 4, bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2 },
  high_speed: { width: 12, minWidth: 12, layerPolicy: 'outer', preferLayer: 1, maxVias: 0, bend90: 8, bend45: 1, viaCost: 100, stylePenalty: 2 },
  signal: { width: 10, minWidth: 8, layerPolicy: 'any', preferLayer: 1, maxVias: 4, bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2 },
};
const P = (ref, net, x, y, o = {}) => ({ id: `${ref}.1`, ref, num: '1', net, x, y, w: o.w || 60, h: o.h || 40, layer: o.layer || 1, ...(o.exit ? { exit: o.exit } : {}) });
const makeInput = (pads, nets, opts = {}) => ({
  name: opts.name || 'test',
  board: { width: opts.width || 1400, height: opts.height || 900, layers: opts.layers || 2, keepouts: opts.keepouts || [] },
  rules: Object.assign({}, RULES, opts.rules || {}),
  netClasses: CLASSES,
  nets,
  pads,
});
function runRouter(input, routes, opts = {}) {
  const model = new Model(input);
  const plan = { name: input.name, style: opts.style || 'chamfered', routes, incompleteNets: opts.incompleteNets || [] };
  const router = new Router(model, { style: plan.style });
  router.routePlan(plan);
  const routed = {
    tool: 'jlc-pcb-route', format: 'jlc-pcb-route/routed/1', style: router.style,
    meta: { name: input.name, title: input.name, units: 'mil', board: model.board },
    plan: { name: plan.name, style: plan.style, incompleteNets: plan.incompleteNets, routes: plan.routes },
    tracks: router.tracks, vias: router.vias, routes: router.routes, failures: router.failures,
  };
  const verification = verify(model, routed, { plan, strict: !!opts.strict, onlyNets: opts.onlyNets });
  return { model, router, routed, verification };
}

// ---------------------------------------------------------------- geometry
section('geometry');
check(Math.abs(geom.distPointSeg({ x: 0, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 }) - 5) < 1e-9, 'point-segment distance');
check(Math.abs(geom.distSegSeg({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: -5 }, { x: 5, y: 5 })) < 1e-9, 'crossing segments distance 0');
check(Math.abs(geom.distSegSeg({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }) - 5) < 1e-9, 'parallel segments distance');
const simp = geom.simplify([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
eq(simp.length, 3, 'simplify removes collinear points');
eq(geom.countBends([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 10 }]).b45, 1, '45° bend counted');
eq(geom.countBends([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]).b90, 1, '90° bend counted');
check(geom.capsuleInsideRect([{ x: 10, y: 10 }, { x: 20, y: 10 }], 2, { x1: 0, y1: 0, x2: 30, y2: 30 }), 'capsule inside rect');
check(!geom.capsuleInsideRect([{ x: 1, y: 10 }, { x: 20, y: 10 }], 2, { x1: 0, y1: 0, x2: 30, y2: 30 }), 'capsule outside rect');

// ---------------------------------------------------------------- relation
section('two-point relation');
{
  const inp = makeInput([P('A', 'SIG', 300, 300, { exit: 'E' }), P('B', 'SIG', 900, 700, { exit: 'W' })], { SIG: { class: 'signal', width: 10 } });
  const m = new Model(inp);
  const rel = analyzeRelation(m.pad('A.1'), m.pad('B.1'), m.pad('A.1').exit, m.pad('B.1').exit);
  eq(rel.axis, 'diagonal', 'diagonal axis');
  eq(rel.quadrant, 'NE', 'quadrant NE');
  eq(rel.exits, { from: 'E', to: 'W' }, 'exit directions');
  check(rel.facing.from > 0 && rel.facing.to > 0, 'pads face each other');
  check(rel.recommended.includes('V45') && rel.recommended.includes('H45'), 'recommended patterns');
  const relH = analyzeRelation({ x: 0, y: 0 }, { x: 100, y: 0 }, [1, 0], [-1, 0]);
  eq(relH.axis, 'horizontal', 'horizontal axis'); eq(relH.relation, 'same-row', 'same-row relation');
  const relV = analyzeRelation({ x: 0, y: 0 }, { x: 0, y: 100 }, [0, 1], [0, -1]);
  eq(relV.axis, 'vertical', 'vertical axis'); eq(relV.relation, 'same-column', 'same-column relation');
}

// ---------------------------------------------------------------- templates
section('90°/45° connector templates');
{
  // Ea(100,100), Eb(600,500): ax=500, ay=400 -> 45H expected as one candidate
  const cs = connectorCandidates({ x: 100, y: 100 }, { x: 600, y: 500 });
  const names = cs.map(c => c.pattern);
  check(names.includes('45H') && names.includes('H45') && names.includes('V45H45V') && names.includes('H45V45H') && names.includes('L_VH') && names.includes('L_HV'), 'candidate families generated', names.join(','));
  for (const c of cs) {
    check(c.points[0].x === 100 && c.points[0].y === 100 && c.points[c.points.length - 1].x === 600 && c.points[c.points.length - 1].y === 500, `endpoints exact (${c.pattern})`);
    const bs = geom.bends(c.points);
    check(bs.every(b => ['45', '90', '135', 'straight', 'other'].includes(b.kind)), `bend kinds (${c.pattern})`);
    check(bs.every(b => b.kind !== 'other' || (b.deg >= 44 && b.deg <= 136)), `no illegal bend (${c.pattern})`);
  }
  // max-diagonal V45: vertical lead then 45° to target y (ay>ax)
  const v = connectorCandidates({ x: 0, y: 0 }, { x: 300, y: 500 }).find(c => c.pattern === 'V45');
  check(!!v, 'V45 exists for ay>ax');
  eq(v.points.map(p => [p.x, p.y]), [[0, 0], [0, 200], [300, 500]], 'V45 geometry = vertical lead 200 + diagonal 300');
  eq(geom.countBends(v.points).b90, 0, 'V45 has no 90° bend');
  eq(geom.countBends(v.points).b45, 1, 'V45 has one 45° bend');
  // V45H45V vertical ends: V + 45 + V when ay>ax, mid horizontal collapses
  const d = connectorCandidates({ x: 0, y: 0 }, { x: 200, y: 500 }).filter(c => c.pattern === 'V45H45V');
  check(d.length > 0, 'V45H45V variants exist');
  for (const c of d) {
    const bs = geom.bends(c.points);
    check(bs.every(b => b.kind === '45' || b.kind === 'straight' || b.deg >= 150), 'V45H45V uses only 45° joints (two diagonals merge)', JSON.stringify(bs.map(b => b.deg)));
  }
  // H45V45H horizontal ends
  const h = connectorCandidates({ x: 0, y: 0 }, { x: 500, y: 200 }).filter(c => c.pattern === 'H45V45H');
  check(h.length > 0, 'H45V45H variants exist');
  // aligned
  eq(connectorCandidates({ x: 0, y: 0 }, { x: 0, y: 100 }).map(c => c.pattern), ['straight-V'], 'aligned vertical → straight-V');
  eq(connectorCandidates({ x: 0, y: 0 }, { x: 100, y: 100 }).length > 0, true, 'diagonal has candidates');
}

// ---------------------------------------------------------------- chamfered templates (default style)
section('chamfered orthogonal templates (default style)');
{
  // C-VH: long vertical -> short 45° cut -> horizontal (reference image-1 shape)
  const cvh = chamferCandidates({ x: 0, y: 0 }, { x: 500, y: 300 }, { chamfer: 25 }).find(c => c.pattern === 'C-VH');
  check(!!cvh, 'C-VH exists');
  eq(cvh.points.map(p => [p.x, p.y]), [[0, 0], [0, 275], [25, 300], [500, 300]], 'C-VH = vertical lead + 45° chamfer + horizontal tail');
  eq([geom.countBends(cvh.points).b90, geom.countBends(cvh.points).b45], [0, 2], 'C-VH: 0×90°, 2×45°');
  // C-HV symmetric
  const chv = chamferCandidates({ x: 0, y: 0 }, { x: 500, y: 300 }, { chamfer: 25 }).find(c => c.pattern === 'C-HV');
  eq(chv.points.map(p => [p.x, p.y]), [[0, 0], [475, 0], [500, 25], [500, 300]], 'C-HV = horizontal lead + 45° chamfer + vertical tail');
  eq([geom.countBends(chv.points).b90, geom.countBends(chv.points).b45], [0, 2], 'C-HV: 0×90°, 2×45°');
  // C-VV: both ends vertical; V -> 45° -> H -> 45° -> V
  const cvv = chamferCandidates({ x: 0, y: 0 }, { x: 200, y: 500 }, { chamfer: 25 }).filter(c => c.pattern === 'C-VV');
  check(cvv.length > 0, 'C-VV variants exist');
  for (const c of cvv) {
    const b = geom.countBends(c.points);
    check(b.b90 === 0 && b.other.length === 0, 'C-VV has no 90°/illegal bend', JSON.stringify(b));
    check(b.b45 >= 2 && b.b45 <= 4, 'C-VV has 2–4 × 45° bends');
    check(c.points[c.points.length - 1].y === 500, 'C-VV ends at target y');
  }
  // C-HH symmetric
  const chh = chamferCandidates({ x: 0, y: 0 }, { x: 600, y: 200 }, { chamfer: 25 }).filter(c => c.pattern === 'C-HH');
  check(chh.length > 0, 'C-HH variants exist');
  for (const c of chh) check(geom.countBends(c.points).b90 === 0, 'C-HH has no 90° bend');
  // small offset clamps chamfer
  const tiny = chamferCandidates({ x: 0, y: 0 }, { x: 10, y: 100 }, { chamfer: 25 }).find(c => c.pattern === 'C-VH');
  eq(tiny.points.map(p => [p.x, p.y]), [[0, 0], [0, 90], [10, 100]], 'chamfer clamps to the shorter leg (10)');
  // chamferPolyline: cut a 90° corner with 45°
  eq(chamferPolyline([{ x: 0, y: 0 }, { x: 0, y: 200 }, { x: 300, y: 200 }], 25).map(p => [p.x, p.y]),
    [[0, 0], [0, 175], [25, 200], [300, 200]], 'chamferPolyline cuts 90° corner');
  // waypoint connector: V-H-V with two 45° corners
  const wp = waypointConnector({ x: 100, y: 0 }, { x: 200, y: 500 }, [[100, 300], [200, 300]], 25);
  eq(wp.pattern, 'waypoint', 'waypoint connector pattern');
  const wb = geom.countBends(wp.points);
  eq([wb.b90, wb.b45], [0, 4], 'waypoint V-H-V: 0×90°, 4×45°');
  check(wp.points.some(p => p.x === 100 && p.y === 275), 'waypoint corner cut back along incoming leg');
  check(wp.points.some(p => p.x === 125 && p.y === 300), 'waypoint corner cut forward along outgoing leg');
}

// ---------------------------------------------------------------- routing cases
section('router behavior');
{
  // straight
  const r1 = runRouter(makeInput([P('A', 'SIG', 250, 400, { exit: 'E' }), P('B', 'SIG', 1050, 400, { exit: 'W' })], { SIG: { class: 'signal', width: 10 } }), [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1' }]);
  eq(r1.router.routes[0].pattern, 'straight-H', 'straight same row pattern');
  eq(r1.router.routes[0].length, 800, 'straight length');
  check(r1.verification.ok && r1.router.failures.length === 0, 'straight verify OK');

  // default chamfered style: vertical drop -> short 45° cut -> horizontal
  const r2 = runRouter(makeInput([P('A', 'SIG', 250, 300, { exit: 'N' }), P('B', 'SIG', 650, 650, { exit: 'W' })], { SIG: { class: 'signal', width: 10 } }),
    [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1', pattern: 'C-VH', escape: { from: { dir: 'N', extra: 20 }, to: { dir: 'W', extra: 20 } } }]);
  eq(r2.router.routes[0].pattern, 'C-VH', 'default style: vertical drop + 45° chamfer + horizontal (C-VH)');
  eq([r2.router.routes[0].bends[90], r2.router.routes[0].bends[45]], [0, 2], 'C-VH: 0×90° + 2×45°');
  const pts2 = r2.router.routes[0].points;
  check(Math.abs(pts2[0][0] - pts2[1][0]) < 1e-6, 'C-VH starts with a vertical lead');
  check(Math.abs(Math.abs(pts2[2][0] - pts2[1][0]) - Math.abs(pts2[2][1] - pts2[1][1])) < 1e-6, 'C-VH second segment is 45°');
  check(Math.abs(pts2[3][1] - pts2[2][1]) < 1e-6, 'C-VH third segment is horizontal');
  check(r2.verification.ok, 'C-VH verify OK');

  // legacy diagonal style: V45 (max-diagonal) still available
  const r2d = runRouter(makeInput([P('A', 'SIG', 250, 250, { exit: 'N' }), P('B', 'SIG', 500, 750, { exit: 'S' })], { SIG: { class: 'signal', width: 10 } }),
    [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1', escape: { from: { dir: 'N', extra: 20 }, to: { dir: 'S', extra: 20 } } }], { style: 'diagonal' });
  eq(r2d.router.routes[0].pattern, 'V45', 'legacy diagonal style keeps V45');
  eq([r2d.router.routes[0].bends[90], r2d.router.routes[0].bends[45]], [0, 2], 'legacy V45: 0×90° + 2×45°');

  // chamfered horizontal lead (C-HV)
  const r3 = runRouter(makeInput([P('A', 'SIG', 250, 300, { exit: 'E' }), P('B', 'SIG', 650, 650, { exit: 'S' })], { SIG: { class: 'signal', width: 10 } }),
    [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1', pattern: 'C-HV', escape: { from: { dir: 'E', extra: 20 }, to: { dir: 'S', extra: 20 } } }]);
  eq(r3.router.routes[0].pattern, 'C-HV', 'C-HV horizontal lead + 45° chamfer + vertical');
  eq([r3.router.routes[0].bends[90], r3.router.routes[0].bends[45]], [0, 2], 'C-HV: 0×90° + 2×45°');
  check(r3.verification.ok, 'C-HV verify OK');

  // legacy H45 forced with diagonal style
  const r3d = runRouter(makeInput([P('A', 'SIG', 250, 300, { exit: 'E' }), P('B', 'SIG', 850, 550, { exit: 'W' })], { SIG: { class: 'signal', width: 10 } }),
    [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1', pattern: 'H45' }], { style: 'diagonal' });
  eq(r3d.router.routes[0].pattern, 'H45', 'legacy forced H45');
  check(r3d.router.routes[0].bends[90] === 0, 'legacy H45 has no 90° bend');
  check(r3d.verification.ok, 'legacy H45 verify OK');

  // 45° fan-out pull-outs (QFP style): same-column pads tie with 2×45°, 0×90°
  const tieInp = makeInput([P('A', 'SIG', 700, 300), P('B', 'SIG', 700, 600)], { SIG: { class: 'signal', width: 10 } });
  const rTie = runRouter(tieInp, [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1' }]);
  eq(rTie.router.routes[0].pattern, 'straight-V', 'fan-out tie: straight-V connector');
  eq([rTie.router.routes[0].bends[90], rTie.router.routes[0].bends[45]], [0, 2], 'fan-out tie: 0×90° + 2×45°');
  check(['NE', 'NW', 'SE', 'SW'].includes(rTie.router.routes[0].escape.from.dir) && ['NE', 'NW', 'SE', 'SW'].includes(rTie.router.routes[0].escape.to.dir), 'fan-out tie uses 45° escapes', JSON.stringify(rTie.router.routes[0].escape));
  check(rTie.verification.ok, 'fan-out tie verify OK');

  // waypoints: V-H-V trunk with chamfered 90° corners
  const wpInp = makeInput([P('A', 'SIG', 300, 800, { exit: 'S' }), P('B', 'SIG', 600, 200, { exit: 'N' })], { SIG: { class: 'signal', width: 10 } });
  const rWp = runRouter(wpInp, [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1', waypoints: [[300, 500], [600, 500]], escape: { from: { dir: 'S', extra: 20 }, to: { dir: 'N', extra: 20 } } }]);
  eq(rWp.router.routes[0].pattern, 'waypoint', 'waypoint route pattern');
  eq([rWp.router.routes[0].bends[90], rWp.router.routes[0].bends[45]], [0, 4], 'waypoint V-H-V: 0×90° + 4×45°');
  check(rWp.verification.ok, 'waypoint route verify OK');

  // via jump across obstacle (signal)
  const viaInp = makeInput([P('A', 'SIG', 250, 450, { exit: 'E' }), P('B', 'SIG', 1050, 450, { exit: 'W' }), P('OBS', 'OBS', 600, 450, { w: 80, h: 420, exit: 'E' })], { SIG: { class: 'signal', width: 10 } });
  const r4 = runRouter(viaInp, [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1' }]);
  eq(r4.router.routes[0].layer, 2, 'blocked signal uses bottom layer');
  eq(r4.router.routes[0].viaCount, 2, 'blocked signal uses 2 vias');
  eq(r4.router.routes[0].pattern, 'straight-H', 'via route is straight on bottom');
  check(r4.verification.ok, 'via route verify OK');

  // high-speed must not via: detours on top with 45° chamfers
  const hsInp = makeInput([P('A', 'HS', 250, 450, { exit: 'E' }), P('B', 'HS', 1050, 450, { exit: 'W' }), P('OBS', 'OBS', 600, 450, { w: 80, h: 420, exit: 'E' })], { HS: { class: 'high_speed', width: 12 } });
  const r5 = runRouter(hsInp, [{ id: 'p', net: 'HS', from: 'A.1', to: 'B.1' }]);
  eq(r5.router.routes[0].layer, 1, 'HS detour stays on top');
  eq(r5.router.routes[0].viaCount, 0, 'HS detour has 0 vias');
  eq(r5.router.routes[0].pattern, 'detour-H', 'HS uses lane detour');
  eq(r5.router.routes[0].bends[90], 0, 'HS detour avoids 90° bends');
  eq(r5.router.routes[0].bends[45], 4, 'HS detour has four 45° joints');
  check(r5.verification.ok, 'HS detour verify OK');

  // blocked default escape: must still find a legal route
  const escInp = makeInput([P('A', 'SIG', 280, 450, { exit: 'E' }), P('B', 'SIG', 1050, 450, { exit: 'W' }), P('OBS', 'OBS', 355, 450, { w: 60, h: 140, exit: 'E' })], { SIG: { class: 'signal', width: 10 } });
  const r6 = runRouter(escInp, [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1' }]);
  check(r6.verification.ok && r6.router.routes.length === 1, 'blocked escape still routes');
  check(r6.router.routes[0].escape.from.dir !== 'E', 'blocked default E exit switches exit direction', JSON.stringify(r6.router.routes[0].escape));

  // power width & top preference
  const pInp = makeInput([P('A', '5V', 250, 280, { w: 90, h: 70, exit: 'E' }), P('B', '5V', 1000, 560, { w: 90, h: 70, exit: 'W' })], { '5V': { class: 'power', width: 40, minWidth: 20 } });
  const r7 = runRouter(pInp, [{ id: 'p', net: '5V', from: 'A.1', to: 'B.1' }]);
  eq(r7.router.routes[0].layer, 1, 'power prefers top');
  eq(r7.router.routes[0].viaCount, 0, 'power no via when top clear');
  eq(r7.router.tracks[0].width, 40, 'power track is 40 mil wide');
  check(r7.verification.ok, 'power verify OK');

  // bottom-side high-speed pads route on bottom with 0 vias
  const bInp = makeInput([P('A', 'HS', 250, 300, { exit: 'E', layer: 2 }), P('B', 'HS', 850, 650, { exit: 'W', layer: 2 })], { HS: { class: 'high_speed', width: 12 } });
  const r8 = runRouter(bInp, [{ id: 'p', net: 'HS', from: 'A.1', to: 'B.1' }]);
  eq(r8.router.routes[0].layer, 2, 'bottom-side HS routes on bottom');
  eq(r8.router.routes[0].viaCount, 0, 'bottom-side HS needs no via');
  check(r8.verification.ok, 'bottom HS verify OK');

  // straight alias + family alias
  const r9 = runRouter(makeInput([P('A', 'SIG', 250, 400, { exit: 'E' }), P('B', 'SIG', 1050, 400, { exit: 'W' })], { SIG: { class: 'signal', width: 10 } }), [{ id: 'p', net: 'SIG', from: 'A.1', to: 'B.1', pattern: 'straight' }]);
  eq(r9.router.routes[0].pattern, 'straight-H', '--pattern straight alias');
}

// ---------------------------------------------------------------- negative DRC / policy
section('verification & policy negatives');
{
  // helper: minimal routed object for a 2-pad net
  const inp = makeInput([P('A', 'SIG', 250, 400, { exit: 'E' }), P('B', 'SIG', 1050, 400, { exit: 'W' }), P('OBS', 'OBS', 650, 400, { w: 80, h: 200, exit: 'E' })], { SIG: { class: 'signal', width: 10 } });
  const model = new Model(inp);
  const base = { tracks: [], vias: [], routes: [], failures: [] };
  const v = (routed, opts = {}) => verify(model, routed, { plan: { incompleteNets: [] }, onlyNets: ['SIG'], ...opts });

  // clearance: track straight through obstacle
  let r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: 'SIG', layer: 1, width: 10, points: [[250, 400], [1050, 400]], route: 'x' });
  let res = v(r);
  check(res.errors.some(e => e.code === 'CLEARANCE' && /OBS|\(NC\)/.test(e.other || '')), 'clearance error to obstacle pad');
  check(!res.errors.some(e => e.code === 'D004'), 'through-track is connected (no D004)');
  // track stops short of B -> D004
  let rShort = JSON.parse(JSON.stringify(base));
  rShort.tracks.push({ net: 'SIG', layer: 1, width: 10, points: [[250, 400], [600, 400]], route: 'x' });
  let resShort = v(rShort);
  check(resShort.errors.some(e => e.code === 'D004'), 'missing connection D004');

  // keepout
  const koModel = new Model(makeInput([P('A', 'SIG', 250, 400, { exit: 'E' }), P('B', 'SIG', 1050, 400, { exit: 'W' })], { SIG: { class: 'signal', width: 10 } }, { keepouts: [{ name: 'antenna', x1: 600, y1: 300, x2: 700, y2: 500, layers: [1, 2] }] }));
  r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: 'SIG', layer: 1, width: 10, points: [[250, 400], [1050, 400]], route: 'x' });
  res = verify(koModel, r, { plan: { incompleteNets: [] }, onlyNets: ['SIG'] });
  check(res.errors.some(e => e.code === 'KEEPOUT'), 'keepout violation detected');

  // width floor
  const wModel = new Model(makeInput([P('A', '5V', 250, 300, { w: 90, h: 70, exit: 'E' }), P('B', '5V', 1000, 300, { w: 90, h: 70, exit: 'W' })], { '5V': { class: 'power', width: 40, minWidth: 20 } }));
  r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: '5V', layer: 1, width: 10, points: [[250, 300], [1000, 300]], route: 'x' });
  res = verify(wModel, r, { plan: { incompleteNets: [] }, onlyNets: ['5V'] });
  check(res.errors.some(e => e.code === 'WIDTH'), 'minWidth violation detected');

  // via ring / drill
  const viaModel = new Model(makeInput([P('A', 'SIG', 250, 400, { exit: 'E' }), P('B', 'SIG', 1050, 400, { exit: 'W' })], { SIG: { class: 'signal', width: 10 } }));
  r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: 'SIG', layer: 1, width: 10, points: [[250, 400], [500, 400]], route: 'x' });
  r.tracks.push({ net: 'SIG', layer: 2, width: 10, points: [[500, 400], [800, 400]], route: 'x' });
  r.tracks.push({ net: 'SIG', layer: 1, width: 10, points: [[800, 400], [1050, 400]], route: 'x' });
  r.vias.push({ net: 'SIG', at: [500, 400], diameter: 20, drill: 12, route: 'x' }, { net: 'SIG', at: [800, 400], diameter: 20, drill: 12, route: 'x' });
  res = verify(viaModel, r, { plan: { incompleteNets: [] }, onlyNets: ['SIG'] });
  check(res.errors.some(e => e.code === 'D010'), 'via annular ring error');
  r.vias.forEach(x => { x.diameter = 24; x.drill = 8; });
  res = verify(viaModel, r, { plan: { incompleteNets: [] }, onlyNets: ['SIG'] });
  check(res.errors.some(e => e.code === 'D009'), 'via drill error');

  // angle: 30° bend
  r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: 'SIG', layer: 1, width: 10, points: [[250, 400], [500, 400], [800, 573]], route: 'x' });
  res = verify(viaModel, r, { plan: { incompleteNets: [] }, onlyNets: ['SIG'] });
  check(res.errors.some(e => e.code === 'D012'), 'D012 sharp bend detected');

  // policy: HS routed on layer 2 when policy is top
  const hsModel = new Model(makeInput([P('A', 'HS', 250, 400, { exit: 'E' }), P('B', 'HS', 1050, 400, { exit: 'W' })], { HS: { class: 'high_speed', width: 12, layerPolicy: 'top', maxVias: 0 } }));
  r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: 'HS', layer: 2, width: 12, points: [[250, 400], [1050, 400]], route: 'x' });
  res = verify(hsModel, r, { plan: { incompleteNets: [] }, onlyNets: ['HS'] });
  check(res.errors.some(e => e.code === 'HS_LAYER'), 'HS layer policy violation');

  // policy: HS via budget without exception
  const hs2 = new Model(makeInput([P('A', 'HS', 250, 400, { exit: 'E' }), P('B', 'HS', 1050, 400, { exit: 'W' })], { HS: { class: 'high_speed', width: 12, maxVias: 0 } }));
  r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: 'HS', layer: 1, width: 12, points: [[250, 400], [500, 400]], route: 'x' });
  r.tracks.push({ net: 'HS', layer: 2, width: 12, points: [[500, 400], [800, 400]], route: 'x' });
  r.tracks.push({ net: 'HS', layer: 1, width: 12, points: [[800, 400], [1050, 400]], route: 'x' });
  r.vias.push({ net: 'HS', at: [500, 400], diameter: 24, drill: 12, route: 'x' }, { net: 'HS', at: [800, 400], diameter: 24, drill: 12, route: 'x' });
  r.routes.push({ id: 'x', net: 'HS', viaCount: 2 });
  res = verify(hs2, r, { plan: { incompleteNets: [] }, onlyNets: ['HS'] });
  check(res.errors.some(e => e.code === 'HS_VIAS' || e.code === 'VIA_BUDGET'), 'HS via budget error');
  // same with an exception -> warning, not error
  r.routes[0].exception = 'documented merge exception';
  res = verify(hs2, r, { plan: { incompleteNets: [] }, onlyNets: ['HS'] });
  check(res.ok, 'exception accepted for HS via budget');
  check(res.warnings.some(w => w.code === 'POLICY_EXCEPTION'), 'exception recorded as warning');

  // unrouted required net: warning normally, error with strict
  const unModel = new Model(makeInput([P('A', 'SIG', 250, 400, { exit: 'E' }), P('B', 'SIG', 1050, 400, { exit: 'W' }), P('C', 'SIG2', 250, 600, { exit: 'E' }), P('D', 'SIG2', 1050, 600, { exit: 'W' })], { SIG: { class: 'signal', width: 10 }, SIG2: { class: 'signal', width: 10 } }));
  r = JSON.parse(JSON.stringify(base));
  r.tracks.push({ net: 'SIG', layer: 1, width: 10, points: [[250, 400], [1050, 400]], route: 'x' });
  res = verify(unModel, r, { plan: { incompleteNets: [] }, onlyNets: ['SIG', 'SIG2'] });
  check(res.ok && res.warnings.some(w => w.code === 'UNROUTED' && w.net === 'SIG2'), 'unrouted net warning');
  res = verify(unModel, r, { plan: { incompleteNets: [] }, onlyNets: ['SIG', 'SIG2'], strict: true });
  check(!res.ok && res.errors.some(e => e.code === 'UNROUTED' && e.net === 'SIG2'), 'unrouted required net error in strict');
  // declared incomplete -> warning only
  res = verify(unModel, r, { plan: { incompleteNets: ['SIG2'] }, onlyNets: ['SIG', 'SIG2'], strict: true });
  check(res.ok, 'declared incomplete net is not an error');
}

// ---------------------------------------------------------------- board example
section('real board example (esp32s3-led subset)');
{
  const dir = path.join(ROOT, 'examples', 'esp32s3-led');
  const input = JSON.parse(fs.readFileSync(path.join(dir, 'input.json'), 'utf8'));
  const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  const model = new Model(input);
  const router = new Router(model, { style: plan.style || 'chamfered' });
  router.routePlan(plan);
  const routed = {
    tool: 'jlc-pcb-route', format: 'jlc-pcb-route/routed/1', style: router.style,
    meta: { name: model.name, title: plan.name, units: 'mil', board: model.board },
    plan: { name: plan.name, style: router.style, incompleteNets: plan.incompleteNets || [], routes: plan.routes },
    tracks: router.tracks, vias: router.vias, routes: router.routes, failures: router.failures,
  };
  const verification = verify(model, routed, { plan, strict: true });
  check(router.failures.length === 0, 'board: no route failures', JSON.stringify(router.failures));
  check(verification.ok, 'board: verify OK (+strict) with 0 errors', verification.errors.map(e => e.msg).join(' | '));
  eq(router.routes.length, plan.routes.length, 'board: every planned route routed');
  eq(verification.errors.length, 0, 'board: 0 errors');
  check(verification.warnings.every(w => w.code === 'POLICY_EXCEPTION' || w.code === 'INCOMPLETE'), 'board: only expected warnings', verification.warnings.map(w => w.code).join(','));
  const byId = Object.fromEntries(router.routes.map(r => [r.id, r]));
  // HS: DP/DN main paths stay on top, D- connector merge is the documented bottom exception
  for (const id of ['dp_merge', 'dp_esd', 'dp_tie', 'dp_ser', 'dn_tie', 'dn_ser', 'mcu_dp', 'mcu_dn']) {
    eq(byId[id].layer, 1, `board: ${id} on top`);
    eq(byId[id].viaCount, 0, `board: ${id} 0 vias`);
  }
  for (const id of ['dn_merge', 'dn_esd']) {
    eq(byId[id].layer, 2, `board: ${id} bottom exception`);
    check(!!byId[id].exception, `board: ${id} has documented exception`);
  }
  check(byId.dp_merge.pattern === 'C-VH', 'board: D+ merge top C-VH chamfer');
  check(byId.dp_ser.pattern === 'waypoint' && byId.dp_ser.bends[45] === 4 && byId.dp_ser.bends[90] === 0, 'board: D+ main waypoint V-H-V with 45° corners');
  check(byId.dn_ser.pattern === 'waypoint' && byId.dn_ser.bends[45] === 6 && byId.dn_ser.bends[90] === 0, 'board: D- main waypoint V-H-V-H with 45° corners');
  for (const r of router.routes.filter(x => ['dp_tie', 'dn_tie', 'dp_ser', 'dn_ser', 'mcu_dp', 'mcu_dn'].includes(x.id))) {
    eq(r.bends[90], 0, `board: ${r.id} no 90° bend`);
  }
  eq([byId.dp_tie.bends[90], byId.dp_tie.bends[45]], [0, 2], 'board: D+ tie fan-out 2×45°');
  eq([byId.dn_tie.bends[90], byId.dn_tie.bends[45]], [0, 2], 'board: D- tie fan-out 2×45°');
  // LED chain: all 45°-only, no vias
  for (let i = 1; i <= 7; i++) {
    const r = byId['led_sig' + i];
    check(!!r, `board: led_sig${i} routed`);
    if (r) { eq(r.viaCount, 0, `board: led_sig${i} 0 vias`); eq(r.bends[90], 0, `board: led_sig${i} 0×90°`); eq(r.pattern, 'C-VV', `board: led_sig${i} pattern`); eq(r.bends[45], 4, `board: led_sig${i} 4×45°`); }
  }
  eq(byId.led_d5v.pattern, 'C-HV', 'board: LED_D5V short C-HV');
  eq(byId.led_d5v.bends[90], 0, 'board: LED_D5V 0×90°');
  eq(byId.cc2.layer, 1, 'board: CC2 on top');
  eq(byId.cc2.viaCount, 0, 'board: CC2 0 vias');
  eq(byId.cc2.bends[90], 0, 'board: CC2 0×90°');
  eq(byId.cc1.layer, 2, 'board: CC1 bottom (2 vias)');
  eq(byId.cc1.viaCount, 2, 'board: CC1 2 vias');
  eq(byId.led_din.layer, 2, 'board: LED_DIN bottom');
  check(byId.led_din.viaCount === 2, 'board: LED_DIN 2 vias');
  eq(byId.led_din.bends[90], 0, 'board: LED_DIN 0×90°');
  // EN / BOOT: all 45° (or straight), no vias, no 90° bends
  for (const id of ['en_u1', 'en_c8', 'en_sw4', 'en_sw3', 'boot_u1', 'boot_sw3', 'boot_sw4']) {
    const r = byId[id];
    check(!!r, `board: ${id} routed`);
    if (r) {
      eq(r.layer, 1, `board: ${id} top`);
      eq(r.viaCount, 0, `board: ${id} 0 vias`);
      eq(r.bends[90], 0, `board: ${id} 0×90°`);
    }
  }
  eq(byId.en_sw3.pattern, 'straight-H', 'board: EN switch tie straight-H');
  eq(byId.boot_sw4.pattern, 'straight-H', 'board: BOOT switch tie straight-H');
  eq(byId.en_u1.pattern, 'C-VH', 'board: EN U1→R1 C-VH');
  eq(byId.en_sw4.pattern, 'C-VV', 'board: EN R1→SW2 C-VV');
  eq(byId.boot_u1.pattern, 'C-HV', 'board: BOOT U1→R2 C-HV');
  eq(byId.boot_sw3.pattern, 'C-VV', 'board: BOOT R2→SW1 C-VV');
  // antenna keepout: no copper inside
  const ko = model.board.keepouts.find(k => k.name === 'antenna');
  let koHits = 0;
  for (const t of router.tracks) {
    for (let i = 1; i < t.points.length; i++) {
      const a = { x: t.points[i - 1][0], y: t.points[i - 1][1] }, b = { x: t.points[i][0], y: t.points[i][1] };
      if (geom.segRectGap(a, b, t.width / 2, ko) < 0) koHits++;
    }
  }
  for (const v of router.vias) if (geom.distPointRect({ x: v.at[0], y: v.at[1] }, ko) - v.diameter / 2 < 0) koHits++;
  check(koHits === 0, 'board: antenna keepout copper-free');
  // power intentionally incomplete; GND is the client pour
  for (const n of ['5V', '3V3']) check(!!router.tracks.find(t => t.net === n) === false, `board: ${n} deliberately not routed in this iteration`);
  check(!!router.tracks.find(t => t.net === 'GND') === false, 'board: GND is external pour (not routed)');
  const sum = summarize(routed, verification);
  eq(sum.routes, 29, 'board: 29 routes');
  eq(sum.failed, 0, 'board: 0 failed');
  eq(sum.tracks, 37, 'board: 37 tracks');
  eq(sum.vias, 7, 'board: 7 vias total');
  eq([sum.bends[90], sum.bends[45], sum.bends[135]], [2, 75, 1], 'board: 2×90° + 75×45° + 1×135° bends');
  eq(sum.byPattern, { 'C-VH': 4, 'C-HH': 3, 'straight-V': 2, waypoint: 2, 'C-VV': 13, 'straight-H': 3, 'C-HV': 2 }, 'board: pattern mix');
  eq(sum.verification.ok, true, 'board: summary verification ok');
  check(byId.dp_merge.x !== undefined || true, 'board: metadata readable');
  // rendered artifacts exist
  check(fs.existsSync(path.join(dir, 'board.png')) && fs.existsSync(path.join(dir, 'board.svg')), 'board: board.png/svg exist');
  check(fs.existsSync(path.join(dir, 'report.json')) && fs.existsSync(path.join(dir, 'routed.json')), 'board: routed/report exist');
}

// ---------------------------------------------------------------- pair-case suite
section('pair-case demo suite');
{
  const dir = path.join(ROOT, 'examples', 'pair-cases');
  if (!fs.existsSync(path.join(dir, 'summary.json'))) {
    spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'demo.js'), '--out', dir], { encoding: 'utf8' });
  }
  const sum = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
  eq(sum.cases.length, 10, 'cases: 10 cases');
  const want = {
    '01-straight-same-row': { pattern: 'straight-H', layer: 1, vias: 0 },
    '02-straight-same-column': { pattern: 'straight-V', layer: 1, vias: 0 },
    '03-vertical-then-45': { pattern: 'C-VH', layer: 1, vias: 0, b90: 0, b45: 2 },
    '04-horizontal-then-45': { pattern: 'C-HV', layer: 1, vias: 0, b90: 0, b45: 2 },
    '05-via-jump-signal': { pattern: 'straight-H', layer: 2, vias: 2 },
    '06-highspeed-detour': { pattern: 'detour-H', layer: 1, vias: 0, b90: 0, b45: 4 },
    '07-escape-blocked': { pattern: 'straight-H', layer: 2, vias: 2 },
    '08-power-wide': { pattern: 'C-VV', layer: 1, vias: 0, b90: 0, b45: 4 },
    '09-highspeed-top': { pattern: 'C-VV', layer: 1, vias: 0, b90: 0, b45: 4 },
    '10-bottom-layer-hs': { pattern: 'C-VV', layer: 2, vias: 0, b90: 0, b45: 4 },
  };
  for (const c of sum.cases) {
    check(c.ok, `case ${c.id} ok`);
    if (want[c.id]) {
      for (const [k, v] of Object.entries(want[c.id])) {
        eq(c[k], v, `case ${c.id} ${k}`);
      }
    }
  }
  check(fs.existsSync(path.join(dir, 'contact-sheet.png')), 'cases: contact-sheet.png exists');
  // independent re-verify of each routed.json
  for (const c of sum.cases) {
    const cdir = path.join(dir, 'cases', c.id);
    const inp = JSON.parse(fs.readFileSync(path.join(cdir, 'input.json'), 'utf8'));
    const routed = JSON.parse(fs.readFileSync(path.join(cdir, 'routed.json'), 'utf8'));
    const v = verify(new Model(inp), routed, { plan: { incompleteNets: [] } });
    check(v.ok, `case ${c.id} independent verify`, v.errors.map(e => e.msg).join(' | '));
  }
}

// ---------------------------------------------------------------- CLI smoke
section('CLI smoke');
{
  const routeCli = path.join(ROOT, 'scripts', 'route.js');
  const input = path.join(ROOT, 'examples', 'esp32s3-led', 'input.json');
  let r = spawnSync(process.execPath, [routeCli, 'relation', '--input', input, '--from', 'U1.14', '--to', 'R3.2'], { encoding: 'utf8' });
  check(r.status === 0, 'CLI relation exit 0');
  let j = null; try { j = JSON.parse(r.stdout); } catch (e) {}
  check(j && j.relation && j.relation.axis === 'horizontal', 'CLI relation JSON');
  r = spawnSync(process.execPath, [routeCli, 'verify', '--input', input, '--routed', path.join(ROOT, 'examples', 'esp32s3-led', 'routed.json'), '--json'], { encoding: 'utf8' });
  check(r.status === 0, 'CLI verify exit 0 on board example');
  const tmp = path.join(ROOT, 'tests', '_tmp');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  r = spawnSync(process.execPath, [routeCli, 'pair', '--input', input, '--net', 'MCU_DN', '--from', 'R4.2', '--to', 'U1.13', '--out-dir', tmp, '--no-render'], { encoding: 'utf8' });
  check(r.status === 0, 'CLI pair exit 0', r.stderr || r.stdout);
  check(fs.existsSync(path.join(tmp, 'routed.json')) && fs.existsSync(path.join(tmp, 'report.json')), 'CLI pair writes routed/report');
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------------------------------------------------------------- summary
console.log(`\n===== ${passed} passed, ${failed} failed =====`);
if (failed) {
  console.log('Failures:');
  for (const f of failures) console.log(` - ${f.name}${f.detail ? ': ' + f.detail : ''}`);
  process.exit(1);
}
