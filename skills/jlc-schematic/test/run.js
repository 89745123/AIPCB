'use strict';

/** 纯规则单元测试：不需要 EDA 客户端；示例的端到端构建见 examples/ldo-3v3。 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sch = require('../scripts/lib/sch');
const { pathMidpoint, pathLength } = require('../scripts/lib/sch-finish');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`通过  ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`失败  ${name}`);
    console.log(`      ${err && err.message ? err.message : err}`);
  }
}

function geoPart(ref, x, y, pins, bbox) {
  return {
    ref,
    id: ref,
    sheet: 1,
    place: [x, y, 0],
    bbox: bbox || { x1: -10, y1: -4, x2: 10, y2: 4 },
    pins
  };
}

function dividerCase() {
  const design = {
    name: 'divider',
    sheet: 'P1',
    powers: { A: 'up', GND: 'down' },
    blocks: [{ title: '分压', parts: ['R1', 'R2'] }],
    parts: [
      { id: 'R1', symbol: 'RES', value: '10k', pins: { 1: 'A', 2: 'B' } },
      { id: 'R2', symbol: 'RES', value: '10k', pins: { 1: 'B', 2: 'GND' } }
    ],
    pcb: false,
    sch: {
      place: { R1: [100, 100, 0], R2: [200, 100, 0] },
      wires: [
        { net: 'A', points: [[80, 100], [60, 100]], label: false },
        { net: 'B', points: [[120, 100], [180, 100]] },
        { net: 'GND', points: [[220, 100], [240, 100]], label: false }
      ],
      flags: [
        { net: 'A', at: [60, 100], kind: 'up' },
        { net: 'GND', at: [240, 100], kind: 'down' }
      ]
    }
  };
  const geometry = {
    parts: [
      geoPart('R1', 100, 100, [
        { num: '1', net: 'A', sheetAt: [80, 100] },
        { num: '2', net: 'B', sheetAt: [120, 100] }
      ]),
      geoPart('R2', 200, 100, [
        { num: '1', net: 'B', sheetAt: [180, 100] },
        { num: '2', net: 'GND', sheetAt: [220, 100] }
      ])
    ]
  };
  return { design, geometry };
}

test('功能框自动包围所有器件，且设计检查通过', () => {
  const { design, geometry } = dividerCase();
  const polished = sch.polishDesign(design, geometry);
  const frame = polished.changes.frames['1'];
  assert.ok(Array.isArray(frame), '应为一个功能块生成外框');
  assert.ok(frame[0] <= 90 && frame[2] >= 210, '外框应包住两个电阻本体');
  const check = sch.checkDesign(polished.design, geometry);
  assert.equal(check.ok, true, JSON.stringify(check.errors));
  assert.equal(polished.design.blocks.length, 1);
});

test('缺少功能块或缺少外框会报错（F000/F001）', () => {
  const { design, geometry } = dividerCase();
  const noBlocks = JSON.parse(JSON.stringify(design));
  noBlocks.blocks = [];
  const r1 = sch.checkDesign(noBlocks, geometry);
  assert.ok(r1.errors.some((e) => e.code === 'F000'), '应报 F000');

  const polished = sch.polishDesign(design, geometry);
  const noFrame = JSON.parse(JSON.stringify(polished.design));
  delete noFrame.sch.frames;
  const r2 = sch.checkDesign(noFrame, geometry);
  assert.ok(r2.errors.some((e) => e.code === 'F001'), '应报 F001');
});

test('未归入任何功能块的器件会报错（F003）', () => {
  const { design, geometry } = dividerCase();
  const partial = JSON.parse(JSON.stringify(design));
  partial.blocks = [{ title: '只含 R1', parts: ['R1'] }];
  const polished = sch.polishDesign(partial, geometry);
  const check = sch.checkDesign(polished.design, geometry);
  assert.ok(check.errors.some((e) => e.code === 'F003' && e.message.includes('R2')), '应报 R2 未归块');
});

test('同一网络重复显示名字会报错（L001）', () => {
  const { design, geometry } = dividerCase();
  const polished = sch.polishDesign(design, geometry);
  const bad = JSON.parse(JSON.stringify(polished.design));
  bad.sch.wires.push({ net: 'A', points: [[80, 100], [80, 130]], label: true });
  const check = sch.checkDesign(bad, geometry);
  assert.ok(check.errors.some((e) => e.code === 'L001'), '应报 L001');
});

test('明显绕远的导线会报错（W001）', () => {
  const { design, geometry } = dividerCase();
  const detour = JSON.parse(JSON.stringify(design));
  detour.sch.wires = detour.sch.wires.map((w) => {
    if (w.net !== 'B') return w;
    return { net: 'B', points: [[120, 100], [120, 300], [180, 300], [180, 100]] };
  });
  const polished = sch.polishDesign(detour, geometry);
  const check = sch.checkDesign(polished.design, geometry);
  assert.ok(check.errors.some((e) => e.code === 'W001'), '应报 W001');
});

test('多个功能块共享网络时，外框不会互相撑大', () => {
  const design = {
    name: 'two-blocks',
    sheet: 'P1',
    powers: { A: 'up', GND: 'down' },
    blocks: [
      { title: '块一', parts: ['R1'] },
      { title: '块二', parts: ['R2'] }
    ],
    parts: [
      { id: 'R1', symbol: 'RES', value: '10k', pins: { 1: 'A', 2: 'B' } },
      { id: 'R2', symbol: 'RES', value: '10k', pins: { 1: 'B', 2: 'GND' } }
    ],
    pcb: false,
    sch: {
      place: { R1: [100, 100, 0], R2: [300, 100, 0] },
      wires: [
        { net: 'A', points: [[80, 100], [60, 100]], label: false },
        { net: 'B', points: [[120, 100], [280, 100]] },
        { net: 'GND', points: [[320, 100], [340, 100]], label: false }
      ],
      flags: [
        { net: 'A', at: [60, 100], kind: 'up' },
        { net: 'GND', at: [340, 100], kind: 'down' }
      ]
    }
  };
  const geometry = {
    parts: [
      geoPart('R1', 100, 100, [
        { num: '1', net: 'A', sheetAt: [80, 100] },
        { num: '2', net: 'B', sheetAt: [120, 100] }
      ]),
      geoPart('R2', 300, 100, [
        { num: '1', net: 'B', sheetAt: [280, 100] },
        { num: '2', net: 'GND', sheetAt: [320, 100] }
      ])
    ]
  };
  const polished = sch.polishDesign(design, geometry);
  const f1 = polished.changes.frames['1'];
  const f2 = polished.changes.frames['2'];
  assert.ok(f1 && f2, '应生成两个外框');
  assert.ok(f1[2] < f2[0], `外框不应重叠：${JSON.stringify(f1)} / ${JSON.stringify(f2)}`);
  assert.ok(f1[2] < 280, '共享网络导线不应被塞进块一外框');
  const check = sch.checkDesign(polished.design, geometry);
  assert.equal(check.ok, true, JSON.stringify(check.errors));
});

test('路径长度与中点计算正确', () => {
  assert.equal(pathLength([[0, 0], [100, 0], [100, 50]]), 150);
  assert.deepEqual(pathMidpoint([[0, 0], [100, 0], [100, 50]]), { x: 75, y: 0 });
});

test('唯一入口的帮助信息可用', () => {
  const script = path.join(__dirname, '..', 'scripts', 'schematic.js');
  const res = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('通用标准原理图绘制'));
  assert.ok(res.stdout.includes('不生成 PCB'));
});

if (failures.length) {
  console.log(`\n${failures.length} 项失败，${passed} 项通过`);
  process.exitCode = 1;
} else {
  console.log(`\n全部通过：${passed} 项`);
}
