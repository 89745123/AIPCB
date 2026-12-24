'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { readJson, writeJson } = require('../scripts/lib/util');
const sch = require('../scripts/lib/sch');
const eprj3 = require('../scripts/lib/eprj3');
const blockdiagram = require('../scripts/render-blockdiagram');
const projectPostprocess = require('../scripts/lib/project-postprocess');
const interfaceMap = require('../scripts/lib/interface-map');
const cleanWiring = require('../scripts/lib/clean-wiring');
const cleanPostprocess = require('../scripts/lib/clean-postprocess');
const blockMerge = require('../scripts/lib/blockdiagram-merge');

const root = path.resolve(__dirname, '..');
const fixture = path.join(__dirname, 'fixtures', 'hello-led.json');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    process.stdout.write(`ok - ${name}\n`);
  } catch (err) {
    process.stderr.write(`not ok - ${name}\n${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  }
}

const design = readJson(fixture);
let geometry;

test('geometry resolves schematic parts and pins', () => {
  geometry = eprj3.geometry(fixture, { schematicOnly: true });
  assert.equal(geometry.parts.length, 3);
  const j1 = geometry.parts.find((p) => p.ref === 'J1');
  assert.ok(j1);
  assert.equal(j1.pins.find((p) => p.num === '1').sheetAt[0], 340);
  assert.equal(j1.pins.find((p) => p.num === '2').sheetAt[0], 380);
});

test('pre-polish design reports missing frame and duplicate net names', () => {
  const result = sch.checkDesign(design, geometry, {});
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'F001'));
  assert.ok(result.errors.some((e) => e.code === 'L001' && e.net === '5V'));
  assert.ok(result.errors.some((e) => e.code === 'L001' && e.net === 'GND'));
});

test('polish encloses every part and keeps one clean label per chain', () => {
  const out = sch.polishDesign(design, geometry, {});
  const polished = out.design;
  const frame = polished.sch.frames['1'];
  assert.ok(Array.isArray(frame) && frame.length === 4);
  for (const part of geometry.parts) {
    const ext = sch.partExtent(part);
    assert.ok(ext.x1 >= frame[0] && ext.y1 >= frame[1] && ext.x2 <= frame[2] && ext.y2 <= frame[3],
      `${part.ref} outside frame ${frame.join(',')}`);
  }
  const groups = sch.markerGroups(polished);
  for (const group of groups.values()) {
    const labeled = group.wires.filter((w) => w.labeled).length;
    const visible = group.flags + group.ports + labeled;
    assert.ok(visible >= 1, `${group.sheet}/${group.net} has no visible marker`);
    if (group.flags + group.ports > 0) {
      // a wire attached to a flag/port must not also carry a visible label
      assert.equal(labeled, 0, `${group.net} should be named by its symbol only`);
    } else {
      // local nets keep a visible label on each chain (same-net labels are fine
      // when they sit at distinct positions; stacking is caught by pke audit)
      assert.ok(labeled >= 1, `${group.net} local chain should keep one visible label`);
    }
  }
  const result = sch.checkDesign(polished, geometry, {});
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const again = sch.polishDesign(polished, geometry, {});
  assert.equal(again.changes.labels, 0);
});

test('wire detour threshold is enforced', () => {
  const out = sch.polishDesign(design, geometry, {});
  const detoured = JSON.parse(JSON.stringify(out.design));
  detoured.sch.wires[0].points = [[280, 280], [280, 520], [360, 520], [360, 400], [340, 400]];
  const strict = sch.checkDesign(detoured, geometry, {});
  assert.equal(strict.ok, false);
  assert.ok(strict.errors.some((e) => e.code === 'W001'));
});

test('CLI help is available', () => {
  const res = cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'pke.js'), '--help'], { encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /polish/);
  assert.match(res.stdout, /check/);
});

test('block diagram spec maps completely inside the A3 page', () => {
  const spec = readJson(path.join(root, 'examples', 'esp32s3-audio-block', 'diagram.json'));
  const page = blockdiagram.pageSize('A3');
  const map = blockdiagram.resolveMapping(spec, 1.2, page);
  const inside = (px, py) => {
    const x = map.X(px);
    const y = map.Y(py);
    return x >= 0 && x <= page.width && y >= 0 && y <= page.height;
  };
  for (const block of spec.blocks) {
    const [x1, y1, x2, y2] = block.rect;
    assert.ok(inside(x1, y1) && inside(x2, y2), `${block.id} outside page`);
  }
  for (const text of spec.texts) {
    for (const line of text.lines || [{ center: text.center }]) {
      assert.ok(inside(line.center[0], line.center[1]), `${text.id} outside page`);
    }
  }
  assert.equal(spec.blocks.length, 19);
  assert.equal(spec.wires.length, 33);
});

test('block diagram renderer help is available', () => {
  const res = cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'render-blockdiagram.js'), '--help'], { encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /render-blockdiagram/);
});

test('interface-map label planning collapses shared-bus labels and clears the rail/GND', () => {
  const layout = [
    { group: 'BUT', gpio: 'GPIO0', net: 'ESP_BOOT', y: 660 },
    { group: 'I2C', gpio: 'GPIO1', net: 'ES_I2C_SCL', y: 580 },
    { group: 'I2C', gpio: 'GPIO1', net: 'BAT_SCL', y: 566 },
    { group: 'I2C', gpio: 'GPIO1', net: 'ICM_SCL', y: 552 },
    { group: 'I2C', gpio: 'GPIO1', net: 'TP_SCL', y: 538 },
    { group: 'I2C', gpio: 'GPIO2', net: 'ES_I2C_SDA', y: 524 },
    { group: 'I2C', gpio: 'GPIO2', net: 'TP_SDA', y: 510 },
    { group: 'I2C', gpio: 'GPIO2', net: 'ICM_SDA', y: 496 },
    { group: 'I2C', gpio: 'GPIO2', net: 'BAT_SDA', y: 482 },
    { group: 'RSV', gpio: 'GPIO47', net: 'GPIO47', y: 70 }
  ];
  const labels = [
    { net: 'GPIO0', x: 175, y: 660 },
    { net: 'GPIO1', x: 175, y: 580 },
    { net: 'GPIO1', x: 175, y: 566 },
    { net: 'GPIO1', x: 175, y: 552 },
    { net: 'GPIO1', x: 175, y: 538 },
    { net: 'GPIO1', x: 150, y: 573 },
    { net: 'GPIO2', x: 175, y: 524 },
    { net: 'GPIO2', x: 175, y: 510 },
    { net: 'GPIO2', x: 175, y: 496 },
    { net: 'GPIO2', x: 175, y: 482 },
    { net: 'GPIO2', x: 150, y: 517 },
    { net: 'MCU_3V3', x: 445, y: 440 },
    { net: 'MCU_3V3', x: 630, y: 300 },
    { net: 'GND', x: 435, y: 400 },
    { net: 'ESP_BOOT', x: 240, y: 660 },
    { net: 'GPIO47', x: 205, y: 70 }
  ];
  const plan = projectPostprocess.planLabelTargets(labels, {
    layout,
    labelColumnX: 108,
    leftThresholdX: 350,
    alwaysHide: ['GND'],
    rail: { net: 'MCU_3V3', x: 610, y: 451, thresholdX: 500 }
  });
  for (let i = 1; i <= 5; i += 1) {
    assert.deepEqual(plan[i], { index: i, action: 'move', x: 108, y: 580, rotation: 0 });
  }
  for (let i = 6; i <= 10; i += 1) {
    assert.deepEqual(plan[i], { index: i, action: 'move', x: 108, y: 524, rotation: 0 });
  }
  assert.deepEqual(plan[0], { index: 0, action: 'move', x: 108, y: 660, rotation: 0 });
  assert.deepEqual(plan[11], { index: 11, action: 'move', x: 610, y: 451, rotation: 0 });
  assert.deepEqual(plan[12], { index: 12, action: 'keep' });
  assert.deepEqual(plan[13], { index: 13, action: 'hide' });
  assert.deepEqual(plan[14], { index: 14, action: 'hide' });
  assert.deepEqual(plan[15], { index: 15, action: 'move', x: 108, y: 70, rotation: 0 });
});

test('interface-map groups preserve order and MCU example files are present', () => {
  const dir = path.join(root, 'examples', 'esp32s3-audio-mcu');
  const specFile = path.join(dir, 'postprocess.json');
  assert.ok(fs.existsSync(specFile), 'example postprocess.json exists');
  const spec = readJson(specFile);
  assert.ok(spec.placeholderPattern);
  assert.ok(spec.interfaceMap && spec.interfaceMap.layoutFile);
  const layout = readJson(path.join(dir, spec.interfaceMap.layoutFile));
  const groups = projectPostprocess.groupRows(layout);
  assert.deepEqual(groups.map((g) => g.name), ['BUT', 'CTRL', 'INT', 'I2C', 'USB', 'LCD', 'I2S', 'SD', 'UART', 'RSV']);
  assert.equal(groups.find((g) => g.name === 'I2C').rows.length, 8);
  assert.equal(layout.length, 39);
});

test('postprocess CLI help is available', () => {
  const res = cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'pke.js'), 'postprocess', '--help'], { encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /postprocess/);
});

test('generic label rules work on arbitrary nets and collapse duplicated bus labels', () => {
  const labels = [
    { net: 'SENSOR_SCL', x: 200, y: 300 },
    { net: 'SENSOR_SCL', x: 210, y: 340 },
    { net: 'SENSOR_SCL', x: 180, y: 280 },
    { net: 'PWR_EN', x: 50, y: 100 },
    { net: 'GND', x: 500, y: 50 },
    { net: 'DISP_SCL', x: 220, y: 310 }
  ];
  const rules = [
    { match: { net: 'GND' }, action: 'hide' },
    { match: { xLessThan: 150 }, action: 'move', x: 80 },
    { match: { xLessThan: 350 }, action: 'move', x: 90 }
  ];
  const plan = projectPostprocess.planLabelRules(labels, rules, { collapseNetLabels: true });
  assert.deepEqual(plan[0], { index: 0, action: 'move', x: 90, y: 340, rotation: 0 });
  assert.deepEqual(plan[1], { index: 1, action: 'move', x: 90, y: 340, rotation: 0 });
  assert.deepEqual(plan[2], { index: 2, action: 'move', x: 90, y: 340, rotation: 0 });
  assert.deepEqual(plan[3], { index: 3, action: 'move', x: 80, y: 100, rotation: 0 });
  assert.deepEqual(plan[4], { index: 4, action: 'hide' });
  assert.deepEqual(plan[5], { index: 5, action: 'move', x: 90, y: 310, rotation: 0 });
});

test('interface-map helper is board-agnostic and adds buses/direct rows', () => {
  const frag = interfaceMap.layoutInterfaceMap({
    groups: [
      { name: 'CTRL', rows: [{ sourceNet: 'MCU_A', targetNet: 'PWR_EN' }] },
      { name: 'BUS', rows: [
        { sourceNet: 'MCU_B', targetNet: 'SENSOR_SCL' },
        { sourceNet: 'MCU_B', targetNet: 'DISP_SCL' },
        { sourceNet: 'MCU_C', targetNet: 'SENSOR_SDA' }
      ] },
      { name: 'RSV', rows: [{ sourceNet: 'MCU_Z', targetNet: 'MCU_Z', tied: false }] }
    ],
    geometry: { wireStartX: 100, tieX: 160, portX: 220, startY: 500, rowPitch: 20, groupGap: 10 }
  });
  assert.equal(frag.rows.length, 5);
  assert.equal(frag.parts.length, 4);
  assert.equal(frag.ports.length, 5);
  assert.equal(frag.rows.find((r) => r.sourceNet === 'MCU_B').targetNet, 'SENSOR_SCL');
  assert.ok(frag.wires.some((w) => w.net === 'MCU_B' && w.points.length === 2));
  assert.equal(frag.ports.find((p) => p.net === 'PWR_EN').at[0], 220);
  assert.ok(frag.rows.some((r) => r.group === 'RSV' && r.tied === false));
  // no SHORT placeholder for the direct RSV row
  assert.equal(frag.parts.some((p) => p.pins['2'] === 'MCU_Z'), false);
});

test('interface-map CLI accepts a generic map template', () => {
  const spec = path.join(root, 'templates', 'interface-map.example.json');
  const res = cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'interface-map.js'), '--spec', spec], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const frag = JSON.parse(res.stdout);
  assert.equal(frag.rows.length, 7);
  assert.equal(frag.parts.length, 6);
  assert.ok(frag.wires.some((w) => w.net === 'MCU_IO4' && w.points.length === 2));
  assert.ok(frag.ports.some((p) => p.net === 'MCU_IO9'));
});

test('collaboration and passive-selection workflow assets are present', () => {
  const schema = readJson(path.join(root, 'schemas', 'product.schema.json'));
  assert.ok(schema.properties.collaboration, 'product schema has collaboration');
  assert.ok(schema.properties.passivePackagePolicy, 'product schema has passivePackagePolicy');
  const product = readJson(path.join(root, 'templates', 'product.example.json'));
  assert.equal(product.collaboration.enabled, false);
  assert.equal(product.passivePackagePolicy.asked, false);
  const plan = readJson(path.join(root, 'templates', 'collaboration.example.json'));
  assert.equal(plan.enabled, true);
  assert.equal(plan.mode, 'agent-team');
  assert.ok(plan.roles.length >= 2);
  assert.ok(plan.workPackages.length >= 1);
  assert.ok(plan.workPackages.every((w) => w.id && w.owner));
  assert.ok(plan.coordination.integrationOwner);
  const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
  assert.match(skill, /阶段 0\.5/);
  assert.match(skill, /是否开启团队协作/);
  assert.match(skill, /passivePackagePolicy/);
  assert.match(skill, /普通阻容封装先问用户/);
  assert.match(skill, /采样\/分流电阻/);
  assert.match(skill, /docs\/official\/easyeda-cli/);
  const ref = fs.readFileSync(path.join(root, 'references', 'team-collaboration.md'), 'utf8');
  assert.match(ref, /是否开启团队协作/);
  assert.match(ref, /单一写入者/);
  const passiveRef = fs.readFileSync(path.join(root, 'references', 'passive-selection.md'), 'utf8');
  assert.match(passiveRef, /普通阻容/);
  assert.match(passiveRef, /current-sense/);
  assert.match(passiveRef, /不套用/);
});

// ---------------------------------------------------------------- clean wiring
function makeTinyDesign() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pke-clean-'));
  const design = {
    name: 'tiny-label',
    sheet: { schematic: 'Schematic1', name: 'P1' },
    sheets: 1,
    sheetNames: ['T'],
    frame: { titleBlock: true },
    powers: { GND: 'down' },
    blocks: [{ title: 'TINY', parts: ['R1', 'R2', 'R3', 'R4'] }],
    parts: [
      { id: 'R1', symbol: 'RES', footprint: 'R0603', value: '1k', pins: { 1: 'GND', 2: 'NET' } },
      { id: 'R2', symbol: 'RES', footprint: 'R0603', value: '1k', pins: { 1: 'GND', 2: 'NET' } },
      { id: 'R3', symbol: 'RES', footprint: 'R0603', value: '1k', pins: { 1: 'SIG1', 2: 'NC' } },
      { id: 'R4', symbol: 'RES', footprint: 'R0603', value: '1k', pins: { 1: 'GND', 2: 'SIG2' } }
    ],
    pcb: false,
    sch: { place: { R1: [200, 200, 0], R2: [300, 300, 0], R3: [400, 200, 0], R4: [500, 300, 0] } }
  };
  const wiring = {
    ports: [
      { net: 'SIG1', kind: 'IN', pin: 'R3.1', side: 'left', gap: 75 },
      { net: 'SIG2', kind: 'OUT', pin: 'R4.2', side: 'right', gap: 75 }
    ],
    flagPins: { '1|GND': 'R1.1' },
    componentLabels: { R1: '1k', R2: '1k', R3: '1k', R4: '1k' }
  };
  const designFile = path.join(dir, 'design.json');
  fs.writeFileSync(designFile, `${JSON.stringify(design, null, 2)}\n`);
  return { dir, designFile, wiring };
}

test('uniqueWireLength counts retraced segments once; bends are counted', () => {
  const wires = [
    { points: [[0, 0], [10, 0], [10, 10]] },
    { points: [[10, 10], [10, 0], [0, 0]] }
  ];
  assert.equal(sch.uniqueWireLength(wires), 20);
  assert.equal(sch.wireBends([[0, 0], [10, 0], [10, 10], [20, 10]]), 2);
});

test('clean wiring: port stubs adjacent, same-net labels, W002/W003', () => {
  const { designFile, wiring } = makeTinyDesign();
  const geo = eprj3.geometry(designFile, { schematicOnly: true });
  const rawDesign = readJson(designFile);
  const plan = cleanWiring.wireDesign({ design: rawDesign, geometry: geo, spec: wiring });
  // pke wire runs polish after planning (frames + label flags); mirror that here
  const design = sch.polishDesign(rawDesign, geo, {}).design;
  assert.ok(plan.wires.length >= 6);
  const sig1 = design.sch.wires.find((w) => w.net === 'SIG1');
  assert.deepEqual(sig1.points, [[380, 200], [305, 200]]);
  assert.equal(sig1.label, false);
  const flag = design.sch.flags.find((f) => f.net === 'GND');
  assert.ok(flag);
  const flagWire = design.sch.wires.find((w) => w.net === 'GND' && w.label === false);
  assert.ok(flagWire && flagWire.points.some((p) => p[0] === flag.at[0] && p[1] === flag.at[1]));
  // same net may carry several labels; each is on its own stub chain
  const netWires = design.sch.wires.filter((w) => w.net === 'NET');
  assert.equal(netWires.length, 2);
  assert.ok(netWires.every((w) => w.label === true));
  const ok = sch.checkDesign(design, geo, {});
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));

  // two-terminal detour -> W002
  const det = JSON.parse(JSON.stringify(design));
  det.sch.wires = det.sch.wires.filter((w) => w.net !== 'NET');
  det.sch.wires.push({ net: 'NET', sheet: 1, label: true, points: [[220, 200], [220, 150], [320, 150], [320, 300]] });
  const r2 = sch.checkDesign(det, geo, {});
  assert.ok(r2.errors.some((e) => e.code === 'W002'), JSON.stringify(r2.errors));

  // port routed through a U-loop -> W002 + W003
  const det3 = JSON.parse(JSON.stringify(design));
  det3.sch.wires.find((w) => w.net === 'SIG1').points = [[380, 200], [380, 250], [305, 250], [305, 200]];
  const r3 = sch.checkDesign(det3, geo, {});
  assert.ok(r3.errors.some((e) => e.code === 'W002'), JSON.stringify(r3.errors));
  assert.ok(r3.errors.some((e) => e.code === 'W003'), JSON.stringify(r3.errors));
});

test('build -> audit catches PORT-ORIENT; clean passes; stacked/overlapping labels are caught', () => {
  const { dir, designFile, wiring } = makeTinyDesign();
  const geo = eprj3.geometry(designFile, { schematicOnly: true });
  const design = readJson(designFile);
  cleanWiring.wireDesign({ design, geometry: geo, spec: wiring });
  writeJson(designFile, design);
  const projectDir = path.join(dir, 'project');
  const res = eprj3.runBuild(designFile, projectDir, { schematicOnly: true, force: true });
  assert.ok(res.ok, res.stderr || res.stdout);

  const before = cleanPostprocess.auditProject({ projectDir });
  assert.ok(before.errors.some((e) => e.code === 'PORT-ORIENT'), JSON.stringify(before.errors));

  const spec = { anchors: {}, componentLabels: wiring.componentLabels };
  const cleaned = cleanPostprocess.cleanProject({ projectDir, spec });
  assert.equal(cleaned.sheets.length, 1);
  const after = cleanPostprocess.auditProject({ projectDir });
  assert.equal(after.ok, true, JSON.stringify(after.errors));
  assert.ok(after.stats.effectiveLabels >= 4);

  const E = require(path.join(eprj3.findEprj3Skill({}), 'scripts', 'lib', 'eprj3.js'));
  const page = path.join(projectDir, 'sch', 'Schematic1', 'T.esch2');
  const lines = E.readLines(page);
  const labels = [];
  for (const l of lines) {
    const r = E.parseRecord(l);
    if (r && r.type === 'ATTR' && r.body && r.body.key === 'NET' && typeof r.body.x === 'number' && r.body.valueVisible) labels.push(r);
  }
  assert.ok(labels.length >= 2);
  const target = labels[0].body;
  const moveSecond = (x, y) => {
    const out = lines.map((l) => {
      const r = E.parseRecord(l);
      if (r && r.id === labels[1].id) return E.formatRecord(r.head, { ...r.body, x, y });
      return l;
    });
    E.writeLines(page, out);
  };
  moveSecond(target.x, target.y);
  const stacked = cleanPostprocess.auditProject({ projectDir });
  assert.ok(stacked.errors.some((e) => e.code === 'L-STACK'), JSON.stringify(stacked.errors));
  // labels keep their text alignment (left/right-middle), so shift the second
  // label back toward the first one's text box to force an overlap
  moveSecond(target.x - 6, target.y);
  const overlapped = cleanPostprocess.auditProject({ projectDir });
  assert.ok(overlapped.errors.some((e) => e.code === 'L-OVERLAP'), JSON.stringify(overlapped.errors));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pure labels: conservative box catches 10-unit stacking; clean spreads them without overlap', () => {
  const a = cleanPostprocess.approxLabelBox({ net: 'NET1', x: 100, y: 100 });
  const b = cleanPostprocess.approxLabelBox({ net: 'NET2', x: 100, y: 90 });
  assert.equal(a.y2 - a.y1, 16);
  assert.ok(cleanPostprocess.boxesOverlap(a, b), 'labels on adjacent 10-unit pins must overlap under the conservative box');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pke-label-'));
  const proj = path.join(tmp, 'project');
  fs.cpSync(path.join(root, 'examples', 'esp32s3-led-clean', 'project'), proj, { recursive: true });
  // Inject the reported defect deterministically: move one visible wire label
  // onto the adjacent 10-unit pin position of another (J1/U1 pure-label case).
  const E = require(path.join(eprj3.findEprj3Skill({}), 'scripts', 'lib', 'eprj3.js'));
  const page = path.join(proj, 'sch', 'Schematic1', '1_USB_IN.esch2');
  const lines = E.readLines(page);
  const labels = [];
  for (const l of lines) {
    const r = E.parseRecord(l);
    if (r && r.type === 'ATTR' && r.body && r.body.key === 'NET' && typeof r.body.x === 'number' && r.body.valueVisible) labels.push(r);
  }
  assert.ok(labels.length >= 2);
  const [la, lb] = labels;
  const injected = lines.map((l) => {
    const r = E.parseRecord(l);
    if (r && r.id === lb.id) return E.formatRecord(r.head, { ...r.body, x: la.body.x, y: la.body.y - 10 });
    return l;
  });
  E.writeLines(page, injected);
  const before = cleanPostprocess.auditProject({ projectDir: proj });
  assert.ok(before.errors.some((e) => e.code === 'L-OVERLAP'), JSON.stringify(before.errors.slice(0, 3)));
  cleanPostprocess.cleanProject({ projectDir: proj, spec: { anchors: {}, componentLabels: {} } });
  const after = cleanPostprocess.auditProject({ projectDir: proj });
  assert.equal(after.ok, true, JSON.stringify(after.errors));
  assert.equal(after.errors.filter((e) => e.code === 'L-OVERLAP').length, 0);
  // no conservative label-vs-label overlap remains, and labels stay on the sheet
  for (const s of after.sheets) {
    const labs = s.effectiveLabels || [];
    for (let i = 0; i < labs.length; i += 1) {
      const bi = cleanPostprocess.approxLabelBox(labs[i]);
      assert.ok(bi.x1 >= 20 && bi.y1 >= 20 && bi.x2 <= 1160 && bi.y2 <= 850, `${s.sheet} ${labs[i].net} at ${labs[i].x},${labs[i].y} outside sheet`);
      for (let j = i + 1; j < labs.length; j += 1) {
        assert.ok(!cleanPostprocess.boxesOverlap(bi, cleanPostprocess.approxLabelBox(labs[j])), `${s.sheet}: ${labs[i].net} overlaps ${labs[j].net}`);
      }
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('native block-diagram merge: --merge/--into makes SYSTEM page first, idempotent; build preservation restores it', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pke-merge-'));
  const blockDir = path.join(tmp, 'block');
  blockdiagram.render({ spec: path.join(root, 'examples', 'esp32s3-audio-block', 'diagram.json'), dir: blockDir, force: true, sheet: 'SYSTEM' });
  const target = path.join(tmp, 'target');
  fs.cpSync(path.join(root, 'examples', 'esp32s3-led-clean', 'project'), target, { recursive: true });
  const design = readJson(path.join(root, 'examples', 'esp32s3-led-clean', 'design.json'));

  const r1 = blockMerge.mergeBlockDiagram({ projectDir: target, blockDir, sheet: 'SYSTEM', zindex: 0.5 });
  assert.equal(r1.pages[0].title, 'SYSTEM');
  assert.equal(r1.pages.length, 6);
  assert.ok(r1.patched.owner > 0 && r1.patched.schematicRefs > 0 && r1.patched.metaZ);
  const r2 = blockMerge.mergeBlockDiagram({ projectDir: target, blockDir, sheet: 'SYSTEM', zindex: 0.5 });
  assert.equal(r2.replaced, true);
  assert.equal(r2.sheetUuid, r1.sheetUuid);
  assert.deepEqual(r2.pages.map((p) => p.title), r1.pages.map((p) => p.title));
  assert.equal(r2.pages.length, 6, 'merge is idempotent (no duplicate SYSTEM page)');

  const snap = blockMerge.snapshotExtraPages(target, blockMerge.designSheetTitles(design));
  assert.deepEqual(snap.pages.map((p) => p.title), ['SYSTEM']);
  // Simulate `pke build --force`: the project is recreated without SYSTEM, then
  // restoreExtraPages re-injects the captured page ahead of the design pages.
  const rebuilt = path.join(tmp, 'rebuilt');
  fs.cpSync(path.join(root, 'examples', 'esp32s3-led-clean', 'project'), rebuilt, { recursive: true });
  const restored = blockMerge.restoreExtraPages(rebuilt, snap);
  assert.deepEqual(restored.restored.map((p) => p.title), ['SYSTEM']);
  assert.equal(restored.pages[0].title, 'SYSTEM');
  assert.equal(restored.pages.length, 6);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('clean wiring docs, examples and contest topic are present', () => {
  const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
  assert.match(skill, /clean-wiring-and-labels/);
  assert.match(skill, /pke\.js wire/);
  assert.match(skill, /W002/);
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /#嘉立创EDA AI生态热身赛/);
  const ref = fs.readFileSync(path.join(root, 'references', 'clean-wiring-and-labels.md'), 'utf8');
  assert.match(ref, /L-STACK/);
  assert.match(ref, /L010/);
  assert.ok(fs.existsSync(path.join(root, 'examples', 'esp32s3-led-clean', 'after', '3_MCU.png')));
  assert.ok(fs.existsSync(path.join(root, 'examples', 'esp32s3-led-clean', 'before', '3_MCU.png')));
  assert.ok(fs.existsSync(path.join(root, 'examples', 'esp32s3-led-clean', 'verification.json')));
  assert.ok(fs.existsSync(path.join(root, 'examples', 'clean-mcu', '3_MCU.png')));
  const cli = cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'pke.js'), '--help'], { encoding: 'utf8' });
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /wire/);
  assert.match(cli.stdout, /audit/);
  assert.match(cli.stdout, /merge-block/);
  const renderHelp = cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'render-blockdiagram.js'), '--help'], { encoding: 'utf8' });
  assert.equal(renderHelp.status, 0);
  assert.match(renderHelp.stdout, /--merge/);
  assert.match(renderHelp.stdout, /--into/);
  assert.match(readme, /--merge/);
  assert.match(readme, /--into/);
});

if (process.exitCode) process.stderr.write(`\n${passed} test(s) passed, at least one failed\n`);
else process.stdout.write(`\n${passed} test(s) passed\n`);
