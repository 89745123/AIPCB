#!/usr/bin/env node
'use strict';
/**
 * demo.js — generate the synthetic two-point case suite used by the skill docs
 * and tests: straight, vertical drop + 45° chamfer, horizontal lead + 45° chamfer, via jump,
 * high-speed detour, blocked escape, power width, high-speed top, bottom-side HS.
 *
 *   node scripts/demo.js --out examples/pair-cases
 *
 * Writes <out>/cases/<case>/input.json, plan.json, routed.json, report.json and
 * <out>/summary.json.  If scripts/render_cases.py + Pillow are available it also
 * renders <out>/contact-sheet.png.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Model } = require('./lib/model');
const { Router } = require('./lib/router');
const { verify, buildReport } = require('./lib/verify');

const ROOT = path.resolve(__dirname, '..');
function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const outRoot = arg('out', path.join(ROOT, 'examples', 'pair-cases'));
const casesDir = path.join(outRoot, 'cases');

const RULES = {
  clearance: 6, trackWidth: 6, edgeClearance: 12, minDrill: 12, minRing: 6, minAngle: 45,
  viaDiameter: 24, viaDrill: 12, escapeExtra: 20,
};
const CLASSES = {
  power: { width: 24, minWidth: 20, layerPolicy: 'outer', preferLayer: 1, maxVias: 4, bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2 },
  high_speed: { width: 12, minWidth: 12, layerPolicy: 'outer', preferLayer: 1, maxVias: 0, bend90: 8, bend45: 1, viaCost: 100, stylePenalty: 2 },
  signal: { width: 10, minWidth: 8, layerPolicy: 'any', preferLayer: 1, maxVias: 4, bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2 },
};
const pad = (ref, net, x, y, opts = {}) => ({
  id: `${ref}.1`, ref, num: '1', net, x, y, w: opts.w || 60, h: opts.h || 40, layer: opts.layer || 1,
  ...(opts.exit ? { exit: opts.exit } : {}),
});
const obstacle = (ref, x, y, w, h, layer = 1) => ({
  id: `${ref}.1`, ref, num: '1', net: 'OBS', x, y, w, h, layer,
});
const caseDefs = [
  {
    id: '01-straight-same-row', title: '同排直连（straight-H）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'SIG', 250, 400, { exit: 'E' }), pad('B', 'SIG', 1050, 400, { exit: 'W' })],
    nets: { SIG: { class: 'signal', width: 10 } },
    route: { net: 'SIG', from: 'A.1', to: 'B.1' },
  },
  {
    id: '02-straight-same-column', title: '同列直连（straight-V）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'SIG', 700, 220, { exit: 'N' }), pad('B', 'SIG', 700, 720, { exit: 'S' })],
    nets: { SIG: { class: 'signal', width: 10 } },
    route: { net: 'SIG', from: 'A.1', to: 'B.1' },
  },
  {
    id: '03-vertical-then-45', title: '先竖下来 + 一个 45° 倒角 + 横走（C-VH，示范图形状）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'SIG', 250, 300, { exit: 'N' }), pad('B', 'SIG', 650, 650, { exit: 'W' })],
    nets: { SIG: { class: 'signal', width: 10 } },
    route: { net: 'SIG', from: 'A.1', to: 'B.1', pattern: 'C-VH', escape: { from: { dir: 'N', extra: 20 }, to: { dir: 'W', extra: 20 } } },
  },
  {
    id: '04-horizontal-then-45', title: '先水平拉出 + 一个 45° 倒角 + 竖走（C-HV）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'SIG', 250, 300, { exit: 'E' }), pad('B', 'SIG', 650, 650, { exit: 'S' })],
    nets: { SIG: { class: 'signal', width: 10 } },
    route: { net: 'SIG', from: 'A.1', to: 'B.1', pattern: 'C-HV', escape: { from: { dir: 'E', extra: 20 }, to: { dir: 'S', extra: 20 } } },
  },
  {
    id: '05-via-jump-signal', title: '挡住就拉出打过孔：SIG 走底层直穿',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'SIG', 250, 450, { exit: 'E' }), pad('B', 'SIG', 1050, 450, { exit: 'W' }), obstacle('OBS', 600, 450, 80, 420)],
    nets: { SIG: { class: 'signal', width: 10 } },
    route: { net: 'SIG', from: 'A.1', to: 'B.1' },
  },
  {
    id: '06-highspeed-detour', title: '高速线不换层：顶层绕障碍（detour-H，45° 过渡）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'HS', 250, 450, { exit: 'E' }), pad('B', 'HS', 1050, 450, { exit: 'W' }), obstacle('OBS', 600, 450, 80, 420)],
    nets: { HS: { class: 'high_speed', width: 12 } },
    route: { net: 'HS', from: 'A.1', to: 'B.1' },
  },
  {
    id: '07-escape-blocked', title: '默认拉出方向被挡：拉出后打过孔到底层直穿（via jump）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'SIG', 280, 450, { exit: 'E' }), pad('B', 'SIG', 1050, 450, { exit: 'W' }), obstacle('OBS', 355, 450, 60, 140)],
    nets: { SIG: { class: 'signal', width: 10 } },
    route: { net: 'SIG', from: 'A.1', to: 'B.1' },
  },
  {
    id: '08-power-wide', title: '电源线加宽（40 mil，顶层优先，45° 过渡）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', '5V', 250, 280, { w: 90, h: 70, exit: 'E' }), pad('B', '5V', 1000, 560, { w: 90, h: 70, exit: 'W' })],
    nets: { '5V': { class: 'power', width: 40, minWidth: 20 } },
    route: { net: '5V', from: 'A.1', to: 'B.1' },
  },
  {
    id: '09-highspeed-top', title: '高速线放顶层（0 过孔，45° 直斜）',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'HS', 250, 250, { exit: 'E' }), pad('B', 'HS', 850, 650, { exit: 'W' })],
    nets: { HS: { class: 'high_speed', width: 12 } },
    route: { net: 'HS', from: 'A.1', to: 'B.1' },
  },
  {
    id: '10-bottom-layer-hs', title: '高速/电源也可放底层：底层焊盘 0 过孔走底层',
    board: { width: 1400, height: 900, layers: 2 },
    pads: [pad('A', 'HS', 250, 300, { exit: 'E', layer: 2 }), pad('B', 'HS', 850, 650, { exit: 'W', layer: 2 })],
    nets: { HS: { class: 'high_speed', width: 12 } },
    route: { net: 'HS', from: 'A.1', to: 'B.1' },
  },
];

function buildInput(def) {
  return {
    name: def.id,
    desc: def.title,
    board: { width: def.board.width, height: def.board.height, layers: def.board.layers, keepouts: [] },
    rules: RULES,
    netClasses: CLASSES,
    nets: def.nets,
    pads: def.pads.map(p => ({ ...p })),
  };
}

function main() {
  fs.mkdirSync(casesDir, { recursive: true });
  const summary = [];
  let bad = 0;
  for (const def of caseDefs) {
    const input = buildInput(def);
    const plan = { name: def.title, style: 'chamfered', routes: [{ id: 'pair1', ...def.route }] };
    const model = new Model(input);
    const router = new Router(model, { style: 'chamfered' });
    router.routePlan(plan);
    const routed = {
      tool: 'jlc-pcb-route', format: 'jlc-pcb-route/routed/1', generatedAt: new Date().toISOString(),
      style: router.style,
      meta: { name: def.id, title: def.title, units: 'mil', board: model.board },
      plan: { name: plan.name, style: plan.style, incompleteNets: [], routes: plan.routes },
      tracks: router.tracks, vias: router.vias, routes: router.routes, failures: router.failures,
    };
    const verification = verify(model, routed, { plan: { incompleteNets: [] }, strict: false });
    const report = buildReport({ model, plan, routed, verification, title: def.title, style: router.style });
    const dir = path.join(casesDir, def.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'input.json'), JSON.stringify(input, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'routed.json'), JSON.stringify(routed, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    const r = router.routes[0] || null;
    if (!verification.ok || !r) bad++;
    summary.push({
      id: def.id, title: def.title, ok: verification.ok && !!r,
      pattern: r ? r.pattern : null, layer: r ? r.layer : null,
      vias: r ? r.viaCount : null, bends: r ? r.bends : null,
      b90: r ? r.bends[90] : null, b45: r ? r.bends[45] : null,
      length: r ? r.length : null,
      errors: verification.errors.length, warnings: verification.warnings.length,
    });
    console.log(`${verification.ok && r ? 'OK  ' : 'FAIL'} ${def.id.padEnd(24)} ${r ? `${String(r.pattern).padEnd(10)} L${r.layer} vias=${r.viaCount} b90=${r.bends[90]} b45=${r.bends[45]} len=${r.length}` : 'no route'}`);
  }
  fs.writeFileSync(path.join(outRoot, 'summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), cases: summary }, null, 2) + '\n');

  // optional contact sheet
  const render = path.join(ROOT, 'scripts', 'render_cases.py');
  const pyCands = [process.env.DSH_PYTHON, 'python', 'python3', 'py'].filter(Boolean);
  let rendered = false;
  if (fs.existsSync(render)) {
    for (const py of pyCands) {
      const r = spawnSync(py, [render, '--dir', casesDir, '--out', path.join(outRoot, 'contact-sheet.png')], { encoding: 'utf8', timeout: 180000 });
      if (r.status === 0) { rendered = true; break; }
    }
  }
  console.log(`cases: ${caseDefs.length}, failed: ${bad}, contact-sheet: ${rendered ? 'rendered' : 'not rendered'}`);
  process.exit(bad ? 1 : 0);
}
main();
