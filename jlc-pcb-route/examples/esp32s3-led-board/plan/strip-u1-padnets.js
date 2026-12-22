// Remove only the U1 footprint thermal-via PAD_NET entries (netcheck treats them
// as pads without nets). The 12 physical vias stay in the footprint so the
// vendor thermal-via pattern is preserved; client DRC already shows Netlist OK.
// Run this AFTER build + pours + client saves (a client re-save may re-add them).
const fs = require('fs');
const os = require('os');
const path = require('path');
const file = process.argv[2] || 'project/pcb/PCB1.epcb2';
const eprj3Root = process.env.JLC_EPRJ3_SKILL || process.env.EASYEDA_EPRJ3_SKILL
  || path.join(os.homedir(), '.dsh', 'skills', 'easyeda-eprj3');
const E = require(path.join(eprj3Root, 'scripts', 'lib', 'eprj3.js'));
const lines = E.readLines(file);
const docs = []; let cur = null;
for (const l of lines) { if (E.isDocHeadLine(l)) { const r = E.parseRecord(l); cur = { t: r && r.body && r.body.docType, u: r && r.body && r.body.uuid, recs: [] }; docs.push(cur); } else if (cur) { const r = E.parseRecord(l); if (r) cur.recs.push(r); } }
const main = docs.find(d => d.t === 'PCB');
const refs = new Map(); for (const r of main.recs) if (r.type === 'ATTR' && r.body && r.body.key === 'Designator') refs.set(r.body.parentId, r.body.value);
const u1 = main.recs.find(r => r.type === 'COMPONENT' && refs.get(r.id) === 'U1');
const fpAttr = main.recs.find(r => r.type === 'ATTR' && r.body && r.body.key === 'Footprint' && r.body.parentId === u1.id);
const fdoc = docs.find(d => d.u === fpAttr.body.value);
const viaIds = new Set(fdoc.recs.filter(r => r.type === 'VIA').map(r => r.id));
let removed = 0; let curU = null; const out = [];
for (const l of lines) {
  if (E.isDocHeadLine(l)) { const r = E.parseRecord(l); curU = r && r.body && r.body.uuid; out.push(l); continue; }
  const r = E.parseRecord(l);
  if (r && curU === main.u && r.type === 'PAD_NET') {
    let p = null; try { p = JSON.parse(r.id); } catch (e) {}
    if (p && p[0] === 'PAD_NET' && p[1] === u1.id && viaIds.has(p[2])) { removed++; continue; }
  }
  out.push(l);
}
E.writeLines(file, out);
console.log(JSON.stringify({ file, removedPadNets: removed, u1ThermalViasKept: viaIds.size }));
