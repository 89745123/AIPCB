const cur = await eda.pcb_Drc.getCurrentRuleConfiguration();
if (!cur || !cur.config) throw new Error('no rule config');
const c = cur.config;
const cz = c['Plane']['Copper Zone']['copperRegion'].form;
cz.singleLayerPadModel.data['1'].connectMode = 1;
cz.multiLayerPadModel.data['1'].connectMode = 1;
const vs = c['Physics']['Via Size']['viaSize'].form;
vs.viaOuterdiameterMin = 0.39;
vs.viaInnerdiameterMin = 0.24;
const ss = c['Spacing']['Safe Spacing']['copperThickness1oz'].tables['1'];
try { ss.content[5][1] = 0.04; } catch (e) {}
try { if (ss.content[1] && ss.content[1].length > 5) ss.content[1][5] = 0.04; } catch (e) {}
const overwritten = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(c);
await new Promise(r => setTimeout(r, 800));
const rects = [
  { x1: 20, y1: 20, x2: 3917, y2: 1850 },
  { x1: 1122, y1: 1840, x2: 3917, y2: 2145 },
  { x1: 20, y1: 1840, x2: 315, y2: 2145 },
];
const pours = [];
for (const r of rects) for (const layer of [1, 2]) {
  const poly = eda.pcb_MathPolygon.createPolygon(['R', r.x1, r.y2, r.x2 - r.x1, r.y2 - r.y1, 0, 0]);
  const p = await eda.pcb_PrimitivePour.create('GND', layer, poly, 'solid', false, 'GND pour', 5, 10, false);
  const id = p.getState_PrimitiveId();
  await new Promise(res => setTimeout(res, 800));
  const b = await eda.pcb_PrimitivePour.get(id);
  const poured = b && b.rebuildCopperRegion ? await b.rebuildCopperRegion() : null;
  pours.push({ layer, filled: !!poured });
}
await new Promise(r => setTimeout(r, 1200));
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 1200));
const gate = await eda.pcb_Drc.check(true, false, false);
const det = await eda.pcb_Drc.checkDetailed({ includeGroups: true });
const viol = det && det.violations || [];
const by = {};
for (const v of viol) { const k = v.errorType + '|' + v.ruleName; by[k] = (by[k] || 0) + 1; }
const nc = viol.filter(v => v.errorType === 'No Connection').map(v => ({ o: v.obj1Type, p: v.position && [+v.position.x.toFixed(0), +v.position.y.toFixed(0)] }));
const ss2 = viol.filter(v => v.errorType === 'Safe Spacing').map(v => ({ o1: v.obj1Type, o2: v.obj2Type, p: v.position && [+v.position.x.toFixed(0), +v.position.y.toFixed(0)] }));
return { overwritten, pours, gate, total: det && det.totalCount, groups: det && det.groups, by, nc, ss: ss2.slice(0, 20) };
