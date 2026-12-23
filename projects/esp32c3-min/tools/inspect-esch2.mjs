// Read-only helper: parse the built sheet (.esch2) and report real on-sheet
// text/wire geometry for visual QA (J1 labels vs pin numbers, SW designators,
// D1 texts, U1 labels). Usage: node tools/inspect-esch2.mjs [--ref J1,SW1,U1,D1]
import fs from 'node:fs';

const file = '<source-case>\\schematic\\project\\sch\\Schematic1\\1_ESP32C3_MIN.esch2';
const raw = fs.readFileSync(file, 'utf8');
const records = [];
for (const line of raw.split(/\r?\n/)) {
  const s = line.trim();
  if (!s) continue;
  const i = s.indexOf('||');
  if (i < 0) continue;
  try { records.push({ h: JSON.parse(s.slice(0, i)), b: JSON.parse(s.slice(i + 2).replace(/\|$/, '')) }); } catch (e) { /* skip */ }
}
const byId = new Map(records.map((r) => [r.h.id, r]));
const refs = (process.argv.includes('--ref') ? process.argv[process.argv.indexOf('--ref') + 1] : 'J1,SW1,U1,D1').split(',');

// split into embedded documents
const docs = [];
let cur = null;
for (const r of records) {
  if (r.h.type === 'DOCHEAD') { cur = { head: r.b, recs: [] }; docs.push(cur); }
  else if (cur) cur.recs.push(r);
}
const docOf = (docType, uuid) => docs.find((d) => d.head.docType === docType && d.head.uuid === uuid);

// placed components + their attribute children
const comps = records.filter((r) => r.h.type === 'COMPONENT');
const compByRef = new Map();
for (const c of comps) {
  const mine = records.filter((r) => r.h.type === 'ATTR' && r.b.parentId === c.h.id);
  const des = mine.find((r) => r.b.key === 'Designator');
  const nm = mine.find((r) => r.b.key === 'Name');
  const sym = mine.find((r) => r.b.key === 'Symbol');
  const ref = des && des.b.value ? des.b.value : null;
  if (ref) compByRef.set(ref, {
    ref, x: c.b.x, y: c.b.y, rotation: c.b.rotation || 0, compId: c.h.id,
    des: des ? { x: des.b.x, y: des.b.y, align: des.b.align, value: des.b.value } : null,
    name: nm ? { x: nm.b.x, y: nm.b.y, align: nm.b.align, value: nm.b.value } : null,
    symUuid: sym ? sym.b.value : null
  });
}
function rot(x, y, a) {
  const r = ((a % 360) + 360) % 360;
  if (r === 0) return [x, y];
  if (r === 90) return [-y, x];
  if (r === 180) return [-x, -y];
  if (r === 270) return [y, -x];
  return [x, y];
}
// text box estimate used by clean-postprocess: width = max(8, len*5.8+4), h=10
function textBox(text, x, y, align) {
  const w = Math.max(8, String(text).length * 5.8 + 4);
  const h = 10;
  if (align && align.startsWith('RIGHT')) return { x1: x - w, x2: x, y1: y, y2: y + h };
  if (align && align.startsWith('LEFT')) return { x1: x, x2: x + w, y1: y, y2: y + h };
  return { x1: x - w / 2, x2: x + w / 2, y1: y - h / 2, y2: y + h / 2 };
}
const overlap = (a, b) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;

for (const ref of refs) {
  const c = compByRef.get(ref);
  if (!c) { console.log(`\n== ${ref}: NOT FOUND`); continue; }
  console.log(`\n== ${ref} @ (${c.x},${c.y}) rot=${c.rotation}`);
  console.log(`  Designator:`, JSON.stringify(c.des));
  console.log(`  Name:      `, JSON.stringify(c.name));
  const sd = docOf('SYMBOL', c.symUuid);
  if (!sd) { console.log('  (no embedded SYMBOL doc; uuid=' + c.symUuid + ')'); continue; }
  const pinTexts = [];
  const local = new Map(sd.recs.map((r) => [r.h.id, r]));
  for (const r of sd.recs) {
    if (r.h.type !== 'ATTR' || !r.b.parentId) continue;
    if (r.b.key !== 'Pin Number' && r.b.key !== 'Pin Name') continue;
    const parent = local.get(r.b.parentId);
    if (!parent || parent.h.type !== 'PIN') continue;
    const [rx, ry] = rot(r.b.x, r.b.y, c.rotation);
    pinTexts.push({ key: r.b.key, value: r.b.value, align: r.b.align, wx: +(c.x + rx).toFixed(1), wy: +(c.y + ry).toFixed(1), vis: r.b.valueVisible });
  }
  const pinNums = pinTexts.filter((t) => t.key === 'Pin Number');
  if (pinNums.length) {
    console.log('  pin-number text anchors (world, estimated, align):');
    for (const t of pinNums) console.log(`    ${t.value}: (${t.wx},${t.wy}) align=${t.align}`);
  }
  // list labels whose text box intersects the pin-number text boxes
  const labels = [];
  for (const r of records) {
    if (r.h.type !== 'ATTR' || r.b.key !== 'NET' || r.b.value == null || typeof r.b.x !== 'number') continue;
    labels.push({ value: r.b.value, x: r.b.x, y: r.b.y, vis: r.b.valueVisible, box: textBox(r.b.value, r.b.x, r.b.y, r.b.align) });
  }
  const hits = [];
  for (const t of pinNums) {
    const tb = textBox(t.value, t.wx, t.wy, t.align);
    for (const l of labels) if (overlap(tb, l.box)) hits.push({ pin: t.value, label: l.value, lbox: l.box, tbox: tb });
  }
  if (hits.length) {
    console.log('  !! label text boxes overlapping pin-number text boxes (model):');
    for (const h of hits) console.log(`    pin ${h.pin} @${JSON.stringify(h.tbox)} vs label ${h.label} @${JSON.stringify(h.lbox)}`);
  } else {
    console.log('  no label/pin-number text-box overlap (model).');
  }
}

// print selected NET label positions for J1 area
const j1labels = records.filter((r) => r.h.type === 'ATTR' && r.b.key === 'NET' && typeof r.b.x === 'number' && r.b.x < 260 && r.b.y > 740 && r.b.y < 890);
console.log('\n== J1-area NET label anchors');
for (const r of j1labels) console.log(`  ${r.b.value}: (${r.b.x},${r.b.y}) vis=${r.b.valueVisible} align=${r.b.align}`);
