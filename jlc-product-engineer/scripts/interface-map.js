#!/usr/bin/env node
'use strict';

/**
 * Generate reusable interface-map design fragments from a board-agnostic map.
 *
 *   node scripts/interface-map.js --spec interface-map.json [--out fragment.json]
 *
 * Input spec: { groups: [{name, rows: [{sourceNet, targetNet, tied?}]}], geometry: {...} }
 * Output:     { rows, parts, place, wires, ports, bounds, geometry }
 *             - merge parts/place/wires/ports into design.json
 *             - save rows as layout JSON for `pke postprocess` / interfaceMap
 *             - the generic helper works for any net names, groups and row count
 */

const path = require('node:path');
const { readJson, writeJson, parseArgs, printHelp } = require('./lib/util');
const { layoutInterfaceMap } = require('./lib/interface-map');

const SCHEMA = [
  { name: 'spec', hasValue: true },
  { name: 'out', hasValue: true },
  { name: 'help', alias: ['h'] }
];

const HELP = [
  'node scripts/interface-map.js --spec <interface-map.json> [--out <fragment.json>]',
  '',
  'Generate generic SHORT-net-tie interface-map fragments:',
  '  rows, parts (placeholder NT* raw diamonds), place, wires, ports, bounds',
  '',
  'Spec: { "groups": [{ "name": "CTRL", "rows": [{ "sourceNet": "MCU_IO0", "targetNet": "PWR_EN" }] }],',
  '        "geometry": { "wireStartX": 150, "tieX": 210, "portX": 260, "startY": 660,',
  '                      "rowPitch": 14, "groupGap": 8, "tiePrefix": "NT", "bus": true } }',
  '',
  'Rows with "tied": false expose targetNet directly (no SHORT). Repeated sourceNet',
  'rows in one group automatically get a vertical bus.  Board/MCU-agnostic.'
];

function main(argv) {
  if (!argv.length || argv[0] === '-h' || argv[0] === '--help') {
    printHelp(HELP[0], HELP.slice(1));
    return;
  }
  const args = parseArgs(argv, SCHEMA);
  if (args.help) { printHelp(HELP[0], HELP.slice(1)); return; }
  if (!args.spec) throw new Error('missing --spec <interface-map.json>');
  const specFile = path.resolve(args.spec);
  const spec = readJson(specFile);
  const fragment = layoutInterfaceMap(spec);
  if (args.out) {
    const outFile = path.resolve(args.out);
    writeJson(outFile, fragment);
    process.stdout.write(`wrote ${outFile} (${fragment.rows.length} row(s), ${fragment.parts.length} net tie(s))\n`);
  } else {
    process.stdout.write(`${JSON.stringify(fragment, null, 2)}\n`);
  }
}

try { main(process.argv.slice(2)); } catch (err) {
  process.stderr.write(`${err && err.message ? err.message : String(err)}\n`);
  process.exitCode = 1;
}

module.exports = { main };
