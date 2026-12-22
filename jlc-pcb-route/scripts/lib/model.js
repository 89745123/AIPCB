'use strict';
/**
 * model.js — normalise a board input (pads, rules, net classes) and resolve
 * endpoints/escape directions for the two-point router.
 *
 * Input units: mil (EasyEDA Pro PCB data units). PCB y is up.
 */

const { norm } = require('./geom');

const DEFAULT_RULES = {
  clearance: 6,
  trackWidth: 6,
  edgeClearance: 12,
  minDrill: 12,
  minRing: 6,
  minAngle: 45,
  viaDiameter: 24,
  viaDrill: 12,
  escapeExtra: 20,
  chamfer: 25,
};

const DEFAULT_CLASSES = {
  power: {
    width: 24, layerPolicy: 'outer', preferLayer: 1, maxVias: 4,
    bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2,
  },
  high_speed: {
    width: 12, layerPolicy: 'outer', preferLayer: 1, maxVias: 0,
    bend90: 8, bend45: 1, viaCost: 100, stylePenalty: 2,
  },
  signal: {
    width: 10, layerPolicy: 'any', preferLayer: 1, maxVias: 4,
    bend90: 12, bend45: 2, viaCost: 60, stylePenalty: 2,
  },
};

const DIRS = {
  E: [1, 0], W: [-1, 0], N: [0, 1], S: [0, -1],
  right: [1, 0], left: [-1, 0], up: [0, 1], down: [0, -1],
  NE: [Math.SQRT1_2, Math.SQRT1_2], NW: [-Math.SQRT1_2, Math.SQRT1_2],
  SE: [Math.SQRT1_2, -Math.SQRT1_2], SW: [-Math.SQRT1_2, -Math.SQRT1_2],
  ne: [Math.SQRT1_2, Math.SQRT1_2], nw: [-Math.SQRT1_2, Math.SQRT1_2],
  se: [Math.SQRT1_2, -Math.SQRT1_2], sw: [-Math.SQRT1_2, -Math.SQRT1_2],
};

function parseDir(d) {
  if (!d) return null;
  if (Array.isArray(d)) {
    const v = norm({ x: Number(d[0]), y: Number(d[1]) });
    if (!v.x && !v.y) return null;
    // cardinal or 45° diagonal pull-out (diagonal escapes support QFP-style fan-out)
    if (Math.abs(v.x) > 1e-6 && Math.abs(v.y) > 1e-6) {
      if (Math.abs(Math.abs(v.x) - Math.abs(v.y)) <= 0.05) {
        const k = Math.SQRT1_2;
        return [Math.sign(v.x) * k, Math.sign(v.y) * k];
      }
    }
    if (Math.abs(v.x) >= Math.abs(v.y)) return [Math.sign(v.x), 0];
    return [0, Math.sign(v.y)];
  }
  const s = String(d).trim().toLowerCase();
  const hit = DIRS[d] || DIRS[s] || DIRS[s[0]];
  if (hit) return [hit[0], hit[1]];
  throw new Error(`unsupported direction "${d}" (use E/W/N/S or [dx,dy])`);
}

function dirName(d) {
  if (!d) return null;
  const x = d[0] || 0, y = d[1] || 0;
  if (Math.abs(x) > 1e-6 && Math.abs(y) > 1e-6) {
    return (y > 0 ? 'N' : 'S') + (x > 0 ? 'E' : 'W');
  }
  if (x > 0) return 'E';
  if (x < 0) return 'W';
  if (y > 0) return 'N';
  if (y < 0) return 'S';
  return null;
}

function layerList(board) {
  const n = Number(board.layers) || 2;
  const arr = [];
  for (let i = 1; i <= n; i++) arr.push(i);
  return arr;
}

function outerLayers(board) {
  const all = layerList(board);
  if (all.length <= 2) return all;
  return [all[0], all[all.length - 1]];
}

class Model {
  constructor(input) {
    if (!input || typeof input !== 'object') throw new Error('input must be an object');
    this.raw = input;
    this.name = input.name || 'board';
    this.desc = input.desc || '';
    this.board = Object.assign({ width: 0, height: 0, layers: 2, keepouts: [] }, input.board || {});
    this.board.layers = Number(this.board.layers) || 2;
    this.board.keepouts = (this.board.keepouts || []).map((k, i) => ({
      name: k.name || `keepout-${i + 1}`,
      x1: Math.min(Number(k.x1), Number(k.x2)),
      y1: Math.min(Number(k.y1), Number(k.y2)),
      x2: Math.max(Number(k.x1), Number(k.x2)),
      y2: Math.max(Number(k.y1), Number(k.y2)),
      layers: Array.isArray(k.layers) && k.layers.length ? k.layers.map(Number) : undefined,
      notes: k.notes || '',
    }));
    this.rules = Object.assign({}, DEFAULT_RULES, input.rules || {});
    this.netClasses = Object.assign({}, DEFAULT_CLASSES, input.netClasses || {});
    this.netsRaw = input.nets || {};
    this.allLayers = layerList(this.board);
    this.outer = outerLayers(this.board);

    // normalise pads: unique ids, layer, net, exit
    this.pads = [];
    const seen = new Map();
    for (const raw of (input.pads || [])) {
      const ref = String(raw.ref || raw.id || '?');
      const num = String(raw.num ?? raw.pad ?? '');
      let id = raw.id || (num !== '' ? `${ref}.${num}` : ref);
      if (seen.has(id)) {
        const n = seen.get(id) + 1;
        seen.set(id, n);
        id = `${id}#${n}`;
      } else seen.set(id, 1);
      const p = {
        id,
        ref,
        num,
        net: raw.net == null ? '' : String(raw.net),
        x: Number(raw.x), y: Number(raw.y),
        w: Number(raw.w) || 0, h: Number(raw.h) || 0,
        layer: Number(raw.layer) || 1,
        shape: raw.shape || 'rect',
        exit: parseDir(raw.exit),
        component: raw.component || null,
        raw,
      };
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error(`pad ${id} has invalid x/y`);
      this.pads.push(p);
    }
    this.padsById = new Map(this.pads.map(p => [p.id, p]));
    this._deriveExits();
    this._derivePolicyCache();
  }

  /** Derive pad exit directions from the component bbox centre (outward). */
  _deriveExits() {
    const byRef = new Map();
    for (const p of this.pads) {
      if (!byRef.has(p.ref)) byRef.set(p.ref, []);
      byRef.get(p.ref).push(p);
    }
    for (const [ref, list] of byRef) {
      const xs = list.map(p => p.x), ys = list.map(p => p.y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const halfW = Math.max((Math.max(...xs) - Math.min(...xs)) / 2, 1);
      const halfH = Math.max((Math.max(...ys) - Math.min(...ys)) / 2, 1);
      for (const p of list) {
        if (p.exit) continue;
        const dx = (p.x - cx) / halfW, dy = (p.y - cy) / halfH;
        // prefer the horizontal axis on ties (with float tolerance)
        if (Math.abs(dx) >= Math.abs(dy) - 1e-6) p.exit = dx >= 0 ? [1, 0] : [-1, 0];
        else p.exit = dy >= 0 ? [0, 1] : [0, -1];
      }
    }
  }

  _derivePolicyCache() { this._policy = new Map(); }

  pad(id) { return this.padsById.get(id); }

  /** Merged policy for a net: class defaults -> net entry. */
  policy(net) {
    if (this._policy.has(net)) return this._policy.get(net);
    const spec = this.netsRaw[net] || {};
    const cls = spec.class || spec.netClass || 'signal';
    if (!this.netClasses[cls]) throw new Error(`net "${net}" uses unknown class "${cls}"`);
    const pol = Object.assign({}, this.netClasses[cls], spec, { net, cls });
    if (pol.width == null) pol.width = this.rules.trackWidth;
    // resolve allowed connector layers (outer layers only when requested)
    let layers;
    if (pol.layerPolicy === 'top') layers = [1];
    else if (pol.layerPolicy === 'bottom') layers = [this.allLayers[this.allLayers.length - 1]];
    else if (pol.layerPolicy === 'outer') layers = this.outer.slice();
    else layers = this.allLayers.slice();
    const prefer = Number(pol.preferLayer) || layers[0];
    layers = [prefer, ...layers.filter(l => l !== prefer)];
    pol.connectorLayers = layers;
    pol.preferLayer = prefer;
    pol.escapeExtra = Number.isFinite(Number(pol.escapeExtra)) ? Number(pol.escapeExtra) : this.rules.escapeExtra;
    pol.bend90 = Number.isFinite(Number(pol.bend90)) ? Number(pol.bend90) : 12;
    pol.bend45 = Number.isFinite(Number(pol.bend45)) ? Number(pol.bend45) : 2;
    pol.viaCost = Number.isFinite(Number(pol.viaCost)) ? Number(pol.viaCost) : 60;
    pol.stylePenalty = Number.isFinite(Number(pol.stylePenalty)) ? Number(pol.stylePenalty) : 2;
    pol.maxVias = Number.isFinite(Number(pol.maxVias)) ? Number(pol.maxVias) : 4;
    this._policy.set(net, pol);
    return pol;
  }

  /**
   * Resolve a plan endpoint ("U1.14" or [x,y]) to a point descriptor.
   * Coordinate endpoints have no pad, no stub, and live on `layer`.
   */
  endpoint(ref, opts = {}) {
    if (Array.isArray(ref)) {
      const x = Number(ref[0]), y = Number(ref[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`bad coordinate endpoint ${JSON.stringify(ref)}`);
      return {
        kind: 'point', id: `@${x},${y}`, x, y, layer: Number(opts.layer) || null,
        w: 0, h: 0, net: opts.net || '', exit: parseDir(opts.exit), label: opts.label || null,
      };
    }
    const p = typeof ref === 'string' ? this.pad(ref) : this.pad(ref && ref.id);
    if (!p) throw new Error(`unknown pad "${ref}"`);
    return {
      kind: 'pad', id: p.id, ref: p.ref, num: p.num, x: p.x, y: p.y,
      w: p.w, h: p.h, layer: p.layer, net: p.net,
      exit: opts.exit ? parseDir(opts.exit) : p.exit,
      label: p.id,
    };
  }
}

module.exports = { Model, DEFAULT_RULES, DEFAULT_CLASSES, parseDir, dirName, layerList, outerLayers };
