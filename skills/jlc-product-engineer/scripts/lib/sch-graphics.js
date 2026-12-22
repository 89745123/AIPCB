'use strict';

/**
 * sch-graphics.js — add editable non-electrical graphics to the schematic page
 * of an EasyEDA Pro / JLCEDA Pro `.eprj3` folder project (block diagrams,
 * frames, annotations).
 *
 * The module writes the real document records into the SCH_PAGE section of the
 * sheet `.esch2` file (records after the last DOCHEAD):
 *   RECT   — axis-aligned (optionally rounded) rectangles, any stroke/fill style
 *   POLY   — polylines / polygons / solid arrowheads, optional native end shapes
 *   TEXT   — free text with colour, font size, alignment and rotation
 *   CIRCLE / ELLIPSE / ARC — extra icon primitives (same generator)
 *
 * Everything is a native, editable schematic annotation: it carries no net
 * connectivity and is NOT an electrical component.
 *
 * ── Units & coordinates ────────────────────────────────────────────────────
 * All coordinates, sizes, widths, radii and font sizes are in eprj3 schematic
 * units: 1 unit = 0.01 inch = 10 mil = 0.254 mm.  Coordinates are Cartesian
 * (Y up); write `yAxisDirection: "up"` on every record (done for you).
 * An A4 page is 1170 × 825 units (`A4`).  The A4 drawing frame spans x 0..1170,
 * y 0..825, with the title block at the bottom-right (x 460..1160, y 10..190),
 * so the useful drawing area is roughly x 20..1140, y 200..800 for a block
 * diagram.  The client renders the page 1 unit = 1 px plus a 10 px margin
 * (page x = px − 10, page y = 835 − py for a 1191×846 PNG).
 *
 * ── Record fields ──────────────────────────────────────────────────────────
 * Fields follow the installed client's `lceda-pro doc format` definitions
 * (TSchRect / TSchPoly / TSchText / TSchCircle / TSchEllipse / TSchArc /
 * TFontStyle / EStrokeStyle / ESchFillStyle / EBothEndShape) and the
 * easyeda-eprj3 `lib/eprj3.js` record framing (`formatRecord`, `randId`,
 * `readLines`/`writeLines`, `maxTicketOfLines`, `nextMainZIndex`).
 *   strokeColor / color / fillColor : "#RRGGBB" ("" is not used here; null means
 *                                     theme default)
 *   strokeStyle                     : SOLID | SHORT_DASH | DOT | DOT_DASH
 *   fillStyle                       : NONE | SOLID (other enum values exist but
 *                                     were not verified in the client)
 *   text align                      : LEFT_|CENTER_|RIGHT_ × TOP/MIDDLE/BOTTOM
 *                                     (TOP/BOTTOM are screen-space edges: TEXT
 *                                     with *_TOP hangs below its anchor point,
 *                                     *_BOTTOM sits above its anchor point)
 *
 * ── Usage ──────────────────────────────────────────────────────────────────
 *   const { openGraphics, A4 } = require('./lib/sch-graphics');
 *
 *   const g = openGraphics({ dir: 'path/to/project', schematic: 'Schematic1', sheet: 'P1' });
 *
 *   g.frame({ x1: 40, y1: 210, x2: 1120, y2: 790, radius: 14 });   // dashed outer frame
 *   g.block({ x: 110, y: 580, w: 160, h: 100, label: ['Power', 'Input'] });
 *   g.connector({
 *     points: [[270, 630], [380, 630]],
 *     color: '#FF0000', strokeWidth: 4,
 *     head: { length: 14, width: 12 }
 *   });                                                            // polyline + solid arrow
 *   g.text({ x: 60, y: 300, value: 'Note', color: '#FF0000', fontSize: 14, align: 'LEFT_MIDDLE' });
 *
 *   const result = g.commit();   // one atomic write; returns { added, byType, records }
 *
 * `g.plan()` / `g.toLines()` build the exact records without writing; `commit()`
 * appends them at the end of the page document and refreshes the internal
 * ticket/zIndex counters, so the same object can be used for a second batch.
 *
 * ── Known limitations ──────────────────────────────────────────────────────
 * - RECT/ELLIPSE/CIRCLE rotation is not supported: the current format keeps the
 *   real rotation in an embedded `text.rotation` (top-level `rotation` is a
 *   deprecated field written as 0).  Pass rotation 0; TEXT rotation works.
 * - Only solid fills (`fillStyle: "SOLID"`) are verified in the client.
 * - Native polyline arrowheads (`startShape`/`endShape`, format 3.3) render in
 *   the tested client 4.1.128, but their size is not configurable; the
 *   `arrowHead` / `connector` helpers draw explicit solid triangles instead.
 * - This module appends to the main SCH_PAGE document at the end of the sheet
 *   `.esch2`; it refuses to write when the last document is not that page.
 * - No deletion/update API: the records are append-only (re-init the page or
 *   edit the sheet document if a full redraw is needed).
 */

const fs = require('node:fs');
const path = require('node:path');

// ------------------------------------------------------------------ constants

/** Schematic unit: 0.01 inch = 10 mil = 0.254 mm. */
const UNITS = '0.01 inch (10 mil, 0.254 mm)';

/** A4 sheet extents in eprj3 schematic units (verified against the client render). */
const A4 = Object.freeze({ width: 1170, height: 825, unit: UNITS });

const COLORS = Object.freeze({
  BLACK: '#000000',
  RED: '#FF0000',
  WHITE: '#FFFFFF'
});

const DEFAULT_FONT_SIZE = 12;

const STROKE_STYLES = Object.freeze({
  SOLID: 'SOLID',
  SHORT_DASH: 'SHORT_DASH',
  DOT: 'DOT',
  DOT_DASH: 'DOT_DASH'
});

// ESchFillStyle; only NONE and SOLID are verified by the render test.
const FILL_STYLES = Object.freeze({
  NONE: 'NONE',
  SOLID: 'SOLID',
  GRID: 'GRID',
  HORIZONTAL_LINE: 'HORIZONTAL_LINE',
  VERTICAL_LINE: 'VERTICAL_LINE',
  RHOMBIC: 'RHOMBIC',
  LEFT_SLASH_LINE: 'LEFT_SLASH_LINE',
  RIGHT_SLASH_LINE: 'RIGHT_SLASH_LINE'
});

// EAlign (verified: LEFT_/CENTER_/RIGHT_ × MIDDLE; TOP/BOTTOM screen edges).
const ALIGNS = Object.freeze([
  'LEFT_BOTTOM', 'CENTER_BOTTOM', 'RIGHT_BOTTOM',
  'LEFT_MIDDLE', 'CENTER_MIDDLE', 'RIGHT_MIDDLE',
  'LEFT_TOP', 'CENTER_TOP', 'RIGHT_TOP'
]);

// EBothEndShape values for POLY.startShape / POLY.endShape (format 3.3).
const END_SHAPES = Object.freeze([
  'NONE', 'ARROW', 'SOLID_ARROW', 'TAIL', 'SOLID_TAIL', 'CIRCLE', 'SQUARE', 'RHOMBUS'
]);

const STROKE_STYLE_VALUES = Object.values(STROKE_STYLES);
const FILL_STYLE_VALUES = Object.values(FILL_STYLES);
const GRAPHIC_TYPES = Object.freeze(['RECT', 'POLY', 'TEXT', 'CIRCLE', 'ELLIPSE', 'ARC']);

// ------------------------------------------------------------------ errors / validation

function fail(message) {
  const err = new Error(`sch-graphics: ${message}`);
  err.code = 'SCH_GRAPHICS_INVALID';
  throw err;
}

function assertObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${name}: options object is required`);
  }
}

function numberValue(value, name) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    fail(`${name} must be a finite number (got ${JSON.stringify(value)})`);
  }
  return n;
}

function lengthValue(value, name, opts = {}) {
  const n = numberValue(value, name);
  if (n < 0 || (opts.allowZero !== true && n === 0)) {
    fail(`${name} must be ${opts.allowZero ? '>= 0' : '> 0'} (got ${n})`);
  }
  return n;
}

function boolOrNull(value, name) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') fail(`${name} must be true, false or null (got ${JSON.stringify(value)})`);
  return value;
}

function enumValue(value, allowed, name) {
  if (typeof value !== 'string') {
    fail(`${name} must be one of ${allowed.join(' | ')} (got ${JSON.stringify(value)})`);
  }
  const v = value.trim().toUpperCase();
  if (!allowed.includes(v)) {
    fail(`${name} must be one of ${allowed.join(' | ')} (got ${JSON.stringify(value)})`);
  }
  return v;
}

/** "#RRGGBB" (a missing leading '#' is accepted and normalised). */
function colorValue(value, name, opts = {}) {
  if (value === undefined || value === null) {
    if (opts.allowNull !== false) return null;
    fail(`${name} is required ("#RRGGBB")`);
  }
  if (typeof value !== 'string') {
    fail(`${name} must be "#RRGGBB" (got ${JSON.stringify(value)})`);
  }
  const s = value.trim();
  if (s === '') {
    if (opts.allowEmpty === true) return '';
    fail(`${name} must be "#RRGGBB" (got an empty string)`);
  }
  const m = /^#?([0-9a-fA-F]{6})$/.exec(s);
  if (!m) fail(`${name} must be "#RRGGBB" (got ${JSON.stringify(value)})`);
  return `#${m[1].toUpperCase()}`;
}

/** Accept [x, y] or { x, y }. */
function pointValue(value, name) {
  if (Array.isArray(value) && value.length === 2) {
    return { x: numberValue(value[0], `${name}[0]`), y: numberValue(value[1], `${name}[1]`) };
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return { x: numberValue(value.x, `${name}.x`), y: numberValue(value.y, `${name}.y`) };
  }
  fail(`${name} must be [x, y] or { x, y } (got ${JSON.stringify(value)})`);
}

/** Accept [[x,y], ...] / [{x,y}, ...] / flat [x1,y1,x2,y2,...]. */
function pointsValue(value, name, min = 2) {
  if (!Array.isArray(value)) fail(`${name} must be an array of points ([x,y] or {x,y})`);
  let pts;
  const flat = value.length > 0 && value.every((v) => typeof v === 'number'
    || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))));
  if (flat) {
    if (value.length % 2 !== 0) fail(`${name} flat coordinate list must contain an even number of numbers`);
    pts = [];
    for (let i = 0; i < value.length; i += 2) {
      pts.push({ x: numberValue(value[i], `${name}[${i}]`), y: numberValue(value[i + 1], `${name}[${i + 1}]`) });
    }
  } else {
    pts = value.map((p, i) => pointValue(p, `${name}[${i}]`));
  }
  if (pts.length < min) fail(`${name} needs at least ${min} points (got ${pts.length})`);
  return pts;
}

function normDir(dx, dy, name) {
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) fail(`${name} gives a zero-length direction`);
  return { x: dx / len, y: dy / len };
}

// ------------------------------------------------------------------ style helpers

function commonFields(opts) {
  return {
    groupId: opts.groupId === undefined || opts.groupId === null ? '' : String(opts.groupId),
    locked: opts.locked === true
  };
}

/** strokeColor / strokeStyle / strokeWidth (black solid width 1 by default). */
function strokeFields(opts) {
  let strokeColor;
  if (opts.strokeColor === undefined) strokeColor = COLORS.BLACK;
  else strokeColor = colorValue(opts.strokeColor, 'strokeColor');
  let strokeStyle;
  if (opts.strokeStyle === undefined) strokeStyle = STROKE_STYLES.SOLID;
  else if (opts.strokeStyle === null) strokeStyle = null;
  else strokeStyle = enumValue(opts.strokeStyle, STROKE_STYLE_VALUES, 'strokeStyle');
  let strokeWidth;
  if (opts.strokeWidth === undefined) strokeWidth = 1;
  else if (opts.strokeWidth === null) strokeWidth = null;
  else strokeWidth = lengthValue(opts.strokeWidth, 'strokeWidth');
  return { strokeColor, strokeStyle, fillColor: null, strokeWidth, fillStyle: FILL_STYLES.NONE };
}

/** fillColor / fillStyle — no fill by default; fillColor implies SOLID fill. */
function fillFields(opts) {
  const hasFill = opts.fillColor !== undefined && opts.fillColor !== null && opts.fillColor !== '';
  if (!hasFill) {
    if (opts.fillStyle !== undefined && opts.fillStyle !== null) {
      const style = enumValue(opts.fillStyle, FILL_STYLE_VALUES, 'fillStyle');
      if (style !== FILL_STYLES.NONE) fail('fillStyle requires fillColor (omit both for an unfilled shape)');
    }
    return { fillColor: null, fillStyle: FILL_STYLES.NONE };
  }
  const fillColor = colorValue(opts.fillColor, 'fillColor');
  let fillStyle;
  if (opts.fillStyle === undefined || opts.fillStyle === null) fillStyle = FILL_STYLES.SOLID;
  else fillStyle = enumValue(opts.fillStyle, FILL_STYLE_VALUES, 'fillStyle');
  if (fillStyle === FILL_STYLES.NONE) {
    fail('fillStyle "NONE" conflicts with fillColor; omit fillColor for an unfilled shape');
  }
  return { fillColor, fillStyle };
}

/** Full stroke + fill style block (RECT/POLY/CIRCLE/ELLIPSE/ARC). */
function styleFields(opts) {
  return { ...strokeFields(opts), ...fillFields(opts) };
}

function rejectShapeRotation(opts, kind) {
  if (opts.rotation === undefined || opts.rotation === null) return;
  if (numberValue(opts.rotation, 'rotation') !== 0) {
    fail(`${kind}: rotation is not supported for shape records here; the eprj3 format keeps true `
      + 'RECT/ELLIPSE/CIRCLE rotation in embedded text.rotation (top-level rotation is a deprecated 0 field). '
      + 'Keep rotation 0, or rotate the TEXT label instead.');
  }
}

/**
 * Resolve a rectangle from either x1/y1/x2/y2 (any corner order) or x/y/w/h.
 * Returns normalised corners (x1 < x2, y1 < y2).
 */
function rectBox(opts) {
  const cornerKeys = ['x1', 'y1', 'x2', 'y2'];
  const sizeKeys = ['x', 'y', 'w', 'h'];
  const hasCorner = cornerKeys.some((k) => opts[k] !== undefined);
  const hasSize = sizeKeys.some((k) => opts[k] !== undefined);
  if (hasCorner && hasSize) fail('give either x1/y1/x2/y2 or x/y/w/h, not both');
  let x1; let y1; let x2; let y2;
  if (hasCorner) {
    if (cornerKeys.some((k) => opts[k] === undefined)) fail('x1, y1, x2 and y2 are all required');
    x1 = numberValue(opts.x1, 'x1');
    y1 = numberValue(opts.y1, 'y1');
    x2 = numberValue(opts.x2, 'x2');
    y2 = numberValue(opts.y2, 'y2');
  } else if (hasSize) {
    if (sizeKeys.some((k) => opts[k] === undefined)) fail('x, y, w and h are all required');
    const x = numberValue(opts.x, 'x');
    const y = numberValue(opts.y, 'y');
    const w = numberValue(opts.w, 'w');
    const h = numberValue(opts.h, 'h');
    if (!(w > 0) || !(h > 0)) fail('w and h must be > 0');
    x1 = x; y1 = y; x2 = x + w; y2 = y + h;
  } else {
    fail('give rectangle corners x1/y1/x2/y2 or x/y/w/h');
  }
  const nx1 = Math.min(x1, x2);
  const ny1 = Math.min(y1, y2);
  const nx2 = Math.max(x1, x2);
  const ny2 = Math.max(y1, y2);
  if (nx1 === nx2 || ny1 === ny2) fail('rectangle has zero width or height');
  return { x1: nx1, y1: ny1, x2: nx2, y2: ny2 };
}

function rectRadius(opts) {
  let rx = opts.radiusX === undefined ? undefined : lengthValue(opts.radiusX, 'radiusX', { allowZero: true });
  let ry = opts.radiusY === undefined ? undefined : lengthValue(opts.radiusY, 'radiusY', { allowZero: true });
  if (opts.radius !== undefined) {
    const r = lengthValue(opts.radius, 'radius', { allowZero: true });
    if (rx === undefined) rx = r;
    if (ry === undefined) ry = r;
  }
  if (rx !== undefined && ry === undefined) ry = rx;
  if (ry !== undefined && rx === undefined) rx = ry;
  return { radiusX: rx === undefined ? 0 : rx, radiusY: ry === undefined ? 0 : ry };
}

function shapeValue(value, name) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    fail(`${name} must be one of ${END_SHAPES.join(' | ')} (got ${JSON.stringify(value)})`);
  }
  return enumValue(value, END_SHAPES, name);
}

/** TEXT record body. TEXT uses `color` (not strokeColor) and top-level rotation. */
function textBody(opts) {
  if (opts.value === undefined || opts.value === null) fail('text: value is required');
  const value = Array.isArray(opts.value) ? opts.value.map(String).join('\n') : String(opts.value);
  const fontSize = opts.fontSize === undefined || opts.fontSize === null
    ? DEFAULT_FONT_SIZE
    : lengthValue(opts.fontSize, 'fontSize');
  const align = opts.align === undefined || opts.align === null
    ? 'LEFT_MIDDLE'
    : enumValue(opts.align, ALIGNS, 'align');
  const rotation = opts.rotation === undefined || opts.rotation === null
    ? 0
    : numberValue(opts.rotation, 'rotation');
  const color = opts.color === undefined ? COLORS.BLACK : colorValue(opts.color, 'color');
  return {
    x: numberValue(opts.x, 'text.x'),
    y: numberValue(opts.y, 'text.y'),
    rotation,
    color,
    fontFamily: opts.fontFamily === undefined || opts.fontFamily === null ? null : String(opts.fontFamily),
    fontSize,
    fontWeight: boolOrNull(opts.fontWeight, 'fontWeight'),
    italic: boolOrNull(opts.italic, 'italic'),
    underline: boolOrNull(opts.underline, 'underline'),
    strikeout: boolOrNull(opts.strikeout, 'strikeout'),
    align,
    value,
    fillColor: null,
    groupId: '',
    locked: false,
    yAxisDirection: 'up'
  };
}

// ------------------------------------------------------------------ eprj3 bridge

function resolveEprj3(eprj3Dir) {
  if (eprj3Dir) {
    const lib = path.join(path.resolve(String(eprj3Dir)), 'scripts', 'lib', 'eprj3.js');
    if (!fs.existsSync(lib)) fail(`easyeda-eprj3 skill not found at --eprj3 path: ${eprj3Dir}`);
    return require(lib);
  }
  // Local bridge resolves JLC_EPRJ3_SKILL / EASYEDA_EPRJ3_SKILL / ~/.dsh/skills/easyeda-eprj3.
  const bridge = require('./eprj3');
  const skillDir = bridge.findEprj3Skill();
  return require(path.join(skillDir, 'scripts', 'lib', 'eprj3.js'));
}

function normalizeProjectDir(dir) {
  const abs = path.resolve(String(dir));
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch (e) {
    fail(`project path does not exist: ${abs}`);
  }
  if (stat.isFile()) {
    if (!/\.(eprj3|eprj2|eprj)$/i.test(abs)) fail(`project path is not an .eprj3 folder project: ${abs}`);
    return path.dirname(abs);
  }
  return abs;
}

function pickSchematic(project, name) {
  const list = Object.values((project.profile && project.profile.schematics) || {});
  if (name !== undefined && name !== null) {
    const hit = list.find((s) => s.name === name);
    if (!hit) fail(`schematic not found: "${name}" (available: ${list.map((s) => s.name).join(', ') || 'none'})`);
    return hit;
  }
  if (list.length === 1) return list[0];
  fail(`pass "schematic" explicitly (available: ${list.map((s) => s.name).join(', ') || 'none'})`);
}

function pickSheet(project, sch, title) {
  const list = Object.values((project.profile && project.profile.sheets) || {})
    .filter((s) => s.schematic_uuid === sch.uuid);
  if (title !== undefined && title !== null) {
    const hit = list.find((s) => s.title === title);
    if (!hit) {
      fail(`sheet not found: "${title}" in schematic "${sch.name}" (available: ${list.map((s) => s.title).join(', ') || 'none'})`);
    }
    return hit;
  }
  if (list.length === 1) return list[0];
  fail(`pass "sheet" explicitly (available in "${sch.name}": ${list.map((s) => s.title).join(', ') || 'none'})`);
}

// ------------------------------------------------------------------ class

class SchGraphics {
  /**
   * @param {object} opts
   * @param {string} opts.dir         project folder (or its .eprj3 index path)
   * @param {string} [opts.schematic] schematic name; optional when the project has exactly one
   * @param {string} [opts.sheet]     sheet title; optional when the schematic has exactly one
   * @param {string} [opts.eprj3]     explicit easyeda-eprj3 skill directory (optional)
   */
  constructor(opts = {}) {
    assertObject(opts, 'openGraphics');
    if (!opts.dir) fail('openGraphics: "dir" (project folder or .eprj3 index path) is required');
    this._E = resolveEprj3(opts.eprj3);
    const projectDir = normalizeProjectDir(opts.dir);
    const project = this._E.Project.load(projectDir);
    const sch = pickSchematic(project, opts.schematic);
    const sheet = pickSheet(project, sch, opts.sheet);
    const file = project.sheetFile(sheet);
    if (!fs.existsSync(file)) {
      fail(`sheet document missing: ${file} (create the project with easyeda-eprj3 init.js/build.js first)`);
    }
    this.page = Object.freeze({
      file,
      projectDir,
      schematic: sch.name,
      sheet: sheet.title,
      uuid: sheet.uuid
    });
    this.records = [];
    this._reload();
  }

  static open(opts) { return new SchGraphics(opts); }

  get file() { return this.page.file; }

  /** Number of records queued for the next commit. */
  get pending() { return this.records.length; }

  _assertPageDoc(lines) {
    const i = this._E.lastDocHeadIndex(lines);
    if (i < 0) fail(`no DOCHEAD found in sheet document: ${this.page.file}`);
    const rec = this._E.parseRecord(lines[i]);
    const body = (rec && rec.body) || {};
    if (body.docType !== 'SCH_PAGE') {
      fail(`last document in ${this.page.file} is ${JSON.stringify(body.docType || null)}, expected "SCH_PAGE"; `
        + 'refusing to append page graphics at EOF');
    }
    if (body.uuid && this.page.uuid && body.uuid !== this.page.uuid) {
      fail(`sheet document uuid mismatch: file has ${body.uuid}, project index has ${this.page.uuid}`);
    }
  }

  _reload() {
    const lines = this._E.readLines(this.page.file);
    this._assertPageDoc(lines);
    this._openMaxZ = this._E.nextMainZIndex(lines) - 1;
    this._nextZ = this._openMaxZ + 1;
  }

  /**
   * Queue one record. `body.zIndex` is assigned automatically (above every
   * existing main-doc record) unless opts.zIndex is given explicitly.
   */
  _push(type, body, opts) {
    const raw = opts && opts.zIndex !== undefined && opts.zIndex !== null ? opts.zIndex : undefined;
    let z;
    const explicit = raw !== undefined;
    if (explicit) {
      z = numberValue(raw, 'zIndex');
      if (!Number.isInteger(z)) fail('zIndex must be an integer');
      if (this._nextZ <= z) this._nextZ = z + 1;
    } else {
      z = this._nextZ;
      this._nextZ += 1;
    }
    const rec = { type, id: this._E.randId(), autoZ: !explicit, body: { ...body, zIndex: z } };
    this.records.push(rec);
    return rec;
  }

  // ---------------------------------------------------------------- primitives

  /**
   * Rectangle (optionally rounded, dashed or filled).
   * Corners: { x1, y1, x2, y2 } (any order) or { x, y, w, h }.
   * Style:   strokeColor '#000000', strokeStyle 'SOLID', strokeWidth 1,
   *          fillColor null (no fill), radius 0, zIndex auto.
   */
  rect(opts = {}) {
    assertObject(opts, 'rect');
    const box = rectBox(opts);
    const radius = rectRadius(opts);
    rejectShapeRotation(opts, 'rect');
    const body = {
      ...commonFields(opts),
      dotX1: box.x1,
      dotY1: box.y1,
      dotX2: box.x2,
      dotY2: box.y2,
      radiusX: radius.radiusX,
      radiusY: radius.radiusY,
      rotation: 0,
      yAxisDirection: 'up',
      ...styleFields(opts)
    };
    this._push('RECT', body, opts);
    return this;
  }

  /**
   * Dashed outer frame / block emphasis rectangle (short-dash, black, width 2).
   * Same options as rect(); pass strokeStyle to override.
   */
  frame(opts = {}) {
    assertObject(opts, 'frame');
    return this.rect({ strokeStyle: STROKE_STYLES.SHORT_DASH, strokeWidth: 2, strokeColor: COLORS.BLACK, ...opts });
  }

  /** Alias for frame(). */
  dashedFrame(opts = {}) { return this.frame(opts); }

  /**
   * Block rectangle with an optional centred label.
   * Options: rect() options + label (string | string[]; arrays become lines),
   * labelColor, labelSize (default 12), labelBold, labelDx, labelDy.
   * The label is a separate TEXT record placed at the rectangle centre with
   * align CENTER_MIDDLE (arrays / "\n" produce multi-line labels).
   */
  block(opts = {}) {
    assertObject(opts, 'block');
    const box = rectBox(opts);
    const z0 = opts.zIndex === undefined || opts.zIndex === null ? undefined : numberValue(opts.zIndex, 'zIndex');
    const rectOpts = {
      x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2,
      strokeColor: opts.strokeColor === undefined ? COLORS.BLACK : opts.strokeColor,
      strokeStyle: opts.strokeStyle,
      strokeWidth: opts.strokeWidth === undefined ? 1 : opts.strokeWidth,
      fillColor: opts.fillColor,
      fillStyle: opts.fillStyle,
      radius: opts.radius,
      radiusX: opts.radiusX,
      radiusY: opts.radiusY,
      locked: opts.locked,
      groupId: opts.groupId,
      zIndex: z0
    };
    // Drop undefined so rect() defaults apply cleanly.
    for (const k of Object.keys(rectOpts)) if (rectOpts[k] === undefined) delete rectOpts[k];
    this.rect(rectOpts);

    if (opts.label !== undefined && opts.label !== null) {
      const cx = (box.x1 + box.x2) / 2 + (opts.labelDx === undefined ? 0 : numberValue(opts.labelDx, 'labelDx'));
      const cy = (box.y1 + box.y2) / 2 + (opts.labelDy === undefined ? 0 : numberValue(opts.labelDy, 'labelDy'));
      this.text({
        x: cx,
        y: cy,
        value: opts.label,
        color: opts.labelColor === undefined ? COLORS.BLACK : opts.labelColor,
        fontSize: opts.labelSize === undefined ? DEFAULT_FONT_SIZE : opts.labelSize,
        align: 'CENTER_MIDDLE',
        fontWeight: opts.labelBold === true ? true : null,
        rotation: 0,
        locked: opts.locked,
        groupId: opts.groupId,
        zIndex: z0 === undefined ? undefined : z0 + 1
      });
    }
    return this;
  }

  /**
   * Polyline / polygon.
   * points: array of [x,y] / {x,y}, or flat [x1,y1,x2,y2,...].
   * closed: default true when filled, false otherwise.
   * startShape / endShape: native end shapes (e.g. 'SOLID_ARROW'); the explicit
   *   arrowHead()/connector() triangles are size-controllable and preferred.
   */
  polyline(opts = {}) {
    assertObject(opts, 'polyline');
    const points = pointsValue(opts.points, 'polyline.points', 2);
    const styles = styleFields(opts);
    const filled = styles.fillStyle !== FILL_STYLES.NONE;
    if (filled && points.length < 3) fail('polyline: fill needs at least 3 points');
    let closed;
    if (opts.closed === undefined || opts.closed === null) closed = filled;
    else if (typeof opts.closed === 'boolean') closed = opts.closed;
    else fail('polyline: closed must be a boolean');
    const body = {
      ...commonFields(opts),
      points,
      closed,
      yAxisDirection: 'up',
      ...styles
    };
    const startShape = shapeValue(opts.startShape, 'startShape');
    const endShape = shapeValue(opts.endShape, 'endShape');
    if (startShape !== undefined) body.startShape = startShape;
    if (endShape !== undefined) body.endShape = endShape;
    this._push('POLY', body, opts);
    return this;
  }

  /** Straight line segment ({ x1, y1, x2, y2 } or { from, to }) — a 2-point POLY. */
  line(opts = {}) {
    assertObject(opts, 'line');
    let a; let b;
    if (['x1', 'y1', 'x2', 'y2'].every((k) => opts[k] !== undefined)) {
      a = pointValue([opts.x1, opts.y1], 'line start (x1,y1)');
      b = pointValue([opts.x2, opts.y2], 'line end (x2,y2)');
    } else if (opts.from !== undefined && opts.to !== undefined) {
      a = pointValue(opts.from, 'line.from');
      b = pointValue(opts.to, 'line.to');
    } else {
      fail('line: give x1, y1, x2, y2 or from/to points');
    }
    const rest = { ...opts };
    for (const k of ['x1', 'y1', 'x2', 'y2', 'from', 'to']) delete rest[k];
    return this.polyline({ ...rest, points: [a, b], closed: false });
  }

  /**
   * Free text.
   * Options: x, y, value (string; "\n" or string[] for multiple lines),
   * color (default '#000000'), fontSize (default 12; eprj3 units),
   * align (default 'LEFT_MIDDLE'; see ALIGNS), rotation (degrees CCW, default 0),
   * fontFamily (default null = client default), fontWeight / italic / underline /
   * strikeout (true|false|null).
   *
   * Alignment anchor semantics (verified in client 4.1.128, Y-up page):
   *   LEFT_x / CENTER_x / RIGHT_x : anchor at the left / horizontal centre / right edge
   *   *_TOP    : anchor at the top edge of the text block (text hangs below, −Y)
   *   *_MIDDLE : anchor at the vertical middle
   *   *_BOTTOM : anchor at the bottom edge (text sits above, +Y)
   * So CENTER_MIDDLE at the centre of a rect centres a label; CENTER_BOTTOM at
   * a connector's y sits the label above the connector.
   */
  text(opts = {}) {
    assertObject(opts, 'text');
    const body = textBody(opts);
    this._push('TEXT', body, opts);
    return this;
  }

  /** Circle icon primitive: { cx, cy, r, ...styles }. */
  circle(opts = {}) {
    assertObject(opts, 'circle');
    rejectShapeRotation(opts, 'circle');
    const body = {
      ...commonFields(opts),
      centerX: numberValue(opts.cx, 'circle.cx'),
      centerY: numberValue(opts.cy, 'circle.cy'),
      radius: lengthValue(opts.r, 'circle.r'),
      yAxisDirection: 'up',
      ...styleFields(opts)
    };
    this._push('CIRCLE', body, opts);
    return this;
  }

  /** Ellipse icon primitive: { cx, cy, rx, ry, ...styles }. */
  ellipse(opts = {}) {
    assertObject(opts, 'ellipse');
    rejectShapeRotation(opts, 'ellipse');
    const body = {
      ...commonFields(opts),
      centerX: numberValue(opts.cx, 'ellipse.cx'),
      centerY: numberValue(opts.cy, 'ellipse.cy'),
      radiusX: lengthValue(opts.rx, 'ellipse.rx'),
      radiusY: lengthValue(opts.ry, 'ellipse.ry'),
      rotation: 0,
      yAxisDirection: 'up',
      ...styleFields(opts)
    };
    this._push('ELLIPSE', body, opts);
    return this;
  }

  /**
   * Three-point arc (a point the arc passes through, NOT the centre).
   * { start: [x,y], mid: [x,y], end: [x,y] } or
   * { startX, startY, referX, referY, endX, endY }.
   */
  arc(opts = {}) {
    assertObject(opts, 'arc');
    let start; let mid; let end;
    if (opts.start !== undefined || opts.mid !== undefined || opts.end !== undefined) {
      start = pointValue(opts.start, 'arc.start');
      mid = pointValue(opts.mid, 'arc.mid');
      end = pointValue(opts.end, 'arc.end');
    } else {
      start = pointValue([opts.startX, opts.startY], 'arc start (startX,startY)');
      mid = pointValue([opts.referX, opts.referY], 'arc refer (referX,referY)');
      end = pointValue([opts.endX, opts.endY], 'arc end (endX,endY)');
    }
    const same = (a, b) => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
    if (same(start, mid) || same(mid, end) || same(start, end)) {
      fail('arc: start, mid (refer) and end must be three distinct points');
    }
    const cross = (mid.x - start.x) * (end.y - start.y) - (mid.y - start.y) * (end.x - start.x);
    if (Math.abs(cross) < 1e-9) fail('arc: start, mid (refer) and end must not be collinear');
    const body = {
      ...commonFields(opts),
      startX: start.x,
      startY: start.y,
      referX: mid.x,
      referY: mid.y,
      endX: end.x,
      endY: end.y,
      yAxisDirection: 'up',
      ...styleFields(opts)
    };
    this._push('ARC', body, opts);
    return this;
  }

  // ---------------------------------------------------------------- arrows

  /**
   * Solid filled triangle arrowhead (a closed POLY with a solid fill).
   * Options:
   *   tip       [x,y] / {x,y} (required) — the point the arrow points to
   *   from      [x,y] / {x,y} — a point behind the tip (direction = tip − from)
   *   direction [dx,dy]       — direction vector (alternative to from)
   *   angle     degrees       — CCW from +X (alternative to from/direction)
   *   length    default 12    — arrowhead length along the direction
   *   width     default 8     — full width across the base
   *   color     default '#000000' — fill and outline colour
   *   strokeWidth default 1   — same-colour outline width
   *   zIndex    auto          — placed above the preceding polyline
   */
  arrowHead(opts = {}) {
    assertObject(opts, 'arrowHead');
    let tip;
    if (opts.tip !== undefined) tip = pointValue(opts.tip, 'arrowHead.tip');
    else if (opts.tipX !== undefined && opts.tipY !== undefined) tip = pointValue([opts.tipX, opts.tipY], 'arrowHead.tip');
    else fail('arrowHead: tip is required as [x,y], {x,y} or tipX/tipY');

    let dir;
    if (opts.from !== undefined && opts.from !== null) {
      const from = pointValue(opts.from, 'arrowHead.from');
      dir = normDir(tip.x - from.x, tip.y - from.y, 'arrowHead.from');
    } else if (opts.direction !== undefined && opts.direction !== null) {
      const d = pointValue(opts.direction, 'arrowHead.direction');
      dir = normDir(d.x, d.y, 'arrowHead.direction');
    } else if (opts.angle !== undefined && opts.angle !== null) {
      const a = (numberValue(opts.angle, 'arrowHead.angle') * Math.PI) / 180;
      dir = { x: Math.cos(a), y: Math.sin(a) };
    } else {
      fail('arrowHead: give "from" point, "direction" vector or "angle" (degrees, CCW from +X)');
    }

    const length = opts.length === undefined || opts.length === null ? 12 : lengthValue(opts.length, 'arrowHead.length');
    const width = opts.width === undefined || opts.width === null ? 8 : lengthValue(opts.width, 'arrowHead.width');
    const color = opts.color === undefined ? COLORS.BLACK : colorValue(opts.color, 'arrowHead.color');
    const strokeColor = opts.strokeColor === undefined ? color : colorValue(opts.strokeColor, 'arrowHead.strokeColor');
    const strokeWidth = opts.strokeWidth === undefined || opts.strokeWidth === null
      ? 1
      : lengthValue(opts.strokeWidth, 'arrowHead.strokeWidth');

    const base = { x: tip.x - dir.x * length, y: tip.y - dir.y * length };
    const half = width / 2;
    const perp = { x: -dir.y, y: dir.x };
    const points = [
      { x: tip.x, y: tip.y },
      { x: base.x + perp.x * half, y: base.y + perp.y * half },
      { x: base.x - perp.x * half, y: base.y - perp.y * half }
    ];
    const body = {
      ...commonFields(opts),
      points,
      closed: true,
      yAxisDirection: 'up',
      strokeColor,
      strokeStyle: STROKE_STYLES.SOLID,
      fillColor: color,
      strokeWidth,
      fillStyle: FILL_STYLES.SOLID
    };
    this._push('POLY', body, opts);
    return this;
  }

  /** Alias for arrowHead(). */
  arrow(opts = {}) { return this.arrowHead(opts); }

  /**
   * Connector = polyline + solid arrowhead(s).
   * Options:
   *   points      required; [[x,y], ...] or flat [x1,y1,...]
   *   color       default '#000000' (line + heads)
   *   strokeWidth default 2
   *   strokeStyle default 'SOLID'
   *   head        true (default) | false | { length, width, color }
   *   headLength / headWidth   shorthand for head.{length,width} (default 12 / 8)
   *   headColor   override head colour (default = color)
   *   startHead   false (default) | true | { length, width, color }
   *   startHeadLength / startHeadWidth / startHeadColor
   *   zIndex      auto (line first, heads one layer above)
   *
   * The line is trimmed to the base of each arrowhead so thick strokes do not
   * poke through the triangle tip.  Arrowheads should fit inside the end
   * segments; if a segment is shorter than the head, the triangle overlaps it.
   */
  connector(opts = {}) {
    assertObject(opts, 'connector');
    const pts = pointsValue(opts.points, 'connector.points', 2);
    const color = opts.color === undefined ? COLORS.BLACK : colorValue(opts.color, 'connector.color');
    const strokeWidth = opts.strokeWidth === undefined || opts.strokeWidth === null
      ? 2
      : lengthValue(opts.strokeWidth, 'connector.strokeWidth');
    let strokeStyle;
    if (opts.strokeStyle === undefined) strokeStyle = STROKE_STYLES.SOLID;
    else if (opts.strokeStyle === null) strokeStyle = null;
    else strokeStyle = enumValue(opts.strokeStyle, STROKE_STYLE_VALUES, 'connector.strokeStyle');

    const endRaw = opts.head;
    if (!(endRaw === undefined || endRaw === true || endRaw === false || endRaw === null || typeof endRaw === 'object')) {
      fail('connector.head must be true, false or an object { length, width, color }');
    }
    const endEnabled = !(endRaw === false || endRaw === null);
    const endSpec = endRaw && typeof endRaw === 'object' ? endRaw : {};
    const startRaw = opts.startHead;
    if (!(startRaw === undefined || startRaw === true || startRaw === false || startRaw === null || typeof startRaw === 'object')) {
      fail('connector.startHead must be true, false or an object { length, width, color }');
    }
    const startEnabled = !(startRaw === undefined || startRaw === false || startRaw === null);
    const startSpec = startRaw && typeof startRaw === 'object' ? startRaw : {};

    const endLength = endEnabled ? lengthValue(endSpec.length ?? opts.headLength ?? 12, 'connector.head.length') : 0;
    const endWidth = endEnabled ? lengthValue(endSpec.width ?? opts.headWidth ?? 8, 'connector.head.width') : 0;
    const endColor = endSpec.color ?? opts.headColor ?? color;
    const startLength = startEnabled ? lengthValue(startSpec.length ?? opts.startHeadLength ?? 12, 'connector.startHead.length') : 0;
    const startWidth = startEnabled ? lengthValue(startSpec.width ?? opts.startHeadWidth ?? 8, 'connector.startHead.width') : 0;
    const startColor = startSpec.color ?? opts.startHeadColor ?? opts.headColor ?? color;

    const bodyPts = pts.map((p) => ({ x: p.x, y: p.y }));
    let endArrow = null;
    let startArrow = null;

    if (endEnabled) {
      const tip = pts[pts.length - 1];
      let prev = null;
      for (let i = pts.length - 2; i >= 0; i -= 1) {
        if (pts[i].x !== tip.x || pts[i].y !== tip.y) { prev = pts[i]; break; }
      }
      if (!prev) fail('connector: end arrowhead needs a non-zero final segment');
      const dir = normDir(tip.x - prev.x, tip.y - prev.y, 'connector final segment');
      const dist = Math.hypot(tip.x - prev.x, tip.y - prev.y);
      if (dist > endLength) bodyPts[bodyPts.length - 1] = { x: tip.x - dir.x * endLength, y: tip.y - dir.y * endLength };
      endArrow = { tip: { x: tip.x, y: tip.y }, dir, length: endLength, width: endWidth, color: endColor };
    }
    if (startEnabled) {
      const tip = pts[0];
      let next = null;
      for (let i = 1; i < pts.length; i += 1) {
        if (pts[i].x !== tip.x || pts[i].y !== tip.y) { next = pts[i]; break; }
      }
      if (!next) fail('connector: start arrowhead needs a non-zero first segment');
      const dir = normDir(tip.x - next.x, tip.y - next.y, 'connector first segment');
      const dist = Math.hypot(tip.x - next.x, tip.y - next.y);
      if (dist > startLength) bodyPts[0] = { x: tip.x - dir.x * startLength, y: tip.y - dir.y * startLength };
      startArrow = { tip: { x: tip.x, y: tip.y }, dir, length: startLength, width: startWidth, color: startColor };
    }

    const z0 = opts.zIndex === undefined || opts.zIndex === null ? undefined : numberValue(opts.zIndex, 'connector.zIndex');
    this.polyline({
      points: bodyPts,
      closed: false,
      strokeColor: color,
      strokeStyle,
      strokeWidth,
      locked: opts.locked,
      groupId: opts.groupId,
      zIndex: z0
    });
    if (endArrow) {
      this.arrowHead({
        tip: endArrow.tip,
        direction: [endArrow.dir.x, endArrow.dir.y],
        length: endArrow.length,
        width: endArrow.width,
        color: endArrow.color,
        locked: opts.locked,
        groupId: opts.groupId,
        zIndex: z0 === undefined ? undefined : z0 + 1
      });
    }
    if (startArrow) {
      this.arrowHead({
        tip: startArrow.tip,
        direction: [startArrow.dir.x, startArrow.dir.y],
        length: startArrow.length,
        width: startArrow.width,
        color: startArrow.color,
        locked: opts.locked,
        groupId: opts.groupId,
        zIndex: z0 === undefined ? undefined : z0 + 2
      });
    }
    return this;
  }

  /** Alias for connector() — "a polyline with a solid arrow". */
  arrowPath(opts = {}) { return this.connector(opts); }

  // ---------------------------------------------------------------- output

  /**
   * Build the exact record lines that commit() would append, without writing.
   * Returns { ok, file, page, records:[{type,id,ticket,zIndex}], lines:[string] }.
   * Tickets and zIndexes are recomputed from the current file, so the plan is
   * valid even if the page changed since openGraphics().
   */
  plan() {
    const lines = this._E.readLines(this.page.file);
    this._assertPageDoc(lines);
    const maxZ = this._E.nextMainZIndex(lines) - 1;
    // If another writer appended records after we opened, shift our auto
    // zIndexes above the new top; explicit zIndexes are the caller's choice.
    const delta = Math.max(0, maxZ - this._openMaxZ);
    let ticket = this._E.maxTicketOfLines(lines) + 1;
    const out = [];
    const records = [];
    for (const rec of this.records) {
      const zIndex = rec.autoZ ? rec.body.zIndex + delta : rec.body.zIndex;
      const body = { ...rec.body, zIndex };
      const t = ticket;
      ticket += 1;
      out.push(this._E.formatRecord({ type: rec.type, ticket: t, id: rec.id }, body));
      records.push({ type: rec.type, id: rec.id, ticket: t, zIndex });
    }
    return { ok: true, file: this.page.file, page: this.page, records, lines: out };
  }

  /** Formatted record lines for the queued graphics (dry-run helper). */
  toLines() { return this.plan().lines; }

  /**
   * Append all queued records to the sheet document in one atomic write
   * (temp file + rename, LF line endings, DOCHEAD tickets normalised), then
   * reset the queue.  Returns { ok, file, added, byType, records }.
   */
  commit() {
    const built = this.plan();
    if (built.lines.length) {
      const lines = this._E.readLines(this.page.file);
      this._assertPageDoc(lines);
      this._E.writeLines(this.page.file, lines.concat(built.lines));
    }
    this.records = [];
    this._reload();
    const byType = {};
    for (const r of built.records) byType[r.type] = (byType[r.type] || 0) + 1;
    return { ok: true, file: this.page.file, added: built.records.length, byType, records: built.records };
  }

  /** Count existing graphic records in the page's main document, by type. */
  existingGraphics() {
    const lines = this._E.readLines(this.page.file);
    const start = this._E.lastDocHeadIndex(lines) + 1;
    const counts = {};
    for (let i = start; i < lines.length; i += 1) {
      const r = this._E.parseRecord(lines[i]);
      if (!r || !GRAPHIC_TYPES.includes(r.type)) continue;
      counts[r.type] = (counts[r.type] || 0) + 1;
    }
    return counts;
  }

  /**
   * Read back this page's graphic records from disk.
   * Returns an array of { type, id, ticket, body } (main doc only).
   */
  readGraphics() {
    const lines = this._E.readLines(this.page.file);
    const start = this._E.lastDocHeadIndex(lines) + 1;
    const out = [];
    for (let i = start; i < lines.length; i += 1) {
      const r = this._E.parseRecord(lines[i]);
      if (!r || !GRAPHIC_TYPES.includes(r.type)) continue;
      out.push({ type: r.type, id: r.id, ticket: r.ticket, body: r.body });
    }
    return out;
  }
}

/** Convenience factory: `openGraphics({ dir, schematic, sheet })`. */
function openGraphics(opts) { return new SchGraphics(opts); }

module.exports = {
  SchGraphics,
  openGraphics,
  UNITS,
  A4,
  COLORS,
  DEFAULT_FONT_SIZE,
  STROKE_STYLES,
  FILL_STYLES,
  ALIGNS,
  END_SHAPES
};
