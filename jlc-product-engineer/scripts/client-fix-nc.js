// Mark leftover NC pins no-connect inside a running EasyEDA Pro client.
// Run through the easyeda-eprj3 bridge:
//   node <eprj3>/scripts/eda.js run --dir <project> --file scripts/client-fix-nc.js \
//        --args '{"refs":["D8.2"]}' --save
//
// Why this exists: the builder marks NC pins automatically, but the client
// skips some pins whose library type is output (e.g. WS2812B DOUT on the last
// LED). The schematic DRC then reports CHECKFLOATPIN. This pass applies the
// same `noConnected` flag through the supported client API.
const refs = (typeof __args !== 'undefined' && __args && Array.isArray(__args.refs)) ? __args.refs : [];
const wanted = new Map();
for (const item of refs) {
  const m = /^([^.]+)\.(.+)$/.exec(String(item));
  if (!m) continue;
  if (!wanted.has(m[1])) wanted.set(m[1], []);
  wanted.get(m[1]).push(m[2]);
}
const out = { requested: refs, fixed: [], missing: [] };
if (!wanted.size) return out;
const pages = await pagesOf();
for (const page of pages) {
  if (!page || !page.uuid) continue;
  await eda.dmt_EditorControl.openDocument(page.uuid);
  await new Promise((r) => setTimeout(r, 1200));
  let comps = [];
  for (let i = 0; i < 15 && !comps.length; i += 1) {
    try { comps = await eda.sch_PrimitiveComponent.getAll(); } catch (e) { comps = []; }
    if (!comps.length) await new Promise((r) => setTimeout(r, 500));
  }
  let changed = false;
  for (const c of comps) {
    const des = String(c.getState_Designator ? c.getState_Designator() : (c.designator || ''));
    if (!wanted.has(des)) continue;
    const id = c.getState_PrimitiveId ? c.getState_PrimitiveId() : c.primitiveId;
    let pins = [];
    for (let i = 0; i < 10; i += 1) {
      try { pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id); } catch (e) { pins = []; }
      if (pins.length) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    for (const num of wanted.get(des)) {
      const p = (pins || []).find((x) => String(x.pinNumber) === String(num));
      if (!p || !p.primitiveId) { out.missing.push(`${des}.${num}`); continue; }
      await eda.sch_PrimitivePin.modify(p.primitiveId, { noConnected: true });
      await new Promise((r) => setTimeout(r, 300));
      out.fixed.push(`${des}.${num}`);
      changed = true;
    }
  }
  if (changed) {
    try { await eda.sch_Document.save(); } catch (e) { out.saveError = String(e && e.message || e); }
  }
}
return out;
