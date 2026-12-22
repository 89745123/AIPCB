'use strict';

/**
 * Post-build schematic postprocessing for JLCEDA Pro .eprj3 projects.
 *
 * The rules come from real client behaviour observed while building schematic
 * interface maps (the MCU sheet in examples/esp32s3-audio-mcu is one instance):
 *
 *  1. easyeda-eprj3's build accepts a placeholder two-pin symbol for a net tie
 *     but the client DRC requires a footprint; the built-in SHORT special
 *     symbol has no footprint and no designator.  So a build is authored with
 *     raw placeholder net ties, then this module swaps them for built-in
 *     SHORT special symbols.  The client netlist then merges the source-side
 *     net with the target/functional net port(s) on the same net.
 *  2. The client's exported PNG still draws a wire's NET label even when
 *     valueVisible=false on a net that has no power flag/port.  "Hiding" the
 *     duplicate does not work; the real NET attributes must be moved to tidy
 *     positions.  Duplicate labels of a shared bus can be overlapped on one
 *     coordinate so the bus prints its name once.
 *  3. Generic CAP/RES symbols print the device Name ("CAP"/"RES"); writing the
 *     instance Name attribute puts the actual value on the sheet.  A library
 *     substitute (e.g. WROOM-1 symbol used as -N32R8) is labelled explicitly.
 *  4. Group frames must be drawn as POLY, not RECT: stock lint treats large
 *     RECT records as block frames and reports L002 for parts outside.
 *
 * Everything is declarative through a JSON spec consumed by
 * `pke postprocess --project <dir> --spec <spec.json>`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { readJson } = require('./util');
const { findEprj3Skill } = require('./eprj3');
const schGraphics = require('./sch-graphics');

function libs(opts = {}) {
  const skillDir = findEprj3Skill({ eprj3: opts.eprj3 });
  return { skillDir, E: require(path.join(skillDir, 'scripts', 'lib', 'eprj3.js')) };
}

function resolveSpecFile(specFile, projectDir, rel) {
  const candidates = [
    path.resolve(path.dirname(specFile || '.'), rel),
    path.resolve(projectDir, rel)
  ];
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  return candidates[0];
}

// ------------------------------------------------------------------ pure planning

/** First row y for every source/interface-side net (collapses shared buses). */
function firstYByNet(layout) {
  const map = new Map();
  for (const row of layout || []) {
    const sourceNet = row.sourceNet !== undefined ? row.sourceNet : row.gpio;
    if (sourceNet == null || row.y == null) continue;
    if (!map.has(sourceNet)) map.set(sourceNet, Number(row.y));
  }
  return map;
}

/** Preserve declaration order while collecting rows per group. */
function groupRows(layout) {
  const groups = [];
  for (const row of layout || []) {
    const name = row.group == null ? '' : String(row.group);
    let group = groups.find((g) => g.name === name);
    if (!group) {
      group = { name, rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}

/**
 * Plan every NET label:
 *   - source nets referenced by interface-map rows move to the label column and
 *     to the first row of that net (shared-bus labels overlap);
 *   - the configured rail label moves to a clear coordinate;
 *   - any other label inside the map column (port-side labels, GND, leftovers)
 *     is hidden.
 * Returns [{ index, action: 'move'|'hide'|'keep', x?, y?, rotation? }].
 */
function planLabelTargets(labels, config = {}) {
  const layout = config.layout || [];
  const leftThresholdX = Number.isFinite(Number(config.leftThresholdX)) ? Number(config.leftThresholdX) : 350;
  const labelColumnX = Number.isFinite(Number(config.labelColumnX)) ? Number(config.labelColumnX) : 100;
  const rail = config.rail || null;
  const hideNets = new Set(config.alwaysHide || []);
  const firstY = firstYByNet(layout);
  return (labels || []).map((label, index) => {
    const net = label.net;
    const x = Number(label.x);
    if (firstY.has(net) && x < leftThresholdX) {
      return { index, action: 'move', x: labelColumnX, y: firstY.get(net), rotation: 0 };
    }
    if (rail && net === rail.net && x < Number(rail.thresholdX == null ? leftThresholdX : rail.thresholdX)) {
      return { index, action: 'move', x: Number(rail.x), y: Number(rail.y), rotation: 0 };
    }
    if (x < leftThresholdX || hideNets.has(net)) {
      return { index, action: 'hide' };
    }
    return { index, action: 'keep' };
  });
}

function matchLabelRule(label, rule) {
  const m = rule && rule.match ? rule.match : {};
  if (m.net !== undefined && label.net !== m.net) return false;
  if (m.nets && !m.nets.includes(label.net)) return false;
  if (m.netPattern) {
    const re = m.netPattern instanceof RegExp ? m.netPattern : new RegExp(String(m.netPattern));
    if (!re.test(String(label.net))) return false;
  }
  const x = Number(label.x);
  const y = Number(label.y);
  if (m.xLessThan !== undefined && !(x < Number(m.xLessThan))) return false;
  if (m.xGreaterThan !== undefined && !(x > Number(m.xGreaterThan))) return false;
  if (m.yLessThan !== undefined && !(y < Number(m.yLessThan))) return false;
  if (m.yGreaterThan !== undefined && !(y > Number(m.yGreaterThan))) return false;
  return true;
}

/**
 * Generic label rule engine for arbitrary pages/nets.  Rule order matters: the
 * first matching rule wins.
 *
 * rule = {
 *   match: { net, nets, netPattern, xLessThan, xGreaterThan, yLessThan, yGreaterThan },
 *   action: 'keep' | 'hide' | 'move',
 *   x, y,                 // optional target coordinates for 'move'
 *   yByNetFirstRow,       // use the first row y from layout for this net
 *   rotation              // optional rotation for 'move'
 * }
 *
 * collapseNetLabels: after rules, labels that end up visible with the same net
 * are all moved to one anchor (topmost, then leftmost) so the client prints the
 * name once.  This generalises any shared bus (I2C/SPI/control/...) to arbitrary
 * net names.
 */
function planLabelRules(labels, rules, config = {}) {
  const list = labels || [];
  const firstY = firstYByNet(config.layout || []);
  const plans = list.map((label, index) => {
    const rule = (rules || []).find((r) => matchLabelRule(label, r));
    if (!rule) return { index, action: 'keep' };
    const action = rule.action || 'keep';
    if (action === 'hide') return { index, action: 'hide' };
    if (action !== 'move') return { index, action: 'keep' };
    let x = rule.x !== undefined ? Number(rule.x) : Number(label.x);
    let y = rule.y !== undefined ? Number(rule.y) : Number(label.y);
    if (rule.yByNetFirstRow) {
      if (!firstY.has(label.net)) return { index, action: 'keep' };
      y = firstY.get(label.net);
    }
    const rotation = rule.rotation !== undefined ? Number(rule.rotation) : (label.rotation || 0);
    return { index, action: 'move', x, y, rotation };
  });
  if (config.collapseNetLabels) {
    const anchors = new Map();
    for (let i = 0; i < list.length; i += 1) {
      const p = plans[i];
      if (p.action === 'hide') continue;
      const label = list[i];
      const pos = p.action === 'move'
        ? { x: p.x, y: p.y }
        : { x: Number(label.x), y: Number(label.y) };
      const prev = anchors.get(label.net);
      if (!prev || pos.y > prev.y || (pos.y === prev.y && pos.x < prev.x)) {
        anchors.set(label.net, Object.assign({ rotation: 0 }, pos));
      }
    }
    for (let i = 0; i < list.length; i += 1) {
      const p = plans[i];
      if (p.action === 'hide') continue;
      const target = anchors.get(list[i].net);
      if (!target) continue;
      const current = p.action === 'move' ? p : { x: Number(list[i].x), y: Number(list[i].y), rotation: list[i].rotation || 0 };
      if (current.x !== target.x || current.y !== target.y || current.rotation !== 0) {
        plans[i] = { index: i, action: 'move', x: target.x, y: target.y, rotation: 0 };
      }
    }
  }
  return plans;
}

// ------------------------------------------------------------- record operations

/**
 * Move/hide real wire NET labels so they do not collide.  Two modes:
 *   - interface-map mode: config.layout [+ labelColumnX/leftThresholdX/rail/alwaysHide]
 *   - generic rule mode:  config.rules [+ layout for yByNetFirstRow] and optional
 *                         config.collapseNetLabels
 */
function retargetNetLabels(pageFile, config, E) {
  const lines = E.readLines(pageFile);
  const lineIndexes = [];
  const labels = [];
  lines.forEach((line, i) => {
    const r = E.parseRecord(line);
    if (!r || r.type !== 'ATTR') return;
    const b = r.body || {};
    if (b.key !== 'NET' || typeof b.x !== 'number' || typeof b.y !== 'number') return;
    lineIndexes.push(i);
    labels.push({ net: b.value, x: b.x, y: b.y, rotation: b.rotation });
  });
  const plan = config.rules
    ? planLabelRules(labels, config.rules, config)
    : planLabelTargets(labels, config);
  let moved = 0;
  let hidden = 0;
  const out = lines.slice();
  for (let k = 0; k < plan.length; k += 1) {
    const p = plan[k];
    if (p.action === 'keep') continue;
    const i = lineIndexes[k];
    const r = E.parseRecord(out[i]);
    const b = r.body;
    if (p.action === 'move') {
      out[i] = E.formatRecord(r.head, { ...b, x: p.x, y: p.y, rotation: p.rotation || 0, valueVisible: true });
      moved += 1;
    } else if (p.action === 'hide') {
      if (b.valueVisible !== false) {
        out[i] = E.formatRecord(r.head, { ...b, valueVisible: false });
        hidden += 1;
      }
    }
  }
  if (moved || hidden) E.writeLines(pageFile, out);
  return { moved, hidden, total: labels.length };
}

/** Set displayed Name attributes (values / exact library-substitute model). */
function setComponentLabels(pageFile, map, E) {
  if (!map || !Object.keys(map).length) return { changed: 0, missing: [] };
  const lines = E.readLines(pageFile);
  const recs = lines.map((line) => E.parseRecord(line)).filter(Boolean);
  const parentByRef = new Map();
  for (const r of recs) {
    if (r.type === 'ATTR' && r.body && r.body.key === 'Designator' && map[r.body.value] !== undefined) {
      parentByRef.set(r.body.parentId, r.body.value);
    }
  }
  const missing = Object.keys(map).filter((ref) => ![...parentByRef.values()].includes(ref));
  let changed = 0;
  const out = lines.map((line) => {
    const r = E.parseRecord(line);
    if (!r || r.type !== 'ATTR') return line;
    const b = r.body || {};
    if (b.key !== 'Name' || !parentByRef.has(b.parentId)) return line;
    const text = map[parentByRef.get(b.parentId)];
    if (b.value === text && b.valueVisible !== false) return line;
    changed += 1;
    return E.formatRecord(r.head, { ...b, value: text, valueVisible: true });
  });
  if (changed) E.writeLines(pageFile, out);
  return { changed, missing };
}

/**
 * Replace placeholder net-tie components (e.g. Designator NT1..NT37) with the
 * built-in SHORT special symbol at the same origin.  The wires stay in place;
 * SHORT pins are at the same x-10/x+10 positions as the raw placeholders.
 */
function replacePlaceholdersWithShort(project, pageFile, opts, E) {
  const re = opts.pattern instanceof RegExp
    ? new RegExp(opts.pattern.source, opts.pattern.flags.replace(/g/g, ''))
    : new RegExp(String(opts.pattern));
  const symbolName = opts.symbol || 'SHORT';
  const lines = E.readLines(pageFile);
  const recs = lines.map((l) => E.parseRecord(l)).filter(Boolean);
  const ntComp = new Map();
  for (const r of recs) {
    if (r.type === 'ATTR' && r.body && r.body.key === 'Designator' && re.test(String(r.body.value))) {
      ntComp.set(r.body.parentId, r.body.value);
    }
  }
  if (!ntComp.size) return { replaced: 0, refs: [] };
  const positions = new Map();
  for (const r of recs) {
    if (r.type === 'COMPONENT' && ntComp.has(r.id)) positions.set(ntComp.get(r.id), { x: r.body.x, y: r.body.y });
  }
  const removeIds = new Set(ntComp.keys());
  const kept = lines.filter((line) => {
    const r = E.parseRecord(line);
    if (!r) return true;
    const b = r.body || {};
    return !(removeIds.has(r.id) || removeIds.has(b.parentId));
  });
  E.writeLines(pageFile, kept);

  const entry = project.loadLibrary(symbolName);
  if (!entry || !entry.symbolDoc || !entry.deviceDoc) throw new Error(`built-in special symbol not found: ${symbolName}`);
  E.insertDocsBeforeMain(pageFile, [
    E.rewriteDocHeads(entry.symbolDoc, project.client),
    E.rewriteDocHeads(entry.deviceDoc, project.client)
  ]);

  let out = E.readLines(pageFile);
  let z = E.nextMainZIndex(out) + 5;
  let ticket = E.maxTicketOfLines(out) + 1;
  const newIds = new Set();
  const refs = [...positions.entries()].sort((a, b) => b[1].y - a[1].y || a[0].localeCompare(b[0]));
  for (const [ref, pos] of refs) {
    const compId = E.randId();
    newIds.add(compId);
    const block = E.specialComponentBlock({
      compId, x: pos.x, y: pos.y, zIndex: z += 1,
      symbolUuid: entry.symbolUuid, deviceUuid: entry.deviceUuid,
      name: symbolName, ticketBase: ticket
    });
    out.push(...block.lines);
    ticket = block.nextTicket + 1;
  }
  // The special component has no designator; its Name ("SHORT") would print
  // above every diamond.  Hide that text only.
  out = out.map((line) => {
    const r = E.parseRecord(line);
    if (!r || r.type !== 'ATTR') return line;
    const b = r.body || {};
    if (b.key === 'Name' && newIds.has(b.parentId)) return E.formatRecord(r.head, { ...b, valueVisible: false });
    return line;
  });
  E.writeLines(pageFile, out);
  project.save();
  return { replaced: refs.length, refs: refs.map((x) => x[0]) };
}

/**
 * Draw interface-map/group boxes + group titles.  Frames are POLY records
 * (not RECT), so the stock lint does not mistake them for block frames.
 * `layout` is any row list carrying `group` + `y` (plus source/target nets).
 */
function drawInterfaceMap(opts) {
  const { projectDir, schematic, sheet, layout, eprj3 } = opts;
  const groups = groupRows(layout);
  const g = schGraphics.openGraphics({ dir: projectDir, schematic, sheet, eprj3 });
  const frame = Object.assign({ x1: 20, x2: 380, yPad: 6, strokeColor: '#000000', strokeWidth: 1.2 }, opts.frame || {});
  const title = Object.assign({ x: 28, fontSize: 12, color: '#000000' }, opts.title || {});
  for (const group of groups) {
    const ys = group.rows.map((r) => Number(r.y)).filter(Number.isFinite);
    if (!ys.length) continue;
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const x1 = frame.x1;
    const x2 = frame.x2;
    g.polyline({
      points: [[x1, minY - frame.yPad], [x2, minY - frame.yPad], [x2, maxY + frame.yPad], [x1, maxY + frame.yPad], [x1, minY - frame.yPad]],
      closed: false,
      strokeColor: frame.strokeColor, strokeStyle: 'SOLID', strokeWidth: frame.strokeWidth, fillStyle: 'NONE'
    });
    g.text({
      x: title.x, y: (minY + maxY) / 2, value: group.name,
      color: title.color, fontSize: title.fontSize, align: 'LEFT_MIDDLE'
    });
  }
  const result = g.commit();
  return { added: result.added, byType: result.byType, groups: groups.map((x) => ({ name: x.name, rows: x.rows.length })) };
}

// -------------------------------------------------------------------- high level

/**
 * Apply a postprocess spec to an existing built project.
 *
 * spec (all paths relative to the spec file or project directory):
 * {
 *   schematic, sheet,
 *   placeholderPattern, shortSymbol,
 *   componentLabels: { C1: "10uF", U1: "..." },
 *   // Generic mode: arbitrary NET labels by rules (any nets/coordinates).
 *   labelLayout: {
 *     rules: [
 *       { match: { xLessThan: 350 }, action: "move", x: 108 },
 *       { match: { net: "GND" }, action: "hide" }
 *     ],
 *     collapseNetLabels: true,
 *     layoutFile | layout     // optional, needed by yByNetFirstRow
 *   },
 *   // Convenience mode for a short-tie interface map + group frames.
 *   interfaceMap: {
 *     layoutFile | layout,
 *     labelColumnX, leftThresholdX, alwaysHide: ["GND"],
 *     rail: { net, x, y, thresholdX },
 *     drawFrames: true,
 *     frame: { x1, x2, yPad, strokeWidth, strokeColor },
 *     title: { x, fontSize, color }
 *   }
 * }
 */
function postprocessProject(opts = {}) {
  if (!opts.projectDir) throw new Error('postprocessProject: projectDir is required');
  const projectDir = path.resolve(opts.projectDir);
  const spec = opts.spec || (opts.specFile ? readJson(path.resolve(opts.specFile)) : null);
  if (!spec) throw new Error('postprocessProject: spec or specFile is required');
  const { skillDir, E } = libs(opts);
  const schematic = spec.schematic || 'Schematic1';
  const sheetTitle = spec.sheet;
  if (!sheetTitle) throw new Error('postprocess spec needs "sheet"');
  const project = E.Project.load(projectDir);
  const { sheet } = project.requireSheet(schematic, sheetTitle);
  const pageFile = project.sheetFile(sheet);
  const steps = {};

  if (spec.placeholderPattern) {
    steps.short = replacePlaceholdersWithShort(project, pageFile, {
      pattern: spec.placeholderPattern,
      symbol: spec.shortSymbol || 'SHORT'
    }, E);
  }

  const loadLayout = (obj, label) => {
    if (Array.isArray(obj.layout)) return obj.layout;
    if (obj.layoutFile) return readJson(resolveSpecFile(opts.specFile, projectDir, obj.layoutFile));
    throw new Error(label + ' needs layout or layoutFile');
  };

  let layout = null;
  if (spec.interfaceMap) {
    const map = spec.interfaceMap;
    layout = loadLayout(map, 'interfaceMap');
    steps.labels = retargetNetLabels(pageFile, Object.assign({}, map, { layout }), E);
    if (map.drawFrames !== false) {
      steps.frames = drawInterfaceMap({
        projectDir, schematic, sheet: sheetTitle, layout,
        frame: map.frame, title: map.title, eprj3: opts.eprj3 || skillDir
      });
    }
  }

  if (spec.labelLayout) {
    const cfg = spec.labelLayout;
    if (!Array.isArray(cfg.rules)) throw new Error('labelLayout needs a rules[] array');
    const labelLayout = cfg.layoutFile || cfg.layout ? loadLayout(cfg, 'labelLayout') : null;
    steps.labelLayout = retargetNetLabels(pageFile, Object.assign({}, cfg, { layout: labelLayout }), E);
  } else if (Array.isArray(spec.labelRules)) {
    steps.labelLayout = retargetNetLabels(pageFile, {
      rules: spec.labelRules,
      collapseNetLabels: spec.collapseNetLabels === true
    }, E);
  }

  if (spec.componentLabels) {
    steps.componentLabels = setComponentLabels(pageFile, spec.componentLabels, E);
  }

  return { projectDir, schematic, sheet: sheetTitle, pageFile, steps };
}

module.exports = {
  firstYByNet,
  groupRows,
  planLabelTargets,
  matchLabelRule,
  planLabelRules,
  retargetNetLabels,
  setComponentLabels,
  replacePlaceholdersWithShort,
  drawInterfaceMap,
  postprocessProject
};
