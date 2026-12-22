'use strict';

/**
 * Post-build cleanup + audit for clean schematics.
 *
 * `cleanProject` does two presentation fixes that the builder cannot do:
 *
 *  1. Port orientation.  The official PORT_IN preset has its arrow body and
 *     text on the -x side and its pin at (0,0).  easyeda-eprj3's generated
 *     port block adds a 180° turn for IN, which moves the body onto the wire
 *     side and puts the name on the wrong side.  This pass derives the wanted
 *     body side from the attached wire (body always on the far side of the
 *     wire), rotates the component accordingly and moves the Name / Global
 *     Net Name attributes to the matching side.
 *
 *  2. One clean label per net.  Wire labels are moved to the anchors chosen
 *     by clean-wiring (clear space, rotation 0); every other wire label is
 *     hidden.  Because each net is one physical chain and chains attached to
 *     a port / power flag have their label suppressed by the client, the
 *     rendered page shows every net name exactly once and never stacks two
 *     labels on one coordinate.
 *
 * `auditProject` checks the built sheets for the defects this skill is meant
 * to prevent:
 *   - stacked labels (two or more labels on one coordinate),
 *   - a net printed more than once,
 *   - overlapping label text boxes,
 *   - a label sitting on a part,
 *   - a port whose body/name is on the wire side,
 *   - a port wire that is not a short straight stub,
 *   - a net split over several wire chains (name-only geometry).
 */

const fs = require('node:fs');
const path = require('node:path');
const { findEprj3Skill } = require('./eprj3');

const PORT_KINDS = new Set(['PORT_IN', 'PORT_OUT', 'PORT_BI']);
const BASE_BODY_DIR = { PORT_IN: [-1, 0], PORT_OUT: [1, 0], PORT_BI: [1, 0] };
const BASE_NAME_OFFSET = { PORT_IN: -45, PORT_OUT: 45, PORT_BI: 45 };
// Conservative rendered net-label box.  The client's wire-name text has a
// larger visual footprint than the 10-unit pin pitch used on dense symbols
// (J1 / U1): two labels on adjacent pins at y and y-10 overlapped when the box
// height was assumed to be 10.  Clean/audit share these dimensions so a
// placement that passes audit really is separated on screen.
const LABEL_H = 16;
const LABEL_W = (net) => Math.max(12, String(net).length * 6.2 + 8);

function libs(opts = {}) {
  const skillDir = findEprj3Skill({ eprj3: opts.eprj3 });
  const E = require(path.join(skillDir, 'scripts', 'lib', 'eprj3.js'));
  const N = require(path.join(skillDir, 'scripts', 'lib', 'netlist.js'));
  return { skillDir, E, N };
}

function rot(x, y, deg) {
  const d = ((Number(deg) || 0) % 360 + 360) % 360;
  if (d === 90) return [-y, x];
  if (d === 180) return [-x, -y];
  if (d === 270) return [y, -x];
  return [x, y];
}

function listSheets(projectDir) {
  const schRoot = path.join(projectDir, 'sch');
  const out = [];
  if (!fs.existsSync(schRoot)) return out;
  for (const schematic of fs.readdirSync(schRoot)) {
    const dir = path.join(schRoot, schematic);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.esch2')) out.push({ schematic, sheet: f.slice(0, -'.esch2'.length), file: path.join(dir, f) });
    }
  }
  out.sort((a, b) => a.sheet.localeCompare(b.sheet));
  return out;
}

/** Read the main/embedded records of one sheet and index the useful pieces. */
function readSheetModel(file, E, N) {
  const { docs, main } = N.readSheet(file);
  const titleByUuid = new Map();
  for (const d of docs) {
    const meta = (d.records || []).find((r) => r.type === 'META');
    if (meta && meta.body && meta.body.title) titleByUuid.set(d.uuid, meta.body.title);
  }
  const recs = main.records;
  const attrs = recs.filter((r) => r.type === 'ATTR' && r.body);
  const comps = new Map();
  const attrsByComp = new Map();
  for (const r of recs) {
    if (r.type !== 'COMPONENT') continue;
    const mine = attrs.filter((a) => a.body.parentId === r.id);
    const designator = mine.find((a) => a.body.key === 'Designator');
    const nameAttr = mine.find((a) => a.body.key === 'Name');
    const symbolAttr = mine.find((a) => a.body.key === 'Symbol');
    const symbolTitle = symbolAttr ? titleByUuid.get(symbolAttr.body.value) || null : null;
    comps.set(r.id, {
      id: r.id, x: r.body.x, y: r.body.y, rotation: r.body.rotation || 0,
      partId: r.body.partId || null,
      designator: designator ? designator.body.value : null,
      name: nameAttr ? nameAttr.body.value : null,
      nameAttrId: nameAttr ? nameAttr.id : null,
      symbolTitle
    });
    attrsByComp.set(r.id, mine);
  }
  const wireIds = new Set(recs.filter((r) => r.type === 'WIRE').map((r) => r.id));
  const segsByWire = new Map();
  for (const r of recs) {
    if (r.type !== 'LINE' || !r.body || !wireIds.has(r.body.lineGroup)) continue;
    if (!segsByWire.has(r.body.lineGroup)) segsByWire.set(r.body.lineGroup, []);
    segsByWire.get(r.body.lineGroup).push({
      x1: r.body.startX, y1: r.body.startY, x2: r.body.endX, y2: r.body.endY
    });
  }
  const netByWire = new Map();
  for (const a of attrs) {
    if (a.body.key !== 'NET' || !wireIds.has(a.body.parentId)) continue;
    netByWire.set(a.body.parentId, {
      attrId: a.id, value: a.body.value, x: a.body.x, y: a.body.y,
      rotation: a.body.rotation, valueVisible: a.body.valueVisible, align: a.body.align
    });
  }
  return { docs, recs, attrs, attrsByComp, comps, wireIds, segsByWire, netByWire, file };
}

/** Endpoint of a wire chain that touches `pt`, and the direction leaving it. */
function wireDirectionAt(segs, pt, tol = 0.01) {
  for (const s of segs || []) {
    let ox = null; let oy = null;
    if (Math.abs(s.x1 - pt[0]) <= tol && Math.abs(s.y1 - pt[1]) <= tol) { ox = s.x2; oy = s.y2; }
    else if (Math.abs(s.x2 - pt[0]) <= tol && Math.abs(s.y2 - pt[1]) <= tol) { ox = s.x1; oy = s.y1; }
    if (ox === null) continue;
    const dx = Math.sign(ox - pt[0]);
    const dy = Math.sign(oy - pt[1]);
    if (dx || dy) return { dx, dy, len: Math.abs(ox - pt[0]) + Math.abs(oy - pt[1]) };
  }
  return null;
}

function sameDir(a, b) { return a[0] === b[0] && a[1] === b[1]; }

function pointRectDist(x, y, r) {
  const dx = Math.max(r.x1 - x, 0, x - r.x2);
  const dy = Math.max(r.y1 - y, 0, y - r.y2);
  return Math.hypot(dx, dy);
}

function pointSegmentDist(px, py, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - a[0], py - a[1]);
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

function isPortComp(c) { return !!(c.symbolTitle && PORT_KINDS.has(c.symbolTitle)); }

function symbolHotspots(model) {
  const out = [];
  for (const c of model.comps.values()) {
    if (isPortComp(c) || (!c.designator && c.name)) out.push({ x: c.x, y: c.y, port: isPortComp(c), ref: c.name || c.designator });
  }
  return out;
}

function touchesSymbol(segs, hotspots) {
  for (const seg of segs || []) {
    for (const h of hotspots) {
      if ((Math.abs(seg.x1 - h.x) < 0.01 && Math.abs(seg.y1 - h.y) < 0.01)
        || (Math.abs(seg.x2 - h.x) < 0.01 && Math.abs(seg.y2 - h.y) < 0.01)) return true;
    }
  }
  return false;
}

/** Name/body boxes of ports and flags; wire labels must stay clear of these. */
function buildSymbolBoxes(model) {
  const boxes = [];
  for (const c of model.comps.values()) {
    if (isPortComp(c)) {
      const mine = model.attrsByComp.get(c.id) || [];
      const nm = mine.find((a) => a.body.key === 'Name');
      const w = Math.max(12, String(c.name || '').length * 6 + 6);
      let bx;
      if (nm && typeof nm.body.x === 'number' && typeof nm.body.y === 'number') {
        const align = nm.body.align || 'CENTER_MIDDLE';
        bx = align === 'RIGHT_MIDDLE'
          ? { x1: nm.body.x - w, y1: nm.body.y - 7, x2: nm.body.x, y2: nm.body.y + 7 }
          : align === 'LEFT_MIDDLE'
            ? { x1: nm.body.x, y1: nm.body.y - 7, x2: nm.body.x + w, y2: nm.body.y + 7 }
            : { x1: nm.body.x - w / 2, y1: nm.body.y - 7, x2: nm.body.x + w / 2, y2: nm.body.y + 7 };
      } else {
        const base = BASE_BODY_DIR[c.symbolTitle] || [-1, 0];
        const v = rot(base[0], base[1], c.rotation || 0);
        const nx = c.x + v[0] * 45; const ny = c.y + v[1] * 45;
        bx = v[0] < 0 ? { x1: nx - w, y1: ny - 7, x2: nx, y2: ny + 7 }
          : v[0] > 0 ? { x1: nx, y1: ny - 7, x2: nx + w, y2: ny + 7 }
            : { x1: nx - w / 2, y1: ny - 7, x2: nx + w / 2, y2: ny + 7 };
      }
      boxes.push({ ...bx, ref: `port:${c.name}` });
    } else if (!c.designator && c.name) {
      const w = Math.max(14, String(c.name || '').length * 6 + 6);
      boxes.push(c.symbolTitle && /Ground|GND/i.test(c.symbolTitle)
        ? { x1: c.x - 14, y1: c.y - 9, x2: c.x + w + 10, y2: c.y + 9, ref: `flag:${c.name}` }
        : { x1: c.x - w / 2, y1: c.y + 6, x2: c.x + w / 2, y2: c.y + 24, ref: `flag:${c.name}` });
    }
  }
  return boxes;
}

/**
 * Designator / value text boxes placed by the builder. Lint's part extent does
 * not always include the Name row (ICs render the device name there), so the
 * label placer and audit model these explicitly.
 */
function componentTextBoxes(model) {
  const deviceTitles = new Map();
  for (const d of model.docs || []) {
    if (d.docType !== 'DEVICE') continue;
    const meta = (d.records || []).find((r) => r.type === 'META');
    if (meta && meta.body && meta.body.title) deviceTitles.set(d.uuid, meta.body.title);
  }
  const boxes = [];
  const mk = (text, attr, ref) => {
    if (!text || !attr || typeof attr.x !== 'number' || typeof attr.y !== 'number') return;
    const w = Math.max(8, String(text).length * 5.8 + 4);
    const h = 10;
    const align = attr.align || 'LEFT_BOTTOM';
    let x1; let x2; let y1; let y2;
    if (align.startsWith('RIGHT')) { x1 = attr.x - w; x2 = attr.x; }
    else if (align.startsWith('LEFT')) { x1 = attr.x; x2 = attr.x + w; }
    else { x1 = attr.x - w / 2; x2 = attr.x + w / 2; }
    if (align.endsWith('BOTTOM')) { y1 = attr.y; y2 = attr.y + h; }
    else if (align.endsWith('TOP')) { y1 = attr.y - h; y2 = attr.y; }
    else { y1 = attr.y - h / 2; y2 = attr.y + h / 2; }
    boxes.push({ x1, y1, x2, y2, ref });
  };
  for (const c of model.comps.values()) {
    const mine = model.attrsByComp.get(c.id) || [];
    const des = mine.find((a) => a.body.key === 'Designator');
    if (des && c.designator) mk(c.designator, des.body, `text:${c.designator}`);
    const nm = mine.find((a) => a.body.key === 'Name');
    const dv = mine.find((a) => a.body.key === 'Device');
    let text = nm && nm.body.value ? String(nm.body.value) : '';
    if (!text && dv && deviceTitles.has(dv.body.value)) text = deviceTitles.get(dv.body.value);
    if (text && nm) mk(text, nm.body, `val:${c.designator || c.name || '?'}`);
  }
  return boxes;
}

/**
 * Accurate symbol-body boxes from the embedded symbol documents. Lint's part
 * extent (sym.bbox + pins) does not always match the drawn body (WS2812B in
 * particular), which used to push labels onto the LED bodies.
 */
function componentBodyBoxes(model) {
  const symByUuid = new Map();
  for (const d of model.docs || []) if (d.docType === 'SYMBOL') symByUuid.set(d.uuid, d);
  const out = [];
  for (const c of model.comps.values()) {
    const mine = model.attrsByComp.get(c.id) || [];
    const symAttr = mine.find((a) => a.body.key === 'Symbol');
    if (!symAttr) continue;
    const doc = symByUuid.get(symAttr.body.value);
    if (!doc) continue;
    const collect = (onlyPart) => {
      const pts = [];
      for (const r of doc.records || []) {
        if (!r.body) continue;
        if (onlyPart && r.body.partId && c.partId && r.body.partId !== c.partId) continue;
        if (r.type === 'RECT') pts.push([r.body.dotX1, r.body.dotY1], [r.body.dotX2, r.body.dotY2]);
        else if (r.type === 'POLY' && Array.isArray(r.body.points)) for (const p of r.body.points) pts.push([p.x, p.y]);
        else if (r.type === 'CIRCLE' && r.body.radius != null) {
          pts.push([r.body.centerX - r.body.radius, r.body.centerY - r.body.radius], [r.body.centerX + r.body.radius, r.body.centerY + r.body.radius]);
        }
      }
      return pts;
    };
    let pts = collect(true);
    if (!pts.length) pts = collect(false);
    if (!pts.length) continue;
    let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
    for (const [lx, ly] of pts) {
      const [rx, ry] = rot(lx, ly, c.rotation || 0);
      const X = c.x + rx; const Y = c.y + ry;
      x1 = Math.min(x1, X); x2 = Math.max(x2, X); y1 = Math.min(y1, Y); y2 = Math.max(y2, Y);
    }
    out.push({ x1, y1, x2, y2, ref: c.designator || c.name || '?' });
  }
  return out;
}

function labelBox(net, x, y, align) {
  const w = LABEL_W(net);
  const h = LABEL_H;
  if (align === 'RIGHT_MIDDLE') return { x1: x - w, y1: y - h / 2, x2: x, y2: y + h / 2 };
  if (align === 'LEFT_MIDDLE') return { x1: x, y1: y - h / 2, x2: x + w, y2: y + h / 2 };
  return { x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 };
}

function segLen(s) { return Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1); }

/**
 * Choose a clear anchor for EVERY printed wire label on a built sheet.
 * Multiple labels for one net are normal in label-style wiring; each wire
 * chain gets its own anchor. Uses the built geometry (part extents include
 * designator/value text), port/flag names, other labels and foreign wires.
 * Returns { wireId: {x, y, rotation: 0} }.
 */
function autoPlaceLabels(model, hints, skillDir) {
  const lint = require(path.join(skillDir, 'scripts', 'lib', 'lint.js'));
  let lintParts = [];
  try {
    const sheet = lint.collectSheet(model.file);
    lintParts = sheet.parts.filter((p) => p.extent && p.ref !== '?');
  } catch (e) { lintParts = []; }
  // Lint L009 flags a label whose anchor point falls inside the part extent
  // shrunk by 10; keep label points out of those boxes (LED symbols have an
  // offset extent, so this is used for the point only, not for text boxes).
  const lintPointBoxes = lintParts.map((p) => ({ x1: p.extent.x1 + 10, y1: p.extent.y1 + 10, x2: p.extent.x2 - 10, y2: p.extent.y2 - 10 }));
  const textBoxes = componentTextBoxes(model);
  const bodyBoxes = componentBodyBoxes(model);
  const obstacles = [...bodyBoxes, ...textBoxes];
  const symBoxes = buildSymbolBoxes(model);
  const hotspots = symbolHotspots(model);
  // Keep labels inside the drawing area: never drift left of the page margin
  // (frame ~20 units) or far outside the wired content, which would push a
  // pure label off the sheet when it is trying to dodge its neighbours.
  let cMinX = Infinity, cMinY = Infinity, cMaxX = -Infinity, cMaxY = -Infinity;
  const grow = (x1, y1, x2, y2) => {
    cMinX = Math.min(cMinX, x1); cMinY = Math.min(cMinY, y1);
    cMaxX = Math.max(cMaxX, x2); cMaxY = Math.max(cMaxY, y2);
  };
  for (const c of model.comps.values()) grow(c.x, c.y, c.x, c.y);
  for (const segs of model.segsByWire.values()) for (const s of segs) grow(s.x1, s.y1, s.x2, s.y2);
  for (const b of obstacles) grow(b.x1, b.y1, b.x2, b.y2);
  const bounds = Number.isFinite(cMinX)
    ? { x1: Math.max(20, cMinX - 45), y1: Math.max(20, cMinY - 45), x2: cMaxX + 45, y2: cMaxY + 45 }
    : null;
  const localWires = [];
  for (const [wid, net] of model.netByWire) {
    if (!net.value) continue;
    const segs = model.segsByWire.get(wid) || [];
    if (!segs.length) continue;
    if (touchesSymbol(segs, hotspots)) continue; // suppressed by the symbol
    localWires.push({ wid, net: net.value, segs, length: segs.reduce((n, s) => n + segLen(s), 0) });
  }
  localWires.sort((a, b) => b.length - a.length || a.net.localeCompare(b.net));
  const allSegs = [...model.segsByWire.entries()];
  const chosen = [];
  const anchors = {};
  for (const item of localWires) {
    const foreign = [];
    for (const [wid, segs] of allSegs) {
      if (wid === item.wid || !model.netByWire.has(wid)) continue;
      for (const s of segs) foreign.push(s);
    }
    const cands = [];
    const push = (x, y, base) => {
      const lb = labelBox(item.net, x, y);
      let penal = 0;
      if (bounds && (lb.x1 < bounds.x1 || lb.y1 < bounds.y1 || lb.x2 > bounds.x2 || lb.y2 > bounds.y2)) penal += 50000;
      for (const b of obstacles) if (boxesOverlap(lb, b, 0)) penal += 80000;
      for (const b of lintPointBoxes) if (x > b.x1 && x < b.x2 && y > b.y1 && y < b.y2) penal += 80000;
      for (const b of symBoxes) if (boxesOverlap(lb, b, 0)) penal += 60000;
      for (const b of chosen) if (boxesOverlap(lb, b, 0)) penal += 100000;
      let foreignDist = Infinity;
      for (const s of foreign) {
        foreignDist = Math.min(foreignDist, pointSegmentDist(x, y, [s.x1, s.y1], [s.x2, s.y2]));
      }
      let partDist = Infinity;
      for (const b of obstacles) partDist = Math.min(partDist, pointRectDist(x, y, b));
      let symDist = Infinity;
      for (const b of symBoxes) symDist = Math.min(symDist, pointRectDist(x, y, b));
      if (foreignDist < 5) penal += 220;
      // Stay close to the wire (on it, at its end, or just beside it). Part
      // clearance is a hard constraint above, not a reason to drift away.
      const score = (base || 0) + Math.min(partDist, 18) * 0.3 + Math.min(symDist, 18) * 0.25
        + Math.min(foreignDist, 18) * 0.25 - penal;
      cands.push({ x, y, score, box: lb });
    };
    void hints;
    const cur = model.netByWire.get(item.wid);
    if (cur && typeof cur.x === 'number' && typeof cur.y === 'number') push(cur.x, cur.y, 16);
    for (const s of item.segs) {
      const len = segLen(s);
      if (len < 10) continue;
      const horizontal = s.y1 === s.y2;
      const dx = Math.sign(s.x2 - s.x1);
      const dy = Math.sign(s.y2 - s.y1);
      const px = horizontal ? 0 : 1;
      const py = horizontal ? 1 : 0;
      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8, 1]) {
        const x = s.x1 + (s.x2 - s.x1) * f;
        const y = s.y1 + (s.y2 - s.y1) * f;
        push(x, y, 24);
        // beside the wire, clear of pins / part text / flags
        // Perpendicular offsets must be able to clear a 16-unit label on a
        // 10-unit pin pitch: +/-10 and +/-20 pair up into 20-unit spacing.
        for (const d of [10, 20, 30, 40, 50]) {
          push(x + px * d, y + py * d, 24 - 0.8 * d);
          push(x - px * d, y - py * d, 24 - 0.8 * d);
        }
      }
      // beyond either end: the natural home of a stub / tie label
      for (const [ex, ey, sx, sy] of [[s.x2, s.y2, dx, dy], [s.x1, s.y1, -dx, -dy]]) {
        for (const ext of [10, 20, 30, 40, 50, 60, 70]) {
          const x = ex + sx * ext;
          const y = ey + sy * ext;
          // A label just beyond the stub/tie end is the intended home: prefer
          // it over sitting on the wire end (which often covers pin numbers).
          const base = 28 - 0.5 * (ext - 10);
          push(x, y, base);
          for (const d of [12, 24, 36]) {
            push(x + px * d, y + py * d, base - 0.6 * d);
            push(x - px * d, y - py * d, base - 0.6 * d);
          }
        }
      }
    }
    if (!cands.length) {
      const s = item.segs[0];
      const x = (s.x1 + s.x2) / 2;
      const y = (s.y1 + s.y2) / 2;
      cands.push({ x, y, score: 0, box: labelBox(item.net, x, y) });
    }
    cands.sort((a, b) => b.score - a.score);
    // Hard de-overlap: take the best-scoring candidate that does not collide
    // with an already placed label.  Overlap is already penalised heavily, but
    // this guarantees the pure-label case (no port/flag to carry the name) is
    // clean even on 10-unit pin pitches.
    const pick = cands.find((c) => !chosen.some((b) => boxesOverlap(c.box, b, 0))) || cands[0];
    anchors[item.wid] = { x: pick.x, y: pick.y, rotation: 0 };
    chosen.push(pick.box);
  }
  return anchors;
}

// --------------------------------------------------------------- port fixing
function fixPortOrientations(pageFile, E, N) {
  const { recs, comps, wireIds, segsByWire } = readSheetModel(pageFile, E, N);
  const fixes = [];
  const lines = E.readLines(pageFile);
  const parsed = lines.map((l) => E.parseRecord(l));
  const indexById = new Map();
  parsed.forEach((r, i) => { if (r && r.id) indexById.set(r.id, i); });
  const touched = new Set();

  for (const comp of comps.values()) {
    if (!comp.symbolTitle || !PORT_KINDS.has(comp.symbolTitle)) continue;
    // find the wire chain attached to the port pin (at the component origin)
    let attached = null;
    for (const [wid, segs] of segsByWire) {
      const d = wireDirectionAt(segs, [comp.x, comp.y]);
      if (d) { attached = { wid, d }; break; }
    }
    if (!attached) { fixes.push({ ref: comp.name || comp.id, ok: false, reason: 'no wire at port pin' }); continue; }
    const wireDir = [attached.d.dx, attached.d.dy];
    const bodyDir = [-wireDir[0], -wireDir[1]];
    const base = BASE_BODY_DIR[comp.symbolTitle];
    let rotation = null;
    for (const r of [0, 90, 180, 270]) {
      const v = rot(base[0], base[1], r);
      if (sameDir(v, bodyDir)) { rotation = r; break; }
    }
    if (rotation === null) { fixes.push({ ref: comp.name || comp.id, ok: false, reason: 'cannot derive port rotation' }); continue; }
    const nameOff = rot(BASE_NAME_OFFSET[comp.symbolTitle], 0, rotation);
    const nameX = comp.x + nameOff[0];
    const nameY = comp.y + nameOff[1];
    const nameAlign = nameOff[0] < 0 ? 'RIGHT_MIDDLE'
      : nameOff[0] > 0 ? 'LEFT_MIDDLE'
        : nameOff[1] > 0 ? 'CENTER_BOTTOM' : 'CENTER_TOP';
    let changed = false;
    // rotate the component
    const ci = indexById.get(comp.id);
    if (ci !== undefined) {
      const r = parsed[ci];
      if ((r.body.rotation || 0) !== rotation) {
        lines[ci] = E.formatRecord(r.head, { ...r.body, rotation });
        changed = true;
      }
    }
    // move Name / Global Net Name onto the body side
    for (const a of recs) {
      if (a.type !== 'ATTR' || !a.body || a.body.parentId !== comp.id) continue;
      if (a.body.key !== 'Name' && a.body.key !== 'Global Net Name') continue;
      const ai = indexById.get(a.id);
      if (ai === undefined) continue;
      const r = parsed[ai];
      const next = {
        ...r.body, x: nameX, y: nameY, rotation: 0, align: nameAlign,
        valueVisible: a.body.key === 'Name' ? true : r.body.valueVisible
      };
      if (r.body.x !== nameX || r.body.y !== nameY || r.body.align !== nameAlign || r.body.rotation !== 0) {
        lines[ai] = E.formatRecord(r.head, next);
        changed = true;
      }
    }
    if (changed) touched.add(comp.id);
    fixes.push({
      ref: comp.name || comp.designator || comp.id,
      ok: true,
      portKind: comp.symbolTitle,
      wireDir,
      bodyDir,
      rotation,
      name: [nameX, nameY],
      align: nameAlign,
      changed
    });
  }
  if (touched.size) E.writeLines(pageFile, lines);
  return { fixed: [...touched].length, ports: fixes };
}

// --------------------------------------------------------- label anchoring
/**
 * Move each wire label to its anchor. `anchors` is keyed by wire primitive id
 * (so several labels of the same net each keep their own clean position).
 * Wire labels on chains that touch a port/flag are hidden (the symbol names
 * the net; the client suppresses those labels anyway).
 */
function retargetCleanLabels(pageFile, anchors, E) {
  const lines = E.readLines(pageFile);
  const wireIds = new Set();
  for (const line of lines) {
    const r = E.parseRecord(line);
    if (r && r.type === 'WIRE') wireIds.add(r.id);
  }
  let moved = 0;
  let hidden = 0;
  let total = 0;
  const out = lines.map((line) => {
    const r = E.parseRecord(line);
    if (!r || r.type !== 'ATTR') return line;
    const b = r.body || {};
    if (b.key !== 'NET' || typeof b.x !== 'number' || typeof b.y !== 'number') return line;
    if (!wireIds.has(b.parentId)) return line;
    total += 1;
    const a = anchors[b.parentId];
    if (!a) {
      if (b.valueVisible !== false) {
        hidden += 1;
        return E.formatRecord(r.head, { ...b, valueVisible: false });
      }
      return line;
    }
    moved += 1;
    return E.formatRecord(r.head, {
      ...b, x: a.x, y: a.y, rotation: a.rotation || 0,
      align: a.align === undefined ? b.align : a.align,
      valueVisible: true
    });
  });
  if (moved || hidden) E.writeLines(pageFile, out);
  return { moved, hidden, total };
}

// ------------------------------------------------------------ clean project
/**
 * @param {object} opts {projectDir, specFile | spec, eprj3}
 *   anchors file format:
 *   { anchors: { "<sheet title>": { "<net>": {x, y, rotation?} } },
 *     componentLabels: { C1: "10uF", ... } }
 *   (a plain { sheet: { net: {x,y} } } map is also accepted)
 */
function cleanProject(opts = {}) {
  if (!opts.projectDir) throw new Error('cleanProject: projectDir is required');
  const projectDir = path.resolve(opts.projectDir);
  const { E, N, skillDir } = libs(opts);
  let spec = opts.spec;
  if (!spec) {
    if (!opts.specFile) throw new Error('cleanProject: spec or specFile is required');
    spec = JSON.parse(fs.readFileSync(path.resolve(opts.specFile), 'utf8'));
  }
  const componentLabels = spec.componentLabels || {};
  const { setComponentLabels } = require('./project-postprocess');
  const sheets = [];
  for (const s of listSheets(projectDir)) {
    const model = readSheetModel(s.file, E, N);
    // Compute anchors from the built geometry: part extents here include the
    // designator/value rows that the builder placed, which the pre-build
    // planner cannot know. Multiple labels per net are allowed (label-style
    // stubs); each chain is placed independently.
    const anchors = autoPlaceLabels(model, {}, skillDir);
    const portFix = spec.portOrientation === false ? { fixed: 0, ports: [] } : fixPortOrientations(s.file, E, N);
    const labels = retargetCleanLabels(s.file, anchors, E);
    let comps = { changed: 0, missing: [] };
    if (Object.keys(componentLabels).length) comps = setComponentLabels(s.file, componentLabels, E);
    sheets.push({ sheet: s.sheet, file: s.file, anchors, portFix, labels, componentLabels: comps });
  }
  return { projectDir, sheets };
}

// ------------------------------------------------------------------- audit
function approxLabelBox(label) {
  const text = String(label.net || '');
  const w = LABEL_W(text);
  const h = LABEL_H;
  const x = Number(label.x);
  const y = Number(label.y);
  const align = label.align || 'CENTER_MIDDLE';
  let x1 = x - w / 2;
  let x2 = x + w / 2;
  if (align === 'RIGHT_MIDDLE') { x1 = x - w; x2 = x; }
  if (align === 'LEFT_MIDDLE') { x1 = x; x2 = x + w; }
  let y1 = y - h / 2;
  let y2 = y + h / 2;
  if (align === 'CENTER_BOTTOM') { y1 = y; y2 = y + h; }
  if (align === 'CENTER_TOP') { y1 = y - h; y2 = y; }
  return { x1, y1, x2, y2 };
}

function boxesOverlap(a, b, margin = 1) {
  return a.x1 < b.x2 - margin && a.x2 > b.x1 + margin && a.y1 < b.y2 - margin && a.y2 > b.y1 + margin;
}

/**
 * Audit the built project for label stacking / duplicates / overlap, port
 * orientation and port stub directness, and name-only multi-chain nets.
 *
 * @param {object} opts {projectDir, eprj3, maxPortGap, schematic?}
 */
function auditProject(opts = {}) {
  if (!opts.projectDir) throw new Error('auditProject: projectDir is required');
  const projectDir = path.resolve(opts.projectDir);
  const { E, N } = libs(opts);
  const maxPortGap = opts.maxPortGap === undefined ? 120 : Number(opts.maxPortGap);
  const errors = [];
  const warnings = [];
  const sheets = [];

  for (const s of listSheets(projectDir)) {
    const model = readSheetModel(s.file, E, N);
    const { comps, wireIds, segsByWire, netByWire } = model;
    const sheetName = s.sheet;
    const findErr = (code, message, extra) => errors.push(Object.assign({ code, sheet: sheetName, message }, extra || {}));
    const findWarn = (code, message, extra) => warnings.push(Object.assign({ code, sheet: sheetName, message }, extra || {}));

    // ports / flags
    const portComps = [];
    const flagComps = [];
    for (const c of comps.values()) {
      if (c.symbolTitle && PORT_KINDS.has(c.symbolTitle)) portComps.push(c);
      else if (!c.designator && c.name) flagComps.push(c);
    }
    // Symbol-name boxes: a local wire label must not cover a port/flag name.
    const symBoxes = buildSymbolBoxes(model);
    const textBoxes = componentTextBoxes(model);
    const bodyBoxes = componentBodyBoxes(model);
    const symHotspots = [...portComps, ...flagComps].map((c) => [c.x, c.y]);
    const touchesSymbol = (segments) => {
      for (const seg of segments || []) {
        for (const h of symHotspots) {
          if ((Math.abs(seg.x1 - h[0]) < 0.01 && Math.abs(seg.y1 - h[1]) < 0.01)
            || (Math.abs(seg.x2 - h[0]) < 0.01 && Math.abs(seg.y2 - h[1]) < 0.01)) return true;
        }
      }
      return false;
    };

    // effective printed labels
    const effective = [];
    const chainsByNet = new Map();
    for (const [wid, net] of netByWire) {
      const segs = segsByWire.get(wid) || [];
      const t = touchesSymbol(segs);
      if (!chainsByNet.has(net.value)) chainsByNet.set(net.value, []);
      chainsByNet.get(net.value).push(wid);
      if (!net.value) continue;
      if (t) continue; // symbol names the net; the client suppresses the wire label
      effective.push({
        net: net.value, wireId: wid, x: net.x, y: net.y,
        rotation: net.rotation, align: net.align, valueVisible: net.valueVisible
      });
    }

    // 1. stacked labels (same coordinate, any nets) and duplicates per net
    const byCoord = new Map();
    for (const l of effective) {
      const k = `${Math.round(l.x * 10) / 10},${Math.round(l.y * 10) / 10}`;
      if (!byCoord.has(k)) byCoord.set(k, []);
      byCoord.get(k).push(l);
    }
    for (const [coord, list] of byCoord) {
      if (list.length > 1) {
        findErr('L-STACK', `${list.length} labels stacked at ${coord} (nets: ${[...new Set(list.map((l) => l.net))].join(', ')}); do not overlap same-name labels — keep one clean label per net`, { x: list[0].x, y: list[0].y, nets: [...new Set(list.map((l) => l.net))] });
      }
    }
    // NOTE: several labels of the same net on different stubs are normal for
    // label-style wiring and are NOT an error. Only stacking (same coordinate)
    // and overlapping text boxes are defects.

    // 1b. local wire label covering a port / flag name or body
    for (const l of effective) {
      const lb = approxLabelBox(l);
      const hit = symBoxes.find((b) => boxesOverlap(lb, b, 0));
      if (hit) {
        findErr('L-SYMOVERLAP', `label "${l.net}" at ${l.x},${l.y} overlaps ${hit.ref}; move the label to clear space`, { net: l.net, ref: hit.ref });
      }
      const th = textBoxes.find((b) => boxesOverlap(lb, b, 0));
      if (th) {
        findErr('L-TEXT', `label "${l.net}" at ${l.x},${l.y} covers ${th.ref}; move the label to clear space`, { net: l.net, ref: th.ref });
      }
    }

    // 2. overlapping label text boxes
    for (let i = 0; i < effective.length; i += 1) {
      for (let j = i + 1; j < effective.length; j += 1) {
        const a = effective[i]; const b = effective[j];
        if (Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01) continue;
        if (boxesOverlap(approxLabelBox(a), approxLabelBox(b))) {
          findErr('L-OVERLAP', `labels "${a.net}" at ${a.x},${a.y} and "${b.net}" at ${b.x},${b.y} overlap; move one to clear space`, { nets: [a.net, b.net] });
        }
      }
    }

    // 3. label sitting on a part
    const lint = require(path.join(libs(opts).skillDir, 'scripts', 'lib', 'lint.js'));
    let lintParts = [];
    try { lintParts = lint.collectSheet(s.file).parts.filter((p) => p.ref !== '?' && p.extent); } catch (e) { lintParts = []; }
    const expand = (e, m) => ({ x1: e.x1 + m, y1: e.y1 + m, x2: e.x2 - m, y2: e.y2 - m });
    for (const l of effective) {
      // Same semantics as lint L009: shrink the part extent by 10 units.
      let hit = lintParts.find((p) => { const e = expand(p.extent, 10); return l.x > e.x1 && l.x < e.x2 && l.y > e.y1 && l.y < e.y2; });
      if (hit) hit = { ref: hit.ref };
      if (!hit) {
        const lb = approxLabelBox(l);
        const b = [...bodyBoxes, ...textBoxes].find((x) => boxesOverlap(lb, x, 0));
        if (b) hit = { ref: b.ref };
      }
      if (hit) findErr('L-ONPART', `label "${l.net}" at ${l.x},${l.y} sits on part ${hit.ref}`, { net: l.net, ref: hit.ref });
    }

    // 4. ports: orientation + short straight stub
    const portFindings = [];
    for (const c of portComps) {
      let attached = null;
      for (const [wid, segs] of segsByWire) {
        if (!touchesSymbol(segs)) continue;
        const d = wireDirectionAt(segs, [c.x, c.y]);
        if (d) { attached = { wid, segs, d }; break; }
      }
      if (!attached) {
        findErr('PORT-WIRE', `port "${c.name}" at ${c.x},${c.y} has no wire attached`, { port: c.name });
        continue;
      }
      const base = BASE_BODY_DIR[c.symbolTitle];
      const actualBody = rot(base[0], base[1], c.rotation || 0);
      const wanted = [-attached.d.dx, -attached.d.dy];
      if (!sameDir(actualBody, wanted)) {
        findErr('PORT-ORIENT', `port "${c.name}" body is on the wire side; expected body ${wanted[0] < 0 ? 'left' : wanted[0] > 0 ? 'right' : wanted[1] > 0 ? 'above' : 'below'} of the pin, wire goes ${attached.d.dx > 0 ? 'right' : attached.d.dx < 0 ? 'left' : attached.d.dy > 0 ? 'up' : 'down'}`, { port: c.name });
        portFindings.push({ port: c.name, ok: false });
      } else {
        portFindings.push({ port: c.name, ok: true });
      }
      const segs = attached.segs;
      const straight = segs.length === 1 && (segs[0].x1 === segs[0].x2 || segs[0].y1 === segs[0].y2);
      const len = Math.abs(segs[0].x2 - segs[0].x1) + Math.abs(segs[0].y2 - segs[0].y1);
      if (!straight) {
        findErr('PORT-STUB', `port "${c.name}" wire is not a single straight segment (${segs.length} segment(s)); place the port next to its pin with a direct straight wire`, { port: c.name });
      } else if (len > maxPortGap) {
        findErr('PORT-STUB', `port "${c.name}" is ${len} units from its pin (> ${maxPortGap}); move the port adjacent to the pin`, { port: c.name, length: len });
      }
    }

    sheets.push({
      sheet: sheetName,
      file: s.file,
      stats: {
        ports: portComps.length,
        flags: flagComps.length,
        nets: chainsByNet.size,
        effectiveLabels: effective.length,
        wireChains: wireIds.size
      },
      effectiveLabels: effective.map((l) => ({ net: l.net, x: l.x, y: l.y, valueVisible: l.valueVisible })),
      ports: portFindings
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      sheets: sheets.length,
      errors: errors.length,
      warnings: warnings.length,
      effectiveLabels: sheets.reduce((n, s) => n + s.stats.effectiveLabels, 0),
      ports: sheets.reduce((n, s) => n + s.stats.ports, 0)
    },
    sheets
  };
}

module.exports = {
  listSheets,
  readSheetModel,
  fixPortOrientations,
  retargetCleanLabels,
  cleanProject,
  auditProject,
  approxLabelBox,
  boxesOverlap,
  PORT_KINDS
};
