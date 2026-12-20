'use strict';

/**
 * 标准原理图规则（jlc-schematic 技能）。
 *
 * 处理生成原理图里反复出现的标准性问题：
 *   1. 器件没有被功能块外框包住；
 *   2. 器件可以靠近时，导线却绕得很远；
 *   3. 同一页上同一个网络显示了多次（线性标签 + 电源符号等）。
 *
 * 几何仍由 AI 编写；本模块只计算功能框、整理重复名称并检查几何。
 */

const { deepClone } = require('./util');

const EPS = 1e-6;
const NC = /^(NC|DNC\d*)$/i;

function isNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function sheetOf(item) {
  return item && item.sheet != null ? Number(item.sheet) : 1;
}

function rotatePoint(x, y, degrees) {
  const deg = ((Number(degrees) || 0) % 360 + 360) % 360;
  if (deg === 0) return [x, y];
  if (deg === 90) return [-y, x];
  if (deg === 180) return [-x, -y];
  if (deg === 270) return [y, -x];
  return [x, y];
}

/** Absolute schematic extent of a part from `build.js --geometry`. */
function partExtent(part) {
  const b = part && part.bbox;
  if (!b) return null;
  const place = Array.isArray(part.place) ? part.place : [0, 0, 0];
  const px = Number(place[0]) || 0;
  const py = Number(place[1]) || 0;
  const rot = Number(place[2]) || 0;
  const corners = [[b.x1, b.y1], [b.x2, b.y1], [b.x2, b.y2], [b.x1, b.y2]]
    .map(([x, y]) => {
      const [rx, ry] = rotatePoint(x, y, rot);
      return [px + rx, py + ry];
    });
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

function partsOfBlock(design, geometry, block) {
  const ids = new Set((block.parts || []).map(String));
  return (geometry.parts || []).filter((p) => ids.has(String(p.ref || p.id)));
}

function blockNets(design, block) {
  const ids = new Set((block.parts || []).map(String));
  const nets = new Set();
  for (const part of design.parts || []) {
    if (!ids.has(String(part.id))) continue;
    for (const net of Object.values(part.pins || {})) {
      if (net && !NC.test(net)) nets.add(net);
    }
  }
  return nets;
}

function wirePath(wire) {
  return Array.isArray(wire && wire.points) ? wire.points : [];
}

function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1]);
  }
  return total;
}

/**
 * Compute a frame for every declared block. The frame encloses:
 *  - the part body boxes and their pin tips;
 *  - wires/flags/ports on the block's sheet for nets used only by this block.
 * Nets shared by several blocks on the same sheet are left outside the frames;
 * the inter-block connections then cross the frame boundary naturally instead
 * of stretching every frame across the whole page.
 */
function blockFrames(design, geometry, opts = {}) {
  const margin = Number.isFinite(Number(opts.margin)) ? Number(opts.margin) : 25;
  const bottom = Number.isFinite(Number(opts.bottom)) ? Number(opts.bottom) : 35;
  const top = Number.isFinite(Number(opts.top)) ? Number(opts.top) : 60;
  const descExtra = 12;
  const frames = {};
  // Count, per sheet and net, how many functional blocks use that net.
  // A net used by more than one block on the same sheet is an inter-block net.
  const netUse = new Map();
  for (const block of design.blocks || []) {
    const gparts = partsOfBlock(design, geometry, block);
    if (!gparts.length) continue;
    const sheet = block.sheet != null ? Number(block.sheet) : Number(gparts[0].sheet) || 1;
    for (const net of blockNets(design, block)) {
      const key = `${sheet}\u0000${net}`;
      netUse.set(key, (netUse.get(key) || 0) + 1);
    }
  }
  for (let i = 0; i < (design.blocks || []).length; i += 1) {
    const block = design.blocks[i];
    const gparts = partsOfBlock(design, geometry, block);
    if (!gparts.length) continue;
    const sheet = block.sheet != null ? Number(block.sheet) : Number(gparts[0].sheet) || 1;
    const allNets = blockNets(design, block);
    const nets = new Set([...allNets].filter((net) => netUse.get(`${sheet}\u0000${net}`) === 1));
    const box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    const add = (x, y) => {
      if (!isNumber(x) || !isNumber(y)) return;
      box.x1 = Math.min(box.x1, x);
      box.y1 = Math.min(box.y1, y);
      box.x2 = Math.max(box.x2, x);
      box.y2 = Math.max(box.y2, y);
    };
    for (const part of gparts) {
      const ext = partExtent(part);
      if (ext) {
        add(ext.x1, ext.y1);
        add(ext.x2, ext.y2);
      }
      for (const pin of part.pins || []) {
        if (Array.isArray(pin.sheetAt)) add(pin.sheetAt[0], pin.sheetAt[1]);
      }
    }
    const sch = design.sch || {};
    for (const wire of sch.wires || []) {
      if (sheetOf(wire) !== sheet || !nets.has(wire.net)) continue;
      for (const p of wirePath(wire)) add(p[0], p[1]);
    }
    for (const group of ['flags', 'ports']) {
      for (const item of sch[group] || []) {
        if (sheetOf(item) !== sheet || !nets.has(item.net)) continue;
        if (Array.isArray(item.at)) add(item.at[0], item.at[1]);
      }
    }
    if (!Number.isFinite(box.x1)) continue;
    frames[String(i + 1)] = [
      round2(box.x1 - margin),
      round2(box.y1 - bottom),
      round2(box.x2 + margin),
      round2(box.y2 + top + (block.desc ? descExtra : 0))
    ];
  }
  return frames;
}

/** Group wires/flags/ports by sheet+net and count visible net-name markers. */
function markerGroups(design) {
  const groups = new Map();
  const get = (sheet, net) => {
    const key = `${sheet}\u0000${net}`;
    if (!groups.has(key)) {
      groups.set(key, { sheet, net, flags: 0, ports: 0, wires: [] });
    }
    return groups.get(key);
  };
  const sch = design.sch || {};
  for (const flag of sch.flags || []) get(sheetOf(flag), flag.net).flags += 1;
  for (const port of sch.ports || []) get(sheetOf(port), port.net).ports += 1;
  for (const wire of sch.wires || []) {
    const group = get(sheetOf(wire), wire.net);
    group.wires.push({
      wire,
      labeled: wire.label !== false,
      length: pathLength(wirePath(wire))
    });
  }
  return groups;
}

/**
 * Make every sheet+net show at most one visible name:
 *  - a power flag or net port already names the net -> hide every wire label;
 *  - a single-wire local net keeps its topology self-evident -> hide its label;
 *  - otherwise keep exactly one wire label on the shortest wire.
 * Hiding is display-only: the net attribute stays on the wire and connectivity
 * is unchanged.
 */
function dedupeLabels(design) {
  const groups = markerGroups(design);
  let changed = 0;
  const changes = [];
  for (const group of groups.values()) {
    if (!group.wires.length) continue;
    const symbols = group.flags + group.ports;
    if (symbols > 0) {
      for (const item of group.wires) {
        if (item.labeled) {
          item.wire.label = false;
          changed += 1;
          changes.push({ sheet: group.sheet, net: group.net, action: 'hide-label', reason: 'power-flag-or-port' });
        }
      }
      continue;
    }
    // A local net drawn as one continuous wire needs no visible name: the
    // connection is already obvious. Hiding it avoids labels sitting on top
    // of nearby symbols. Only branched/multi-wire local nets keep one label.
    if (group.wires.length === 1) {
      const only = group.wires[0];
      if (only.labeled) {
        only.wire.label = false;
        changed += 1;
        changes.push({ sheet: group.sheet, net: group.net, action: 'hide-label', reason: 'single-wire-local-net' });
      }
      continue;
    }
    let visible = group.wires.filter((item) => item.labeled);
    if (!visible.length) visible = group.wires.slice();
    visible.sort((a, b) => a.length - b.length);
    const keep = visible[0];
    for (const item of group.wires) {
      const shouldShow = item === keep;
      if (shouldShow && !item.labeled) {
        delete item.wire.label;
        changed += 1;
        changes.push({ sheet: group.sheet, net: group.net, action: 'show-label', reason: 'single-visible-label' });
      } else if (!shouldShow && item.labeled) {
        item.wire.label = false;
        changed += 1;
        changes.push({ sheet: group.sheet, net: group.net, action: 'hide-label', reason: 'one-label-per-net' });
      }
    }
  }
  return { changed, changes };
}

function mstManhattan(points) {
  if (points.length < 2) return 0;
  const n = points.length;
  const used = new Array(n).fill(false);
  const dist = new Array(n).fill(Infinity);
  dist[0] = 0;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    let u = -1;
    for (let j = 0; j < n; j += 1) {
      if (!used[j] && (u < 0 || dist[j] < dist[u])) u = j;
    }
    used[u] = true;
    total += dist[u];
    for (let v = 0; v < n; v += 1) {
      if (used[v]) continue;
      const d = Math.abs(points[u].x - points[v].x) + Math.abs(points[u].y - points[v].y);
      if (d < dist[v]) dist[v] = d;
    }
  }
  return total;
}

function inside(ext, frame) {
  return ext.x1 >= frame[0] - EPS && ext.y1 >= frame[1] - EPS
    && ext.x2 <= frame[2] + EPS && ext.y2 <= frame[3] + EPS;
}

/**
 * Check the schematic rules. Returns { ok, errors, warnings, stats }.
 * Errors are layout rules that must be fixed before building.
 */
function checkDesign(design, geometry, opts = {}) {
  const maxDetour = Number.isFinite(Number(opts.maxDetour)) ? Number(opts.maxDetour) : 40;
  const errors = [];
  const warnings = [];
  const blocks = design.blocks || [];
  const frames = (design.sch && design.sch.frames) || {};
  const parts = geometry.parts || [];
  const byRef = new Map(parts.map((p) => [String(p.ref || p.id), p]));
  const assigned = new Map();
  for (let i = 0; i < blocks.length; i += 1) {
    for (const id of blocks[i].parts || []) {
      const key = String(id);
      if (assigned.has(key)) {
        errors.push({ code: 'F004', message: `part ${key} is assigned to more than one block` });
      }
      assigned.set(key, i);
    }
  }
  if (parts.length && !blocks.length) {
    errors.push({ code: 'F000', message: 'no functional blocks declared; components cannot be framed' });
  }
  if (blocks.length) {
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      const key = String(i + 1);
      const frame = frames[key];
      if (!Array.isArray(frame) || frame.length !== 4 || frame.some((v) => !isNumber(Number(v)))) {
        errors.push({ code: 'F001', message: `block ${key} "${block.title || ''}" has no valid sch.frames entry` });
        continue;
      }
      const bounds = frame.map(Number);
      if (bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) {
        errors.push({ code: 'F001', message: `block ${key} frame must have x1 < x2 and y1 < y2` });
        continue;
      }
      for (const part of partsOfBlock(design, geometry, block)) {
        const ext = partExtent(part);
        if (ext && !inside(ext, bounds)) {
          errors.push({
            code: 'F002',
            message: `part ${part.ref} extends outside frame ${key} (${bounds.join(', ')})`,
            part: part.ref,
            block: key
          });
        }
      }
    }
    for (const part of parts) {
      const ref = String(part.ref || part.id);
      if (!assigned.has(ref)) {
        errors.push({ code: 'F003', message: `part ${ref} is not assigned to any block frame` });
      }
    }
  }

  const groups = markerGroups(design);
  const markerStats = [];
  for (const group of groups.values()) {
    const labeled = group.wires.filter((w) => w.labeled).length;
    const visible = group.flags + group.ports + labeled;
    markerStats.push({
      sheet: group.sheet,
      net: group.net,
      flags: group.flags,
      ports: group.ports,
      labeledWires: labeled,
      visible
    });
    if (visible > 1) {
      errors.push({
        code: 'L001',
        message: `net "${group.net}" on sheet ${group.sheet} shows its name ${visible} times `
          + `(${group.flags} power flag(s), ${group.ports} port(s), ${labeled} labeled wire(s)); keep one`,
        sheet: group.sheet,
        net: group.net
      });
    } else if (visible === 0 && group.wires.length > 1) {
      warnings.push({
        code: 'L002',
        message: `net "${group.net}" on sheet ${group.sheet} has no visible name; label one wire or add a flag`,
        sheet: group.sheet,
        net: group.net
      });
    }
  }

  const pinGroups = new Map();
  for (const part of parts) {
    const sheet = Number(part.sheet) || 1;
    for (const pin of part.pins || []) {
      if (!pin.net || NC.test(pin.net) || !Array.isArray(pin.sheetAt)) continue;
      const key = `${sheet}\u0000${pin.net}`;
      if (!pinGroups.has(key)) pinGroups.set(key, { sheet, net: pin.net, points: [] });
      pinGroups.get(key).points.push({ x: pin.sheetAt[0], y: pin.sheetAt[1], ref: part.ref, num: pin.num });
    }
  }
  const wireGroups = new Map();
  for (const wire of (design.sch && design.sch.wires) || []) {
    const key = `${sheetOf(wire)}\u0000${wire.net}`;
    if (!wireGroups.has(key)) wireGroups.set(key, 0);
    wireGroups.set(key, wireGroups.get(key) + pathLength(wirePath(wire)));
  }
  const wireStats = [];
  for (const [key, group] of pinGroups.entries()) {
    if (group.points.length < 2) continue;
    const total = wireGroups.get(key) || 0;
    const tree = mstManhattan(group.points.map((p) => ({ x: p.x, y: p.y })));
    const detour = total - tree;
    wireStats.push({
      sheet: group.sheet,
      net: group.net,
      wireLength: round2(total),
      manhattanTree: round2(tree),
      detour: round2(detour)
    });
    if (detour > maxDetour + EPS) {
      errors.push({
        code: 'W001',
        message: `net "${group.net}" on sheet ${group.sheet}: wires run ${round2(total)} units, `
          + `Manhattan tree lower bound is ${round2(tree)} (detour ${round2(detour)} > ${maxDetour}); `
          + 'move the parts closer or use a direct orthogonal route',
        sheet: group.sheet,
        net: group.net,
        detour: round2(detour)
      });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      parts: parts.length,
      blocks: blocks.length,
      frames: Object.keys(frames).length,
      wireLength: round2([...wireGroups.values()].reduce((a, b) => a + b, 0)),
      markers: markerStats,
      wiresByNet: wireStats
    }
  };
}

function polishDesign(design, geometry, opts = {}) {
  const out = deepClone(design);
  out.sch = out.sch || {};
  const labelResult = dedupeLabels(out);
  let frames = out.sch.frames || {};
  let framesChanged = false;
  if (!opts.keepFrames) {
    const computed = blockFrames(out, geometry, opts);
    if (Object.keys(computed).length) {
      frames = computed;
      out.sch.frames = frames;
      framesChanged = true;
    }
  }
  return {
    design: out,
    changes: {
      labels: labelResult.changed,
      labelChanges: labelResult.changes,
      frames,
      framesChanged
    }
  };
}

module.exports = {
  partExtent,
  blockFrames,
  markerGroups,
  dedupeLabels,
  checkDesign,
  polishDesign,
  pathLength,
  mstManhattan
};
