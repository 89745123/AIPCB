// Integrate the jlc-pcb-route chamfered signal routing with the proven 5V/3V3
// power trunks and GND stitching/pour plan, producing the final design.json.
//
// Inputs:
//   design-v1-legacy.json      previous full design (placement, sch, 5V/3V3 power
//                              trunks, GND stitching, old signal routes)
//   ../jlc-pcb-route/examples/esp32s3-led/{input.json, plan.json, routed.json}
// Outputs:
//   design.json                final design: new-style signals + old power/GND
//   logs/final-merged.json     merged routed/verification/summary evidence
//
// Routing strategy: seed the chamfered router with the legacy 5V/3V3 copper as
// obstacles, then route all 29 signal routes around it. GND remains external
// (3 pour rectangles + old stitching/stub tracks); its SW2.1 stub is extended to
// the left-top pour rectangle (y=1835, outside the antenna keepout y>=1855).
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const DIR = path.resolve(HERE, '..');
// Repo-local skill root: <skill>/examples/esp32s3-led-board/plan -> ../../..
const SKILL = path.resolve(HERE, '..', '..', '..');
const { Model } = require(SKILL + '/scripts/lib/model');
const { Router } = require(SKILL + '/scripts/lib/router');
const { makeCtx } = require(SKILL + '/scripts/lib/clearance');
const { verify, summarize } = require(SKILL + '/scripts/lib/verify');

const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const input = readJson(path.join(SKILL, 'examples/esp32s3-led/input.json'));
const planSrc = readJson(path.join(SKILL, 'examples/esp32s3-led/plan.json'));
const routedSrc = readJson(path.join(SKILL, 'examples/esp32s3-led/routed.json'));

const legacyPath = path.join(DIR, 'design-v1-legacy.json');
const currentPath = path.join(DIR, 'design.json');
if (!fs.existsSync(legacyPath)) fs.copyFileSync(currentPath, legacyPath);
const base = readJson(legacyPath);

const model = new Model(input);
const powerNets = new Set(['5V', '3V3']);
const pick = (arr, nets) => arr.filter(x => nets.has(x.net));
const oldPowerT = pick(base.pcb.tracks, powerNets).map((t, i) => ({ ...t, route: `legacy-power-${t.net}-${i}` }));
const oldPowerV = pick(base.pcb.vias, powerNets).map((v, i) => ({ ...v, route: `legacy-power-${v.net}-${i}` }));
let gndT = base.pcb.tracks.filter(t => t.net === 'GND').map((t, i) => ({ ...t, route: `legacy-gnd-${i}` }));
const gndV = base.pcb.vias.filter(v => v.net === 'GND').map((v, i) => ({ ...v, route: `legacy-gnd-${i}` }));

// GND: large-area copper pours connect the plane (see research/export/pour notes).
// The legacy stubs feed pads outside the pour inset; only SW2.1 needs its stub
// extended into the left-top pour (y=1831..2145). Antenna keepout is the module
// outline (x 325..1093, y>=1855), so the pin1/pin40 stubs stay legal.
for (const t of gndT) {
  const p = t.points || [];
  if (p.length === 3 && Math.abs(p[2][0] - 157.48) < 0.01 && Math.abs(p[2][1] - 1751.97) < 0.01) {
    p.push([157.48, 1845.0]);
    t.note = 'SW2.1 -> left-top GND pour';
  }
}
// Tie the 9 exposed-pad (EP) GND pads together so they connect as one cluster
// even where the pour is cut up by the module footprint.  The spine runs at
// x=570, left of the footprint's 0.4/0.25mm thermal vias (x>=594.5), so no
// track crosses a thermal via.
for (const [x1, y1, x2, y2] of [
  [570, 1486.8, 704.7, 1486.8], [570, 1541.9, 704.7, 1541.9], [570, 1597.1, 704.7, 1597.1],
  [570, 1486.8, 570, 1597.1],
]) {
  gndT.push({ net: 'GND', layer: 1, width: 12, points: [[x1, y1], [x2, y2]], route: 'gnd-ep-grid' });
}

// 1) seed chamfered router with legacy power copper as obstacles
const router = new Router(model, { style: 'chamfered' });
router.tracks = oldPowerT.map(t => ({ ...t }));
router.vias = oldPowerV.map(v => ({ ...v }));
router.ctx = makeCtx(model, router.tracks, router.vias);
router.routePlan(planSrc);
if (router.failures.length) {
  console.error('signal routing failures:', JSON.stringify(router.failures, null, 1));
  process.exit(1);
}

const tracks = [...router.tracks, ...gndT];
const vias = [...router.vias, ...gndV];
const plan = { ...planSrc, incompleteNets: ['GND'] };
const routed = {
  tool: 'jlc-pcb-route', format: 'jlc-pcb-route/routed/1', style: router.style,
  meta: { name: 'esp32s3-led-final', title: 'esp32s3-led final: chamfered signals + 5V/3V3 trunks + GND stitch', units: 'mil', board: model.board },
  plan,
  tracks, vias, routes: router.routes, failures: router.failures,
};
const verification = verify(model, routed, { plan, strict: false });
const summary = summarize(routed, verification);

const out = {
  generatedAt: new Date().toISOString(),
  strategy: 'chamfered signal routes (jlc-pcb-route) seeded around legacy 5V/3V3 trunks; legacy GND stitching/stub tracks; GND pour external',
  routes: router.routes, tracks, vias, verification, summary,
};
fs.mkdirSync(path.join(DIR, 'logs'), { recursive: true });
fs.writeFileSync(path.join(DIR, 'logs', 'final-merged.json'), JSON.stringify(out, null, 1));

// 2) write final design.json (keep everything else from legacy design)
const finalDesign = JSON.parse(JSON.stringify(base));
finalDesign.pcb = { ...base.pcb, mode: 'routed', tracks, vias };
fs.writeFileSync(currentPath, JSON.stringify(finalDesign, null, 2));

console.log('routes', router.routes.length, 'tracks', tracks.length, 'vias', vias.length);
console.log('verify ok', verification.ok, 'errors', verification.errors.length, 'warnings', verification.warnings.length);
for (const e of verification.errors) console.log('ERR', e.code, e.net || '', e.msg);
console.log('summary', JSON.stringify({ routes: summary.routes, tracks: summary.tracks, vias: summary.vias, length: summary.length, bends: summary.bends, byClass: summary.byClass, byPattern: summary.byPattern }));
console.log('wrote design.json + logs/final-merged.json');
