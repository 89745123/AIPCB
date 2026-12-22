#!/usr/bin/env node
'use strict';

/**
 * Render a system block diagram as editable schematic graphics in a new
 * schematic-only .eprj3 project.
 *
 * Input is the diagram spec produced for a reference picture (pixel
 * coordinates, top-left origin).  This script maps it onto an A3 schematic
 * page, creates the project and writes native RECT / POLY / CIRCLE / ARC /
 * TEXT records through scripts/lib/sch-graphics.js.  Nothing here is a net or
 * a component: it is an editable block diagram page.
 *
 *   node scripts/render-blockdiagram.js --spec <diagram.json> --dir <project>
 *        [--force] [--scale 1.2] [--name <project-name>]
 *        [--schematic Schematic1] [--sheet SYSTEM] [--eprj3 <dir>]
 *
 *   # Native merge: render and inject the page as the FIRST sheet of an
 *   # existing schematic (or schematic+PCB) project in one step:
 *   node scripts/render-blockdiagram.js --spec <diagram.json> \
 *        --merge --into <existing-project> [--sheet SYSTEM] [--zindex 0.5]
 *        [--dir <keep-intermediate-project>] [--keep-block]
 *
 * When --into is given without --dir, the standalone block project is created
 * in a temporary directory and removed after the merge (pass --keep-block or
 * --dir to keep it as intermediate evidence).
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { readJson, parseArgs, printHelp } = require('./lib/util');
const { findEprj3Skill } = require('./lib/eprj3');
const graphics = require('./lib/sch-graphics');
const { mergeBlockDiagram } = require('./lib/blockdiagram-merge');

const OPTIONS = [
  { name: 'spec', hasValue: true },
  { name: 'dir', hasValue: true },
  { name: 'force' },
  { name: 'scale', hasValue: true },
  { name: 'name', hasValue: true },
  { name: 'schematic', hasValue: true },
  { name: 'sheet', hasValue: true },
  { name: 'eprj3', hasValue: true },
  { name: 'page', hasValue: true },
  { name: 'merge' },
  { name: 'into', hasValue: true },
  { name: 'zindex', hasValue: true },
  { name: 'keep-block' },
  { name: 'help', alias: ['h'] }
];

const HELP = [
  '将参考框图规格渲染为可编辑的 EasyEDA Pro 原理图页（图形对象，不是电气网表）。',
  '用法: node scripts/render-blockdiagram.js --spec <diagram.json> --dir <project> [--force]',
  '      node scripts/render-blockdiagram.js --spec <diagram.json> --merge --into <目标工程> [--force]',
  '可选: --scale 1.2（像素到图框单位的缩放）、--name <工程名>、--schematic <名>、--sheet <页名>、--page A3、--eprj3 <easyeda-eprj3目录>',
  '合并: --merge --into <工程目录> 把该页原生并入已有原理图/PCB 工程并排为第 1 页；可配 --sheet SYSTEM、--zindex 0.5；',
  '      不给 --dir 时独立框图工程建在临时目录并在合并后清理（--keep-block 保留）；也可同时给 --dir 保留中间产物。'
];

function fail(message) {
  const err = new Error(message);
  err.code = 'BLOCKDIAGRAM_RENDER';
  throw err;
}

function round(v) {
  return Math.round(v * 100) / 100;
}

function mapPoint(p, map) {
  if (!Array.isArray(p) || p.length < 2) fail(`bad point ${JSON.stringify(p)}`);
  return [map.X(p[0]), map.Y(p[1])];
}

function pageSize(page) {
  if (String(page).toUpperCase() === 'A4') {
    return { name: 'A4', width: 1170, height: 825, xRegions: 6, yRegions: 4 };
  }
  return { name: 'A3', width: 1680, height: 1170, xRegions: 8, yRegions: 6 };
}

function resolveMapping(spec, scale, page) {
  const bbox = spec.overview && spec.overview.content_bbox
    || (spec.scale_and_mapping && spec.scale_and_mapping.content_bbox_px)
    || [0, 0, 1434, 795];
  const [x0, y0, x1, y1] = bbox.map(Number);
  const contentW = (x1 - x0) * scale;
  const contentH = (y1 - y0) * scale;
  if (!(contentW <= page.width) || !(contentH <= page.height)) {
    fail(`diagram ${contentW.toFixed(1)}x${contentH.toFixed(1)} does not fit ${page.name} ${page.width}x${page.height}; lower --scale`);
  }
  const originX = (page.width - contentW) / 2;
  const topY = (page.height + contentH) / 2;
  return {
    scale,
    bbox,
    X: (px) => originX + (px - x0) * scale,
    Y: (py) => topY - (py - y0) * scale,
    info: { scale, contentBboxPx: bbox, page: page.name, pageWidth: page.width, pageHeight: page.height }
  };
}

function createProject(target, name, schematic, sheet, page, E, force) {
  if (fs.existsSync(target)) {
    const nonEmpty = fs.readdirSync(target).length > 0;
    if (nonEmpty && !force) fail(`${target} is not empty; pass --force to recreate it`);
    if (nonEmpty) fs.rmSync(target, { recursive: true, force: true });
  }
  const project = E.Project.create(target, name);
  if (typeof project.ensureBoard === 'function') project.ensureBoard();
  project.ensureSheetDocument(schematic, sheet, {
    width: page.width,
    height: page.height,
    size: page.name,
    xRegions: page.xRegions,
    yRegions: page.yRegions,
    titleBlock: 0
  });
  project.save();
  // A schematic-only project does not need the empty pcb/ directory.
  const pcbDir = path.join(target, 'pcb');
  try {
    if (fs.existsSync(pcbDir) && fs.readdirSync(pcbDir).length === 0) fs.rmdirSync(pcbDir);
  } catch { /* non-fatal */ }
  return project;
}

function drawBlocks(g, spec, map, sw) {
  for (const block of spec.blocks || []) {
    const [x1, y1, x2, y2] = block.rect.map(Number);
    const p1 = mapPoint([x1, y1], map);
    const p2 = mapPoint([x2, y2], map);
    const border = block.border || {};
    g.rect({
      x1: p1[0], y1: p2[1], x2: p2[0], y2: p1[1],
      strokeColor: border.color || '#000000',
      strokeStyle: border.style === 'dashed' ? 'SHORT_DASH' : 'SOLID',
      strokeWidth: sw(border.width_px || 2),
      fillColor: block.fill && block.fill !== 'none' && block.fill !== 'transparent' ? block.fill : null,
      fillStyle: block.fill && block.fill !== 'none' && block.fill !== 'transparent' ? 'SOLID' : 'NONE'
    });
  }
}

function drawWires(g, spec, map, sw) {
  let wires = 0;
  let arrows = 0;
  for (const wire of spec.wires || []) {
    const pts = (wire.points || []).map((p) => mapPoint(p, map));
    if (pts.length < 2) fail(`wire ${wire.id} has < 2 points`);
    g.polyline({
      points: pts,
      strokeColor: wire.color || '#000000',
      strokeStyle: wire.line_style === 'dashed' ? 'SHORT_DASH' : 'SOLID',
      strokeWidth: sw(wire.width_px || 2),
      fillStyle: 'NONE'
    });
    wires += 1;
  }
  // All arrow chevrons are drawn after the wires, as in the reference diagram.
  for (const wire of spec.wires || []) {
    for (const arrow of wire.arrows || []) {
      const tip = mapPoint(arrow.tip, map);
      const wings = (arrow.wings || []).map((p) => mapPoint(p, map));
      if (wings.length !== 2) fail(`arrow on ${wire.id} must have two wings`);
      g.polyline({
        points: [wings[0], tip, wings[1]],
        strokeColor: wire.color || '#000000',
        strokeStyle: 'SOLID',
        strokeWidth: sw(arrow.stroke_width_px || (wire.width_px || 2) + 0.5),
        fillStyle: 'NONE'
      });
      arrows += 1;
    }
  }
  return { wires, arrows };
}

function solidStyle(obj, fallbackColor) {
  const color = obj.fill && obj.fill !== 'none' && obj.fill !== 'transparent'
    ? obj.fill : null;
  return {
    fillColor: color,
    fillStyle: color ? 'SOLID' : 'NONE',
    strokeColor: obj.stroke || fallbackColor || color || '#000000',
    strokeWidth: obj.stroke_width_px
  };
}

function drawIconPrimitive(g, prim, map, sw) {
  const type = prim.type;
  if (type === 'line') {
    g.polyline({
      points: [mapPoint(prim.from, map), mapPoint(prim.to, map)],
      strokeColor: prim.stroke || '#000000',
      strokeStyle: 'SOLID',
      strokeWidth: sw(prim.stroke_width_px || 2),
      fillStyle: 'NONE'
    });
    return;
  }
  if (type === 'polyline') {
    g.polyline({
      points: (prim.points || []).map((p) => mapPoint(p, map)),
      strokeColor: prim.stroke || '#000000',
      strokeStyle: 'SOLID',
      strokeWidth: sw(prim.stroke_width_px || 2),
      fillStyle: 'NONE'
    });
    return;
  }
  if (type === 'polygon_outline') {
    // The client draws closed POLY strokes by repeating the first point; a
    // `closed: true` flag alone leaves the final edge unstroked.
    const pts = (prim.points || []).map((p) => mapPoint(p, map));
    if (prim.closed !== false && pts.length > 2) pts.push(pts[0]);
    g.polyline({
      points: pts,
      closed: false,
      strokeColor: prim.stroke || '#000000',
      strokeStyle: 'SOLID',
      strokeWidth: sw(prim.stroke_width_px || 2),
      fillStyle: 'NONE'
    });
    return;
  }
  if (type === 'circle') {
    const c = mapPoint(prim.center, map);
    const style = solidStyle(prim, prim.fill || '#000000');
    g.circle({
      cx: c[0], cy: c[1], r: sw(prim.radius || 2),
      strokeColor: style.strokeColor,
      strokeStyle: 'SOLID',
      strokeWidth: sw(prim.stroke_width_px || 0.7),
      fillColor: style.fillColor,
      fillStyle: style.fillStyle
    });
    return;
  }
  if (type === 'triangle_filled') {
    g.polyline({
      points: (prim.points || []).map((p) => mapPoint(p, map)),
      closed: true,
      fillColor: prim.fill || '#000000',
      fillStyle: 'SOLID',
      strokeColor: prim.fill || '#000000',
      strokeStyle: 'SOLID',
      strokeWidth: sw(0.5)
    });
    return;
  }
  if (type === 'rect_filled') {
    const [x1, y1, x2, y2] = prim.rect.map(Number);
    const p1 = mapPoint([x1, y1], map);
    const p2 = mapPoint([x2, y2], map);
    g.rect({
      x1: p1[0], y1: p2[1], x2: p2[0], y2: p1[1],
      radius: sw(prim.corner_radius_px || 0),
      strokeColor: prim.fill || '#000000',
      strokeStyle: 'SOLID',
      strokeWidth: sw(0.5),
      fillColor: prim.fill || '#000000',
      fillStyle: 'SOLID'
    });
    return;
  }
  if (type === 'contact_point') return; // terminal point of the switch lever
  fail(`unknown icon primitive type: ${type}`);
}

function drawIcons(g, spec, map, sw) {
  for (const icon of spec.icons || []) {
    if (icon.primitives) {
      for (const prim of icon.primitives) drawIconPrimitive(g, prim, map, sw);
      continue;
    }
    if (icon.arcs) {
      for (const arc of icon.arcs) {
        g.arc({
          start: mapPoint(arc.start, map),
          mid: mapPoint(arc.apex, map),
          end: mapPoint(arc.end, map),
          strokeColor: '#000000',
          strokeStyle: 'SOLID',
          strokeWidth: sw(arc.stroke_width_px || 3),
          fillStyle: 'NONE'
        });
      }
      if (icon.dot) {
        const c = mapPoint(icon.dot.center, map);
        g.circle({
          cx: c[0], cy: c[1], r: sw(icon.dot.radius || 3),
          fillColor: icon.dot.fill || '#000000',
          fillStyle: 'SOLID',
          strokeColor: icon.dot.fill || '#000000',
          strokeStyle: 'SOLID',
          strokeWidth: sw(0.6)
        });
      }
      if (icon.stem) {
        g.polyline({
          points: [mapPoint(icon.stem.from, map), mapPoint(icon.stem.to, map)],
          strokeColor: icon.stem.stroke || '#000000',
          strokeStyle: 'SOLID',
          strokeWidth: sw(icon.stem.stroke_width_px || 2),
          fillStyle: 'NONE'
        });
      }
      continue;
    }
    if (icon.outer_rounded_rect) {
      const outer = icon.outer_rounded_rect;
      const [x1, y1, x2, y2] = outer.rect.map(Number);
      const p1 = mapPoint([x1, y1], map);
      const p2 = mapPoint([x2, y2], map);
      g.rect({
        x1: p1[0], y1: p2[1], x2: p2[0], y2: p1[1],
        radius: sw(outer.corner_radius_px || 0),
        strokeColor: outer.border_color || '#000000',
        strokeStyle: 'SOLID',
        strokeWidth: sw(outer.border_width_px || 2),
        fillStyle: 'NONE'
      });
      if (icon.ring) {
        const c = mapPoint(icon.ring.center, map);
        g.circle({
          cx: c[0], cy: c[1], r: sw(icon.ring.outer_radius_px || 5),
          strokeColor: icon.ring.stroke_color || '#000000',
          strokeStyle: 'SOLID',
          strokeWidth: sw(icon.ring.stroke_width_px || 2),
          fillStyle: 'NONE'
        });
      }
      continue;
    }
    fail(`unsupported icon definition: ${icon.id}`);
  }
}

function drawTexts(g, spec, map, sw) {
  let count = 0;
  for (const text of spec.texts || []) {
    const lines = Array.isArray(text.lines) && text.lines.length
      ? text.lines
      : [{ text: text.text, center: text.center }];
    for (const line of lines) {
      if (!line || !line.text) continue;
      let center = line.center;
      if (!center && Array.isArray(line.bbox)) {
        center = [(line.bbox[0] + line.bbox[2]) / 2, (line.bbox[1] + line.bbox[3]) / 2];
      }
      if (!center) fail(`text ${text.id} has no center`);
      const p = mapPoint(center, map);
      g.text({
        x: p[0],
        y: p[1],
        value: String(line.text),
        color: text.color || '#000000',
        fontSize: sw(text.font_size_px_est || 10),
        align: 'CENTER_MIDDLE'
      });
      count += 1;
    }
  }
  return count;
}

function render(args) {
  if (!args.spec) fail('missing --spec <diagram.json>');
  if (args.merge && !args.into) fail('--merge requires --into <existing project directory>');
  if (!args.dir && !args.into) fail('missing --dir <project> (or use --merge --into <existing project>)');
  let tempBlockDir = null;
  if (!args.dir) {
    tempBlockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pke-blockdiagram-'));
    args = { ...args, dir: tempBlockDir };
  }
  const specFile = path.resolve(args.spec);
  const spec = readJson(specFile);
  if (spec.schema !== 'blockdiagram-spec/v1') fail(`unexpected schema ${JSON.stringify(spec.schema)}`);
  const scale = args.scale === undefined ? 1.2 : Number(args.scale);
  if (!Number.isFinite(scale) || scale <= 0) fail('--scale must be a positive number');
  const page = pageSize(args.page || 'A3');
  const map = resolveMapping(spec, scale, page);
  const target = path.resolve(args.dir);
  const name = args.name || path.basename(target);
  const schematic = args.schematic || 'Schematic1';
  const sheet = args.sheet || 'SYSTEM';

  const skillDir = findEprj3Skill({ eprj3: args.eprj3 });
  const E = require(path.join(skillDir, 'scripts', 'lib', 'eprj3.js'));
  if (!args.force && fs.existsSync(target) && fs.readdirSync(target).length) {
    fail(`${target} is not empty; pass --force to recreate it`);
  }
  createProject(target, name, schematic, sheet, page, E, args.force === true);

  const g = graphics.openGraphics({ dir: target, schematic, sheet, eprj3: skillDir });
  const sw = (px) => round(px * scale);

  // 1. dashed outer frame
  if (spec.frame && spec.frame.rect) {
    const [x1, y1, x2, y2] = spec.frame.rect.map(Number);
    const p1 = mapPoint([x1, y1], map);
    const p2 = mapPoint([x2, y2], map);
    g.frame({
      x1: p1[0], y1: p2[1], x2: p2[0], y2: p1[1],
      strokeColor: spec.frame.stroke_color || '#000000',
      strokeWidth: sw(spec.frame.stroke_width_px || 2),
      strokeStyle: 'SHORT_DASH',
      fillStyle: 'NONE'
    });
  }
  // 2. blocks
  drawBlocks(g, spec, map, sw);
  // 3-4. wires then all open chevron arrows
  const wireResult = drawWires(g, spec, map, sw);
  // 5. icons / symbols
  drawIcons(g, spec, map, sw);
  // 6. text labels last
  const textCount = drawTexts(g, spec, map, sw);
  const result = g.commit();
  const out = {
    ok: true,
    project: target,
    spec: specFile,
    schematic,
    sheet,
    mapping: map.info,
    drawn: {
      blocks: (spec.blocks || []).length,
      wires: wireResult.wires,
      arrows: wireResult.arrows,
      icons: (spec.icons || []).length,
      textLines: textCount,
      records: result.added
    },
    byType: result.byType
  };
  if (args.into) {
    const zindex = args.zindex === undefined ? 0.5 : Number(args.zindex);
    if (!Number.isFinite(zindex) || zindex >= 1) fail('--zindex must be a number < 1 so the block page is first');
    const merged = mergeBlockDiagram({
      projectDir: path.resolve(args.into),
      blockDir: target,
      sheet,
      zindex,
    });
    out.merged = merged;
    if (tempBlockDir && !args['keep-block']) {
      fs.rmSync(tempBlockDir, { recursive: true, force: true });
      out.blockProject = null;
      out.blockProjectRemoved = true;
    }
  }
  return out;
}

function main(argv) {
  const args = parseArgs(argv, OPTIONS);
  if (args.help) {
    printHelp(HELP[0], HELP.slice(1));
    return;
  }
  try {
    const out = render(args);
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`render-blockdiagram: ${err && err.message ? err.message : err}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = {
  render,
  resolveMapping,
  pageSize
};
