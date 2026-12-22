'use strict';

/**
 * Optional build-time preload for easyeda-eprj3 build.js when a design carries
 * temporary two-pin net-tie placeholders (Designator NT1..NTn) that will be
 * replaced by the built-in SHORT special symbol afterwards.
 *
 * Why: the stock layout geometry adds a designator/name band above every part
 * (y..y+34).  A compact interface-map column places net ties 14 units apart,
 * so those never-rendered bands would (a) trigger L001 false overlaps, (b) push
 * the page to A3 and (c) make L008 grid warnings.  The placeholder net ties are
 * swapped for SHORT (no designator/name) in postprocess, so their label band
 * must not be counted.
 *
 * Usage:
 *   set JLC_EPRJ3_SKILL=<path-to-easyeda-eprj3>   (optional; auto-detected)
 *   node --require scripts/net-tie-preload.cjs <easyeda-eprj3>/scripts/build.js ...
 *
 * Only symbols with the SHORT net-tie signature (2 pins, length 5, at x ±10,
 * tiny 10x6 body) are changed; every other part uses the stock extent.
 */

const os = require('node:os');
const path = require('node:path');

function findEprj3() {
  const candidates = [];
  for (const key of ['JLC_EPRJ3_SKILL', 'EASYEDA_EPRJ3_SKILL']) {
    if (process.env[key]) candidates.push(process.env[key]);
  }
  candidates.push(path.join(os.homedir(), '.dsh', 'skills', 'easyeda-eprj3'));
  candidates.push(path.join(os.homedir(), '.claude', 'skills', 'easyeda-eprj3'));
  for (const c of candidates) {
    const dir = path.resolve(c);
    if (require('node:fs').existsSync(path.join(dir, 'scripts', 'build.js'))) return dir;
  }
  throw new Error('net-tie-preload: easyeda-eprj3 not found; set JLC_EPRJ3_SKILL');
}

const skillDir = findEprj3();
const designPath = path.join(skillDir, 'scripts', 'lib', 'design.js');
const geomPath = path.join(skillDir, 'scripts', 'lib', 'geom.js');
const D = require(designPath);
const G = require(geomPath);
const original = D.partExtent;

function isNetTie(sym) {
  const pins = (sym && sym.pins) || [];
  if (pins.length !== 2) return false;
  if (!pins.every((p) => Number(p.length) === 5)) return false;
  const xs = pins.map((p) => Number(p.x)).sort((a, b) => a - b);
  if (xs[0] !== -10 || xs[1] !== 10) return false;
  // The build-library form has bbox [-5,-3,5,3]; lint sees partView() with the
  // degenerate pin bbox [-10,0,10,0].  Accept both.
  const b = sym.bbox || {};
  return Number(b.x1) >= -11 && Number(b.x2) <= 11 && Number(b.y1) >= -4 && Number(b.y2) <= 4;
}

D.partExtent = function partExtent(sym, x, y, rotation) {
  if (!isNetTie(sym)) return original(sym, x, y, rotation);
  const pts = [];
  const b = sym.bbox;
  if (b) {
    for (const [cx, cy] of [[b.x1, b.y1], [b.x2, b.y1], [b.x2, b.y2], [b.x1, b.y2]]) {
      const r = G.rotate(cx, cy, rotation || 0);
      pts.push({ x: x + r.x, y: y + r.y });
    }
  }
  for (const p of sym.pins) {
    pts.push(G.pinTip(p, x, y, rotation || 0));
    const base = G.rotate(p.x, p.y, rotation || 0);
    pts.push({ x: x + base.x, y: y + base.y });
  }
  if (!pts.length) pts.push({ x: x - 10, y: y - 10 }, { x: x + 10, y: y + 10 });
  return G.bboxOfPoints(pts);
};
