#!/usr/bin/env node
'use strict';
/**
 * build-example.js — build examples/esp32s3-led/input.json from the real
 * ESP32-S3 + 8×WS2812B board pads bundled with the board example.
 *
 *   node examples/esp32s3-led/build-example.js \
 *     --pads ../esp32s3-led-board/plan/pads.json \
 *     --out input.json
 *
 * The pads file is extracted from the real placement (100×55 mm, 2 layers).
 * Net classes/widths follow the board rules documented with the example.
 */

const fs = require('fs');
const path = require('path');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const padsPath = arg('pads', path.resolve(__dirname, '..', 'esp32s3-led-board', 'plan', 'pads.json'));
const outPath = arg('out', path.join(__dirname, 'input.json'));

const padsSrc = JSON.parse(fs.readFileSync(padsPath, 'utf8'));

const NET_POLICY = {
  '5V': { class: 'power', width: 40, minWidth: 20, maxVias: 4, escapeExtra: 20 },
  '3V3': { class: 'power', width: 24, minWidth: 20, maxVias: 4, escapeExtra: 20 },
  'USB_DP': { class: 'high_speed', width: 12, minWidth: 12, maxVias: 0, escapeExtra: 20 },
  'USB_DN': { class: 'high_speed', width: 12, minWidth: 12, maxVias: 0, escapeExtra: 20 },
  'MCU_DP': { class: 'high_speed', width: 10, minWidth: 10, maxVias: 0, escapeExtra: 20 },
  'MCU_DN': { class: 'high_speed', width: 10, minWidth: 10, maxVias: 0, escapeExtra: 20 },
  'CC1': { class: 'signal', width: 10, minWidth: 8, maxVias: 2 },
  'CC2': { class: 'signal', width: 10, minWidth: 8, maxVias: 2 },
  'EN': { class: 'signal', width: 10, minWidth: 10, maxVias: 2 },
  'BOOT': { class: 'signal', width: 10, minWidth: 10, maxVias: 2 },
  'LED_DIN_3V3': { class: 'signal', width: 10, minWidth: 10, maxVias: 2 },
  'LED_D5V': { class: 'signal', width: 10, minWidth: 10, maxVias: 0 },
  'GND': { class: 'power', width: 12, minWidth: 12, maxVias: 0, external: true },
};
for (let i = 0; i <= 7; i++) {
  NET_POLICY[`LED_SIG${i}`] = { class: 'signal', width: 10, minWidth: 10, maxVias: i === 0 ? 0 : 0 };
}

const input = {
  name: 'esp32s3-led',
  desc: 'ESP32-S3-WROOM-1 + 8×WS2812B + USB-C + AMS1117-3.3; 100×55 mm, 2 layers, 1.6 mm; JLC 2-layer process.',
  board: {
    width: 3937,
    height: 2165,
    layers: 2,
    keepouts: [
      {
        name: 'antenna',
    x1: 325.0, y1: 1855.0, x2: 1093.0, y2: 2165.35,
        layers: [1, 2],
    notes: 'WROOM-1 antenna zone: x 8.25..27.75 mm (module outline), y 47.1..55 mm; no copper/routing (GND pour excluded here). The U1 pin1/pin40 row at y=46.885 mm sits just below the zone so their short GND stubs to the pour are legal.',
      },
    ],
  },
  rules: {
    clearance: 6,
    trackWidth: 6,
    edgeClearance: 12,
    minDrill: 12,
    minRing: 6,
    minAngle: 45,
    viaDiameter: 24,
    viaDrill: 12,
    escapeExtra: 20,
    chamfer: 25,
  },
  netClasses: {
    power: { width: 24, minWidth: 20, layerPolicy: 'outer', preferLayer: 1, maxVias: 4, bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2 },
    high_speed: { width: 12, minWidth: 10, layerPolicy: 'outer', preferLayer: 1, maxVias: 0, bend90: 8, bend45: 1, viaCost: 100, stylePenalty: 2 },
    signal: { width: 10, minWidth: 8, layerPolicy: 'any', preferLayer: 1, maxVias: 4, bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2 },
  },
  nets: NET_POLICY,
  pads: padsSrc.pads.map(p => ({
    id: p.ref + '.' + p.num + (p.num === '41' && p.ref === 'U1' ? '' : ''),
    ref: p.ref, num: p.num, net: p.net, x: p.x, y: p.y, w: p.w, h: p.h, layer: p.layer,
  })),
};

fs.writeFileSync(outPath, JSON.stringify(input, null, 2) + '\n', 'utf8');
console.log(`wrote ${outPath}: ${input.pads.length} pads, ${Object.keys(input.nets).length} nets`);
