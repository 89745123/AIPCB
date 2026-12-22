#!/usr/bin/env node
'use strict';

/**
 * Generate design.json for the ESP32-S3 MCU minimum-system sheet.
 *
 * Reference: schematic screenshot 2026-12-17 13:59:
 *   U1 ESP32-S3-WROOM-1-N32R8 (library substitute ESP32-S3-WROOM-1,
 *   C9900163599; same 41-pin WROOM-1 footprint)
 *   C1 10uF/0603 + C2 100nF/0402 on MCU_3V3, C3 1uF + R3 10k on CHIP_PU,
 *   R1/R2 2.2k pull-ups on GPIO1/GPIO2 (I2C).
 *
 * Interface map (left column of the reference):
 *   MCU pins keep their GPIOx/U0TXD/U0RXD net names.  Each mapping row is
 *   GPIOx --wire-- SHORT --wire-- functional net port.  The SHORT preset is
 *   the two-pin net-tie diamond (symbol SHORT).  IO35/IO36/IO37 are NC.
 */

const fs = require('node:fs');
const path = require('node:path');
const { layoutInterfaceMap } = require('../../scripts/lib/interface-map');

const outFile = path.join(__dirname, 'design.json');
const U1_POS = [760, 420];

// Official ESP32-S3-WROOM-1 pin names (library geometry, 41 pins).
const U1_PIN_NAMES = {
  1: 'GND', 2: '3V3', 3: 'EN', 4: 'IO4', 5: 'IO5', 6: 'IO6', 7: 'IO7',
  8: 'IO15', 9: 'IO16', 10: 'IO17', 11: 'IO18', 12: 'IO8', 13: 'IO19',
  14: 'IO20', 15: 'IO3', 16: 'IO46', 17: 'IO9', 18: 'IO10', 19: 'IO11',
  20: 'IO12', 21: 'IO13', 22: 'IO14', 23: 'IO21', 24: 'IO47', 25: 'IO48',
  26: 'IO45', 27: 'IO0', 28: 'IO35', 29: 'IO36', 30: 'IO37', 31: 'IO38',
  32: 'IO39', 33: 'IO40', 34: 'IO41', 35: 'IO42', 36: 'RXD0', 37: 'TXD0',
  38: 'IO2', 39: 'IO1', 40: 'GND', 41: 'EPAD'
};

// Source-side net (MCU side) -> target-side functional port net.  The generic
// interface-map helper lays out SHORT placeholders, wires, ports and buses.
const GROUP_PORTS = [
  { name: 'BUT', rows: [{ gpio: 'GPIO0', net: 'ESP_BOOT' }] },
  { name: 'CTRL', rows: [{ gpio: 'GPIO9', net: 'POWER_CTRL' }, { gpio: 'U0TXD', net: 'LED_G' }] },
  { name: 'INT', rows: [{ gpio: 'GPIO21', net: 'ICM_INT1' }] },
  { name: 'I2C', rows: [
    { gpio: 'GPIO1', net: 'ES_I2C_SCL' }, { gpio: 'GPIO1', net: 'BAT_SCL' },
    { gpio: 'GPIO1', net: 'ICM_SCL' }, { gpio: 'GPIO1', net: 'TP_SCL' },
    { gpio: 'GPIO2', net: 'ES_I2C_SDA' }, { gpio: 'GPIO2', net: 'TP_SDA' },
    { gpio: 'GPIO2', net: 'ICM_SDA' }, { gpio: 'GPIO2', net: 'BAT_SDA' }
  ] },
  { name: 'USB', rows: [{ gpio: 'GPIO19', net: 'USB_DN' }, { gpio: 'GPIO20', net: 'USB_DP' }] },
  { name: 'LCD', rows: [
    { gpio: 'GPIO12', net: 'LCD_SDA3' }, { gpio: 'GPIO11', net: 'LCD_SDA2' },
    { gpio: 'GPIO13', net: 'LCD_SDA1' }, { gpio: 'GPIO46', net: 'LCD_SDA0' },
    { gpio: 'GPIO18', net: 'LCD_SCL' }, { gpio: 'GPIO45', net: 'LCD_DC' },
    { gpio: 'U0RXD', net: 'LCD_BLK' }, { gpio: 'GPIO10', net: 'TP_INT' },
    { gpio: 'GPIO14', net: 'LCD_CS' }, { gpio: 'GPIO3', net: 'LCD_RST' },
    { gpio: 'GPIO8', net: 'LCD_TE' }
  ] },
  { name: 'I2S', rows: [
    { gpio: 'GPIO42', net: 'I2S_MCLK' }, { gpio: 'GPIO15', net: 'I2S_DI' },
    { gpio: 'GPIO39', net: 'I2S_WS' }, { gpio: 'GPIO40', net: 'I2S_BCK' },
    { gpio: 'GPIO41', net: 'I2S_DO' }, { gpio: 'GPIO4', net: 'PA_CTRL' }
  ] },
  { name: 'SD', rows: [
    { gpio: 'GPIO17', net: 'SD_DA0' }, { gpio: 'GPIO16', net: 'SD_CLK' },
    { gpio: 'GPIO38', net: 'SD_CMD' }
  ] },
  { name: 'UART', rows: [
    { gpio: 'GPIO5', net: 'U1RXD' }, { gpio: 'GPIO6', net: 'U1TXD' }, { gpio: 'GPIO7', net: 'TOUCH' }
  ] },
  { name: 'RSV', rows: [{ gpio: 'GPIO47', net: 'GPIO47' }, { gpio: 'GPIO48', net: 'GPIO48' }] }
];

// Pin positions of the official symbol at U1_POS (sheet units, Y up).
const LEFT_PINS = { 2: 15, 3: 5, 36: -5, 37: -15 };
const RIGHT_PINS = {
  41: -200, 40: -170, 1: -160,
  25: -130, 24: -120, 16: -110, 26: -100, 35: -90, 34: -80, 33: -70,
  32: -60, 31: -50, 30: -40, 29: -30, 28: -20, 23: -10, 14: 0, 13: 10,
  11: 20, 10: 30, 9: 40, 8: 50, 22: 60, 21: 70, 20: 80, 19: 90, 18: 100,
  17: 110, 12: 120, 7: 130, 6: 140, 5: 150, 4: 160, 15: 170, 38: 180,
  39: 190, 27: 200
};

function pinPos(num) {
  if (Object.prototype.hasOwnProperty.call(LEFT_PINS, num)) {
    return [U1_POS[0] - 45, U1_POS[1] + LEFT_PINS[num]];
  }
  if (Object.prototype.hasOwnProperty.call(RIGHT_PINS, num)) {
    return [U1_POS[0] + 45, U1_POS[1] + RIGHT_PINS[num]];
  }
  throw new Error(`no geometry for U1 pin ${num}`);
}

function netOfPin(num) {
  const name = U1_PIN_NAMES[num];
  if (!name) throw new Error(`unknown U1 pin ${num}`);
  if (name === 'GND' || name === 'EPAD') return 'GND';
  if (name === '3V3') return 'MCU_3V3';
  if (name === 'EN') return 'CHIP_PU';
  if (name === 'RXD0') return 'U0RXD';
  if (name === 'TXD0') return 'U0TXD';
  if (name === 'IO35' || name === 'IO36' || name === 'IO37') return 'NC';
  const m = /^IO(\d+)$/.exec(name);
  if (m) return `GPIO${m[1]}`;
  throw new Error(`no net rule for ${name}`);
}

const u1Pins = {};
for (const num of Object.keys(U1_PIN_NAMES)) u1Pins[String(num)] = netOfPin(Number(num));

const parts = [
  {
    id: 'U1',
    ic: 'ESP32-S3-WROOM-1',
    lcsc: 'C9900163599',
    name: 'ESP32-S3-WROOM-1-N32R8',
    value: 'ESP32-S3-WROOM-1-N32R8',
    pins: u1Pins
  },
  { id: 'C1', symbol: 'CAP', footprint: 'C0603', value: '10uF', rotation: 90, pins: { 1: 'GND', 2: 'MCU_3V3' } },
  { id: 'C2', symbol: 'CAP', footprint: 'C0402', value: '100nF', rotation: 90, pins: { 1: 'GND', 2: 'MCU_3V3' } },
  { id: 'R3', symbol: 'RES', footprint: 'R0402', value: '10k', rotation: 90, pins: { 1: 'CHIP_PU', 2: 'MCU_3V3' } },
  { id: 'C3', symbol: 'CAP', footprint: 'C0402', value: '1uF', rotation: 90, pins: { 1: 'GND', 2: 'CHIP_PU' } },
  { id: 'R1', symbol: 'RES', footprint: 'R0402', value: '2.2k', pins: { 1: 'MCU_3V3', 2: 'GPIO1' } },
  { id: 'R2', symbol: 'RES', footprint: 'R0402', value: '2.2k', pins: { 1: 'MCU_3V3', 2: 'GPIO2' } }
];

const place = {
  U1: [...U1_POS, 0],
  C1: [420, 420, 90],
  C2: [470, 420, 90],
  R3: [560, 420, 90],
  C3: [560, 350, 90],
  R1: [660, 300, 0],
  R2: [660, 270, 0]
};

const wires = [];
const flags = [];
const ports = [];
const portLayout = [];

function wire(net, points, label = true) {
  wires.push({ net, points, label });
}

// --- MCU_3V3 rail: U1 pin 2, C1/C2 tops, R3 top -------------------------
wire('MCU_3V3', [[420, 440], [470, 440], [560, 440], [700, 440], [700, 435], [715, 435]], false);

// --- C1/C2 ground rail --------------------------------------------------
wire('GND', [[420, 400], [450, 400], [470, 400]], false);
flags.push({ net: 'GND', at: [450, 400], kind: 'down' });

// --- EN RC: R3 bottom to C3 top, C3 bottom to GND -----------------------
wire('CHIP_PU', [[560, 400], [560, 370]]);
wire('GND', [[560, 330], [560, 320]], false);
flags.push({ net: 'GND', at: [560, 320], kind: 'down' });

// --- U1 left-side pins --------------------------------------------------
wire('CHIP_PU', [[715, 425], [690, 425]]);
wire('U0RXD', [[715, 415], [690, 415]]);
wire('U0TXD', [[715, 405], [690, 405]]);

// --- Pull-ups R1/R2: MCU_3V3 -> GPIO1/GPIO2 ------------------------------
wire('MCU_3V3', [[640, 300], [620, 300]]);
wire('GPIO1', [[680, 300], [700, 300]]);
wire('MCU_3V3', [[640, 270], [620, 270]]);
wire('GPIO2', [[680, 270], [700, 270]]);

// --- U1 right-side pins: stubs + net labels, with GND bus ----------------
const rightNumbers = Object.keys(RIGHT_PINS).map(Number).sort((a, b) => RIGHT_PINS[a] - RIGHT_PINS[b]);
for (const num of rightNumbers) {
  if (U1_PIN_NAMES[num] === 'GND' || U1_PIN_NAMES[num] === 'EPAD') continue;
  const net = netOfPin(num);
  if (net === 'NC') continue;
  const [x, y] = pinPos(num);
  wire(net, [[x, y], [x + 25, y]]);
}
// GND pins 41/40/1: horizontal stubs to a short vertical GND bus + flag
for (const num of [41, 40, 1]) {
  const [x, y] = pinPos(num);
  wire('GND', [[x, y], [x + 25, y]], false);
}
wire('GND', [[830, 220], [830, 250]], false);
wire('GND', [[830, 250], [830, 260]], false);
flags.push({ net: 'GND', at: [830, 220], kind: 'down' });

// --- Interface map: source net -- SHORT -- target/functional port --------
// The generic helper knows nothing about ESP32-S3: any groups/rows work, rows
// with tied:false expose the target net directly, and repeated source nets in
// one group get a vertical bus.
const groups = GROUP_PORTS.map((group) => ({
  name: group.name,
  rows: group.rows.map((row) => ({
    sourceNet: row.gpio,
    targetNet: row.net,
    tied: group.name !== 'RSV'
  }))
}));
const map = layoutInterfaceMap({
  groups,
  geometry: {
    wireStartX: 150,
    tieX: 210,
    portX: 260,
    startY: 660,
    rowPitch: 14,
    groupGap: 8,
    tiePrefix: 'NT',
    portKind: 'BI',
    bus: true
  }
});
parts.push(...map.parts);
Object.assign(place, map.place);
wires.push(...map.wires);
ports.push(...map.ports);
portLayout.push(...map.rows);

parts.forEach((p) => { /* every part joins the block below */ });
const design = {
  name: 'esp32s3-audio',
  schematic: 'Schematic1',
  sheetName: 'MCU',
  blocks: [
    { title: 'MCU CORE', parts: parts.map((p) => p.id) }
  ],
  frame: { titleBlock: true },
  powers: { MCU_3V3: 'up', GND: 'down' },
  parts,
  pcb: false,
  sch: { place, wires, flags, ports }
};

fs.writeFileSync(outFile, `${JSON.stringify(design, null, 2)}\n`, 'utf8');
fs.writeFileSync(path.join(__dirname, 'port-layout.json'), `${JSON.stringify(portLayout, null, 2)}\n`, 'utf8');
console.log(`wrote ${outFile} (${parts.length} parts, ${wires.length} wire objects, ${flags.length} flags, ${ports.length} ports, ${map.parts.length} shorts)`);
