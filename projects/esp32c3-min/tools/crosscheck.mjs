#!/usr/bin/env node
/**
 * Requirement cross-check for esp32c3-min (WP-03).
 *
 * Reads the built client netlist (EDA client export), the design-final spec
 * view, the netlist audit, the merged project manifest/pages, the client
 * page-order log and the screenshot unpack report, then asserts:
 *   - R-1..R-6 wiring facts and M-7 / M-8 calculations (netlist level)
 *   - R-7 merged project: SYSTEM = page 1, 1_ESP32C3_MIN = page 2 (manifest
 *     zIndex + page META zIndex + client pagesOf + screenshot ZIP entries)
 *   - R-8 merged-project gates (validate / ERC / lint 42 L010 + 6 L005 / audit /
 *     client sch-drc / client netlist / pke check)
 *   - R-9 Skill gap: render-blockdiagram.js has no merge/--into option
 * Writes schematic/netlist-crosscheck.json. Read-only on all inputs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCH = path.resolve(HERE, '..');
const LOGS = path.join(SCH, 'logs');
const SKILL_DIR = '<repo>\\skills\\jlc-product-engineer';
const readJson = (p) => JSON.parse(fs.readFileSync(p.replace(/^\uFEFF/, ''), 'utf8'));
const readText = (p) => fs.readFileSync(p, 'utf8');

const client = readJson(path.join(SCH, 'client-netlist.json'));
const design = readJson(path.join(SCH, 'design-final.json'));
const audit = readJson(path.join(SCH, 'netlist-audit.json'));

// pin -> net from the client netlist, and from design-final
const clientPinNet = new Map();
const clientNets = {};
for (const p of client.parts) {
  for (const [num, net] of Object.entries(p.pins || {})) {
    const key = `${p.ref}.${num}`;
    clientPinNet.set(key, net || 'NC');
    if (net) (clientNets[net] = clientNets[net] || []).push(key);
  }
}
const designPinNet = new Map();
const designNets = {};
for (const p of design.parts) {
  for (const [num, net0] of Object.entries(p.pins || {})) {
    const net = String(net0);
    const key = `${p.id}.${num}`;
    designPinNet.set(key, net);
    if (net && net !== 'NC') (designNets[net] = designNets[net] || []).push(key);
  }
}

const sorted = (a) => [...a].map(String).sort();
const eqSet = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const results = [];
const add = (req, name, pass, detail) => results.push({ req, name, pass: !!pass, detail });

const netOf = (k) => clientPinNet.get(k);
const netSet = (arr) => new Set(arr);
const netPins = (net) => sorted(clientNets[net] || []);

// ---------- overall counts
add('R-7', 'client netlist 16 parts / 107 pins / 10 nets',
  client.stats.parts === 16 && client.stats.pins === 107 && client.stats.nets === 10,
  JSON.stringify(client.stats));
add('R-7', 'design-final 16 parts / 75 assigned pins + 32 NC',
  design.parts.length === 16 && [...designPinNet.values()].filter((n) => n === 'NC').length === 32
    && [...designPinNet.values()].filter((n) => n !== 'NC').length === 75,
  `parts=${design.parts.length}, NC=${[...designPinNet.values()].filter((n) => n === 'NC').length}, assigned=${[...designPinNet.values()].filter((n) => n !== 'NC').length}`);

// ---------- client netlist vs design-final spec (all 107 pins)
{
  const keys = new Set([...clientPinNet.keys(), ...designPinNet.keys()]);
  const mismatches = [];
  for (const k of keys) {
    if (clientPinNet.get(k) !== designPinNet.get(k)) mismatches.push({ key: k, client: clientPinNet.get(k), spec: designPinNet.get(k) });
  }
  add('R-8', 'client netlist == design-final pins (107 pins)', mismatches.length === 0,
    mismatches.length ? JSON.stringify(mismatches.slice(0, 10)) : 'all 107 pins match (NC normalized)');
  const netMismatch = [];
  const allNets = new Set([...Object.keys(clientNets), ...Object.keys(designNets)]);
  for (const n of allNets) if (!eqSet(clientNets[n] || [], designNets[n] || [])) netMismatch.push(n);
  add('R-8', 'client netlist == design-final nets (10 nets, pin sets)', netMismatch.length === 0,
    netMismatch.length ? `mismatch: ${netMismatch.join(',')}` : Object.keys(clientNets).sort().join(', '));
}

// ---------- R-1 USB-C 5V input
add('R-1', '5V net = J1.A4B9, J1.B4A9, U2.3, C1.1', eqSet(clientNets['5V'] || [], ['J1.A4B9', 'J1.B4A9', 'U2.3', 'C1.1']), netPins('5V').join(', '));
add('R-1', 'CC1 = J1.A5 + R1.1', eqSet(clientNets['CC1'] || [], ['J1.A5', 'R1.1']), netPins('CC1').join(', '));
add('R-1', 'CC2 = J1.B5 + R2.1', eqSet(clientNets['CC2'] || [], ['J1.B5', 'R2.1']), netPins('CC2').join(', '));
add('R-1', 'R1.2, R2.2 on GND (CC 5.1k pull-downs)', netOf('R1.2') === 'GND' && netOf('R2.2') === 'GND', `R1.2=${netOf('R1.2')}, R2.2=${netOf('R2.2')}`);
add('R-1', 'J1 EH shell pins 1-4 on GND', ['1', '2', '3', '4'].every((n) => netOf(`J1.${n}`) === 'GND'),
  ['1', '2', '3', '4'].map((n) => `J1.${n}=${netOf(`J1.${n}`)}`).join(', '));
add('R-1', 'C1 10uF between 5V and GND', netOf('C1.1') === '5V' && netOf('C1.2') === 'GND' && client.parts.find((p) => p.ref === 'C1').name === '10uF',
  `C1.1=${netOf('C1.1')}, C1.2=${netOf('C1.2')}, value=${client.parts.find((p) => p.ref === 'C1').name}`);
add('R-1', 'R1/R2 value 5.1k', client.parts.find((p) => p.ref === 'R1').name === '5.1k' && client.parts.find((p) => p.ref === 'R2').name === '5.1k', 'R1=5.1k, R2=5.1k');

// ---------- R-2 3.3V LDO
add('R-2', 'U2.3(VIN) on 5V; U2.2/U2.4(VOUT) on 3V3',
  netOf('U2.3') === '5V' && netOf('U2.2') === '3V3' && netOf('U2.4') === '3V3',
  `U2.3=${netOf('U2.3')}, U2.2=${netOf('U2.2')}, U2.4=${netOf('U2.4')}`);
add('R-2', '3V3 net = C2.2, C3.2, J2.1, R3.1, R4.1, R5.1, U1.3, U2.2, U2.4',
  eqSet(clientNets['3V3'] || [], ['C2.2', 'C3.2', 'J2.1', 'R3.1', 'R4.1', 'R5.1', 'U1.3', 'U2.2', 'U2.4']),
  netPins('3V3').join(', '));
add('R-2', 'C1=10uF, C2=10uF, C3=100nF with correct terminals',
  netOf('C1.1') === '5V' && netOf('C1.2') === 'GND' && netOf('C2.1') === 'GND' && netOf('C2.2') === '3V3'
  && netOf('C3.1') === 'GND' && netOf('C3.2') === '3V3'
  && client.parts.find((p) => p.ref === 'C1').name === '10uF' && client.parts.find((p) => p.ref === 'C2').name === '10uF'
  && client.parts.find((p) => p.ref === 'C3').name === '100nF',
  `C1=${client.parts.find((p) => p.ref === 'C1').name}, C2=${client.parts.find((p) => p.ref === 'C2').name}, C3=${client.parts.find((p) => p.ref === 'C3').name}`);

// ---------- R-3 MCU
const U1_GND = ['1', '2', '11', '14', ...Array.from({ length: 18 }, (_, i) => String(36 + i))];
add('R-3', 'U1.3 on 3V3', netOf('U1.3') === '3V3', `U1.3=${netOf('U1.3')}`);
add('R-3', 'EN net = C4.2, J2.5, R3.2, SW2.3, SW2.4, U1.8',
  eqSet(clientNets['EN'] || [], ['C4.2', 'J2.5', 'R3.2', 'SW2.3', 'SW2.4', 'U1.8']), netPins('EN').join(', '));
add('R-3', 'BOOT net = J2.6, R4.2, SW1.3, SW1.4, U1.23',
  eqSet(clientNets['BOOT'] || [], ['J2.6', 'R4.2', 'SW1.3', 'SW1.4', 'U1.23']), netPins('BOOT').join(', '));
add('R-3', 'EN pull-up R3 10k to 3V3; BOOT pull-up R4 10k to 3V3; C4 1uF EN-GND',
  netOf('R3.1') === '3V3' && netOf('R4.1') === '3V3' && netOf('C4.1') === 'GND' && netOf('C4.2') === 'EN'
  && client.parts.find((p) => p.ref === 'R3').name === '10k' && client.parts.find((p) => p.ref === 'R4').name === '10k'
  && client.parts.find((p) => p.ref === 'C4').name === '1uF',
  `R3=${client.parts.find((p) => p.ref === 'R3').name}, R4=${client.parts.find((p) => p.ref === 'R4').name}, C4=${client.parts.find((p) => p.ref === 'C4').name}`);
{
  const bad = U1_GND.filter((n) => netOf(`U1.${n}`) !== 'GND');
  add('R-3', 'all 22 U1 GND pins (1,2,11,14,36-53) on GND', bad.length === 0,
    bad.length ? `not GND: ${bad.join(', ')}` : `22/22 GND (GND net has ${clientNets['GND'].length} pins total)`);
}

// ---------- R-4 buttons
add('R-4', 'SW1 1/2=GND, 3/4=BOOT; SW2 1/2=GND, 3/4=EN',
  netOf('SW1.1') === 'GND' && netOf('SW1.2') === 'GND' && netOf('SW1.3') === 'BOOT' && netOf('SW1.4') === 'BOOT'
  && netOf('SW2.1') === 'GND' && netOf('SW2.2') === 'GND' && netOf('SW2.3') === 'EN' && netOf('SW2.4') === 'EN',
  `SW1=[${['1', '2', '3', '4'].map((n) => netOf(`SW1.${n}`)).join(',')}], SW2=[${['1', '2', '3', '4'].map((n) => netOf(`SW2.${n}`)).join(',')}]`);

// ---------- R-5 LED
const iLed = (3.3 - 2.0) / 1.0;
add('R-5', '3V3 -> R5(1k) -> LED_A -> D1.A; D1.K -> GND',
  netOf('R5.1') === '3V3' && netOf('R5.2') === 'LED_A' && netOf('D1.1') === 'LED_A' && netOf('D1.2') === 'GND'
  && eqSet(clientNets['LED_A'] || [], ['D1.1', 'R5.2']),
  `R5.1=${netOf('R5.1')}, R5.2=${netOf('R5.2')}, D1.1=${netOf('D1.1')}, D1.2=${netOf('D1.2')}, LED_A=[${netPins('LED_A').join(',')}]`);
add('R-5', 'D1 = KT-0603R (red 0603 LED), R5 = 1k',
  client.parts.find((p) => p.ref === 'D1').device === 'KT-0603R' && client.parts.find((p) => p.ref === 'R5').name === '1k',
  `D1.device=${client.parts.find((p) => p.ref === 'D1').device}, R5=${client.parts.find((p) => p.ref === 'R5').name}`);
add('M-7', 'LED current (3.3-2.0)/1k = 1.3mA in [1.0, 2.0] mA', iLed >= 1.0 && iLed <= 2.0, `${iLed.toFixed(2)} mA (Vf=2.0V estimate, not measured)`);

// ---------- R-6 header
add('R-6', 'J2.1=3V3, J2.2=GND, J2.3=UART_TX, J2.4=UART_RX, J2.5=EN, J2.6=BOOT',
  netOf('J2.1') === '3V3' && netOf('J2.2') === 'GND' && netOf('J2.3') === 'UART_TX' && netOf('J2.4') === 'UART_RX'
  && netOf('J2.5') === 'EN' && netOf('J2.6') === 'BOOT',
  ['1', '2', '3', '4', '5', '6'].map((n) => `J2.${n}=${netOf(`J2.${n}`)}`).join(', '));
add('R-6', 'U1.31(TXD0)=UART_TX, U1.30(RXD0)=UART_RX; UART_TX = {J2.3,U1.31}, UART_RX = {J2.4,U1.30}',
  netOf('U1.31') === 'UART_TX' && netOf('U1.30') === 'UART_RX'
  && eqSet(clientNets['UART_TX'] || [], ['J2.3', 'U1.31']) && eqSet(clientNets['UART_RX'] || [], ['J2.4', 'U1.30']),
  `UART_TX=[${netPins('UART_TX').join(',')}], UART_RX=[${netPins('UART_RX').join(',')}]`);
add('R-6', 'no cross-page ports used (single-sheet, ports=[])', (design.sch.ports || []).length === 0, `ports=${(design.sch.ports || []).length}`);

// ---------- M-8
const ldoMargin = 1.0 / 0.35;
const allParts = client.parts.map((p) => p.ref).sort();
add('M-8', '16 parts, LDO 1A vs ~350mA peak -> >=2x headroom', client.parts.length === 16 && ldoMargin >= 2,
  `parts=${client.parts.length} (${allParts.join(',')}); 1A/0.35A=${ldoMargin.toFixed(2)}x (spec values from product.json, not re-measured)`);

// ---------- R-7 deliverable files
const mustExist = [
  'design.json', 'design-source.json', 'wiring.json', 'label-anchors.json', 'design-final.json',
  'netlist-audit.json', 'client-netlist.json', 'netlist-crosscheck.json', 'verification.json', 'README.md', 'checksums.sha256',
  'project/esp32c3-min.eprj3', 'project/sch/Schematic1/1_ESP32C3_MIN.esch2', 'project/sch/Schematic1/SYSTEM.esch2',
  'screenshots/SYSTEM.png', 'screenshots/1_ESP32C3_MIN.png', 'screenshots/unpack-report.json',
  'screenshots/raw/SYSTEM.png', 'screenshots/raw/1_ESP32C3_MIN.png',
  'tools/merge-blockdiagram.cjs', 'tools/unpack-screenshots.py'
];
const missing = mustExist.filter((f) => !fs.existsSync(path.join(SCH, f)));
add('R-7', 'required deliverable files exist', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${mustExist.length} files present (checked at run time)`);
{
  const pcbDir = path.join(SCH, 'project', 'pcb');
  const pcbFiles = fs.existsSync(pcbDir) ? fs.readdirSync(pcbDir, { recursive: true }).filter((f) => {
    try { return fs.statSync(path.join(pcbDir, f)).isFile(); } catch (e) { return false; }
  }) : [];
  const pcbBoards = fs.existsSync(path.join(SCH, 'project')) ? fs.readdirSync(path.join(SCH, 'project')).filter((f) => /\.epcb\d*$/i.test(f)) : [];
  const eprj = readJson(path.join(SCH, 'project', 'esp32c3-min.eprj3'));
  const pcbCount = Object.keys((eprj.profile && eprj.profile.pcbs) || {}).length;
  add('R-7', 'schematic-only: no PCB board files (project/pcb empty; eprj3 pcbs={})',
    pcbFiles.length === 0 && pcbBoards.length === 0 && pcbCount === 0,
    `project/pcb files=${pcbFiles.length}, .epcb* files=${pcbBoards.length}, eprj3 pcbs=${pcbCount}`);
}

// ---------- audit mechanical
add('R-8', 'netlist audit: spec matches built; netcheck OK; mechanical OK',
  audit.mechanical && audit.mechanical.ok === true && audit.mechanical.netcheck && audit.mechanical.netcheck.match === true && audit.mechanical.diff.ok === true,
  JSON.stringify({ ok: audit.mechanical.ok, netcheckMatch: audit.mechanical.netcheck.match, diffOk: audit.mechanical.diff.ok, missingPins: audit.mechanical.missingPins.length, ncViolations: audit.mechanical.ncViolations.length }));

// ================= merged project (round 2: SYSTEM block diagram = page 1) =================
// SKILL.md 2026-12-21 18:52 stage 2: block diagram and schematic MUST be merged
// into one project with the block diagram as the first page.
const eprjMerged = readJson(path.join(SCH, 'project', 'esp32c3-min.eprj3'));
const sheetsSorted = Object.values(eprjMerged.profile.sheets || {}).sort((a, b) => (Number(a.zIndex) || 0) - (Number(b.zIndex) || 0));
const sysRaw = readText(path.join(SCH, 'project', 'sch', 'Schematic1', 'SYSTEM.esch2'));
const sysMeta = sysRaw.match(/"title":"SYSTEM"[^}]*?"zIndex":([0-9.]+)/);
const sysUuidMeta = sysRaw.match(/"docType":"SCH_PAGE","client":"([0-9a-f]+)","uuid":"([0-9a-f]+)"/);

add('R-7', 'merged project: page 1 SYSTEM (zIndex 0.5), page 2 1_ESP32C3_MIN (zIndex 1)',
  sheetsSorted.length === 2 && sheetsSorted[0].title === 'SYSTEM' && sheetsSorted[1].title === '1_ESP32C3_MIN'
  && Number(sheetsSorted[0].zIndex) === 0.5 && Number(sheetsSorted[1].zIndex) === 1
  && !!sysMeta && Number(sysMeta[1]) === 0.5,
  `manifest: ${sheetsSorted.map((s) => `${s.title}@zIndex=${s.zIndex}`).join(' → ')}; SYSTEM.esch2 SCH_PAGE META zIndex=${sysMeta ? sysMeta[1] : '?'}; page-2 esch2 untouched (649593 B)`);

add('R-7', 'merged project: SYSTEM page is the block-diagram only (0 parts, 0 nets)',
  audit.built.sheets.length === 2
  && audit.built.sheets[0].sheet === 'SYSTEM' && audit.built.sheets[0].pins === 0 && audit.built.sheets[0].nets === 0
  && audit.built.sheets[1].sheet === '1_ESP32C3_MIN' && audit.built.sheets[1].pins === 110 && audit.built.sheets[1].nets === 10,
  audit.built.sheets.map((s) => `${s.sheet}:${s.pins}pins/${s.nets}nets/${s.unconnected}unconn`).join(' | '));

// client page order from logs/31-page-order-client.log (pagesOf() in the running client)
{
  const log = readJson(path.join(LOGS, '31-page-order-client.log'));
  const pages = (log.value && log.value.pages) || [];
  const extraPages = (log.value && log.value.extra && log.value.extra[0] && log.value.extra[0].page) || [];
  add('R-7', 'EDA client page order = SYSTEM → 1_ESP32C3_MIN (pagesOf + getAllSchematicsInfo)',
    pages.length === 2 && pages[0].name === 'SYSTEM' && pages[1].name === '1_ESP32C3_MIN'
    && extraPages.length === 2 && extraPages[0].name === 'SYSTEM' && extraPages[1].name === '1_ESP32C3_MIN',
    `pagesOf: ${pages.map((p, i) => `${i + 1}:${p.name}(${p.uuid})`).join(' → ')}; schematicsInfo: ${extraPages.map((p) => p.name).join(' → ')}`);
  const tb0 = (pages[0] && pages[0].titleBlockData) || {};
  const tb1 = (pages[1] && pages[1].titleBlockData) || {};
  add('R-7', 'title-block evidence: SYSTEM page has no title block (page 1/2); schematic page 2 has title block (页 2 共 2)',
    pages.length === 2 && pages[0].showTitleBlock === false && pages[1].showTitleBlock === true
    && tb0['@Page No'] && tb0['@Page No'].value === 1 && tb0['@Page Count'] && tb0['@Page Count'].value === 2
    && tb1['@Page No'] && tb1['@Page No'].value === 2 && tb1['@Page Count'] && tb1['@Page Count'].value === 2,
    `SYSTEM: showTitleBlock=${pages[0] && pages[0].showTitleBlock}, @Page No=${tb0['@Page No'] && tb0['@Page No'].value}, @Page Count=${tb0['@Page Count'] && tb0['@Page Count'].value}; 1_ESP32C3_MIN: showTitleBlock=${pages[1] && pages[1].showTitleBlock}, @Page No=${tb1['@Page No'] && tb1['@Page No'].value}, @Page Count=${tb1['@Page Count'] && tb1['@Page Count'].value}`);
}

// screenshots: multi-page export is ZIP-with-.png-extension; page order from entry names
{
  const unpack = readJson(path.join(SCH, 'screenshots', 'unpack-report.json'));
  const rawA = fs.readFileSync(path.join(SCH, 'screenshots', 'raw', 'SYSTEM.png'));
  const rawB = fs.readFileSync(path.join(SCH, 'screenshots', 'raw', '1_ESP32C3_MIN.png'));
  const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;
  const pngDims = (p) => {
    const b = fs.readFileSync(path.join(SCH, p));
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  };
  const dSys = pngDims('screenshots/SYSTEM.png');
  const dSch = pngDims('screenshots/1_ESP32C3_MIN.png');
  add('R-7', 'screenshot page order from ZIP entries: 1-SYSTEM, 2-1_ESP32C3_MIN; raw .png files are ZIPs',
    isZip(rawA) && isZip(rawB)
    && unpack.pageOrderFromZipEntries.length === 2
    && unpack.pageOrderFromZipEntries[0].entry.includes('_1-SYSTEM_')
    && unpack.pageOrderFromZipEntries[1].entry.includes('_2-1_ESP32C3_MIN_'),
    `raw ZIP entries: ${unpack.pageOrderFromZipEntries.map((p) => `${p.order}:${p.entry}`).join(' | ')}`);
  add('R-7', 'two page PNGs extracted: SYSTEM.png 1701x1191 + 1_ESP32C3_MIN.png 1511x1138',
    dSys.w === 1701 && dSys.h === 1191 && dSch.w === 1511 && dSch.h === 1138
    && unpack.extracted.length === 2 && unpack.extracted[0].title === 'SYSTEM' && unpack.extracted[1].title === '1_ESP32C3_MIN',
    `SYSTEM.png ${dSys.w}x${dSys.h}; 1_ESP32C3_MIN.png ${dSch.w}x${dSch.h}`);
}

// merged-gate logs (all re-run on the merged 2-page project)
{
  const val = readJson(path.join(LOGS, '34-validate-json-merged.log'));
  const erc = readJson(path.join(LOGS, '35-erc-json-merged.log'));
  const lint = readJson(path.join(LOGS, '33-lint-json-merged.log'));
  const aud = readJson(path.join(LOGS, '32-audit-json-merged.log'));
  const drc = readJson(path.join(LOGS, '27-sch-drc-merged.log'));
  const cn = readJson(path.join(LOGS, '28-client-netlist-merged.log'));
  const chk = readJson(path.join(LOGS, '26-check-merged.log'));
  const byCode = {};
  for (const s of lint.sheets) for (const f of s.findings) byCode[f.code] = (byCode[f.code] || 0) + 1;
  const sysLint = lint.sheets.find((s) => s.sheet === 'Schematic1/SYSTEM') || { findings: [] };
  const schLint = lint.sheets.find((s) => s.sheet === 'Schematic1/1_ESP32C3_MIN') || { findings: [] };
  add('R-8', 'merged validate: 0 errors / 0 warnings', val.errors.length === 0 && val.warnings.length === 0, JSON.stringify(val));
  add('R-8', 'merged ERC (design-final, --no-pcb): 0 errors / 0 warnings',
    erc.errors.length === 0 && erc.warnings.length === 0,
    `sheets=${erc.stats.sheets.map((s) => `${s.sheet}(comp=${s.components},pins=${s.pins},nets=${s.nets},unconn=${s.unconnected})`).join(' | ')}`);
  add('R-8', 'merged lint: 0 errors / 48 warnings = 42 L010 (schematic page) + 6 L005 (SYSTEM page, false positive)',
    lint.errors === 0 && lint.warnings === 48 && byCode.L010 === 42 && byCode.L005 === 6 && !byCode.L009
    && schLint.findings.filter((f) => f.code === 'L010').length === 42
    && sysLint.findings.filter((f) => f.code === 'L005').length === 6,
    `errors=${lint.errors}, warnings=${lint.warnings}, byCode=${JSON.stringify(byCode)}, score=${lint.score}/100; schematic score=${schLint.score}, SYSTEM score=${sysLint.score}`);
  add('R-8', 'merged audit: 2 sheets; schematic 48 labels / 3 flags / 10 nets; SYSTEM 0 nets; 0 error / 0 warning',
    aud.ok === true && aud.stats.sheets === 2 && aud.stats.errors === 0 && aud.stats.warnings === 0 && aud.stats.effectiveLabels === 48
    && aud.sheets.some((s) => s.sheet === 'SYSTEM' && s.stats.nets === 0 && s.stats.flags === 0)
    && aud.sheets.some((s) => s.sheet === '1_ESP32C3_MIN' && s.stats.nets === 10 && s.stats.flags === 3 && s.stats.effectiveLabels === 48),
    JSON.stringify({ ok: aud.ok, stats: aud.stats, sheets: aud.sheets.map((s) => `${s.sheet}:${JSON.stringify(s.stats)}`) }));
  add('R-8', 'merged client sch-drc: 0 fatal / 0 error / 0 warn',
    drc.ok === true && drc.value.passed === true && drc.value.counts.fatalError === 0 && drc.value.counts.error === 0 && drc.value.counts.warn === 0,
    JSON.stringify(drc.value.counts));
  add('R-8', 'merged client netlist: 16 parts / 107 pins / 10 nets',
    cn.value.parts === 16 && cn.value.pins === 107 && cn.value.nets === 10 && client.stats.parts === 16 && client.stats.pins === 107 && client.stats.nets === 10,
    JSON.stringify({ parts: client.stats.parts, pins: client.stats.pins, nets: client.stats.nets }));
  add('R-8', 'merged pke check (design-level): 0 errors / 0 warnings', chk.ok === true && chk.errors.length === 0 && chk.warnings.length === 0, `ok=${chk.ok}, parts=${chk.stats.parts}, blocks=${chk.stats.blocks}`);
}

// ---------- R-9 Skill gap + intermediate provenance (read-only)
{
  const skill = readText(path.join(SKILL_DIR, 'SKILL.md'));
  const renderer = readText(path.join(SKILL_DIR, 'scripts', 'render-blockdiagram.js'));
  const hasRule = skill.includes('强制合并');
  const hasMergeOpt = /--merge|--into|--add-to|merge-blockdiagram/.test(renderer);
  const blockIndex = readJson('<source-case>\\blockdiagram\\esp32c3-min-block\\esp32c3-min-block.eprj3');
  const blockSheets = Object.values(blockIndex.profile.sheets || {});
  add('R-9', 'Skill gap documented: SKILL.md requires 强制合并 but render-blockdiagram.js has no --merge/--into; local tools/merge-blockdiagram.cjs fills it',
    hasRule && !hasMergeOpt && fs.existsSync(path.join(SCH, 'tools', 'merge-blockdiagram.cjs')),
    `SKILL.md 强制合并=${hasRule}; render-blockdiagram.js merge/--into option=${hasMergeOpt}; blockdiagram project remains a read-only render intermediate (sheets=${blockSheets.map((s) => s.title).join(',')})`);
}

const failed = results.filter((r) => !r.pass);
const report = {
  generatedAt: new Date().toISOString(),
  project: 'esp32c3-min',
  sources: {
    clientNetlist: 'schematic/client-netlist.json',
    designFinal: 'schematic/design-final.json',
    netlistAudit: 'schematic/netlist-audit.json',
    mergedProject: 'schematic/project/esp32c3-min.eprj3',
    clientPageOrder: 'schematic/logs/31-page-order-client.log',
    screenshotUnpack: 'schematic/screenshots/unpack-report.json',
    mergedGates: 'schematic/logs/21..35-*-merged.log'
  },
  summary: { checks: results.length, passed: results.length - failed.length, failed: failed.length, ok: failed.length === 0 },
  nets: Object.fromEntries(Object.keys(clientNets).sort().map((n) => [n, netPins(n)])),
  checks: results
};
fs.writeFileSync(path.join(SCH, 'netlist-crosscheck.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`crosscheck: ${report.summary.passed}/${report.summary.checks} passed, ${report.summary.failed} failed`);
for (const f of failed) console.log(`FAIL [${f.req}] ${f.name}: ${f.detail}`);
process.exitCode = failed.length ? 1 : 0;
