'use strict';

/**
 * Clean schematic wiring for the jlc-product-engineer skill.
 *
 * The planner targets the readability failures that show up in AI-authored
 * schematics:
 *
 *   1. long detours — a net port routed in a U-loop instead of sitting next to
 *      its pin with a short straight stub;
 *   2. wires soup / red-dot clutter — every multi-pin net routed as one long
 *      bus across the page;
 *   3. stacked or repeated net labels — several same-name labels piled on one
 *      coordinate, or redundant labels on a wire already named by a flag/port.
 *
 * Style (matches the reference pages the user supplied):
 *   - PORT: placed adjacent to its pin on the outward side, one straight stub,
 *     wire carries no visible label (the port names the net).
 *   - DIRECT (two pins, no port/flag, close): one short straight/L wire; one
 *     clean label (or none if the net is named elsewhere).
 *   - LABEL: pins of a net are grouped with short tie wires where they are
 *     aligned/adjacent; each remaining pin gets a short stub + net label (or a
 *     power flag for ONE cluster per power net per page).  Same-name labels on
 *     different stubs are normal and allowed; they must never overlap.
 *   - BUS (opt-in, e.g. the WS2812B 5V/GND rails): one physical tree per net
 *     with one power flag, no wire labels.
 *
 * The planner returns wires/flags/ports plus label anchors; the post-build
 * `pke clean` pass fixes port orientation and moves each label to a clear
 * position (using the real built extents, which include designator/value text).
 */

const NC = /^(NC|DNC\d*)$/i;
const DIR = {
  left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1]
};

function rotatePoint(x, y, deg) {
  const d = ((Number(deg) || 0) % 360 + 360) % 360;
  if (d === 90) return [-y, x];
  if (d === 180) return [-x, -y];
  if (d === 270) return [y, -x];
  return [x, y];
}
function roundTo(v, g) { return Math.round(v / g) * g; }
function segLen(a, b) { return Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]); }
function sign(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }

function partBody(part) {
  const b = part && part.bbox;
  if (!b) return null;
  const [px, py, rot] = part.place || [0, 0, 0];
  const cs = [[b.x1, b.y1], [b.x2, b.y1], [b.x2, b.y2], [b.x1, b.y2]]
    .map(([x, y]) => { const [rx, ry] = rotatePoint(x, y, rot); return [px + rx, py + ry]; });
  const xs = cs.map((c) => c[0]);
  const ys = cs.map((c) => c[1]);
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

function pointRectDist(x, y, r) {
  const dx = Math.max(r.x1 - x, 0, x - r.x2);
  const dy = Math.max(r.y1 - y, 0, y - r.y2);
  return Math.hypot(dx, dy);
}
function rectsOverlap(a, b, m = 0) {
  return a.x1 < b.x2 - m && a.x2 > b.x1 + m && a.y1 < b.y2 - m && a.y2 > b.y1 + m;
}
function expandBox(b, m) { return { x1: b.x1 - m, y1: b.y1 - m, x2: b.x2 + m, y2: b.y2 + m }; }

function pointSegmentDist(px, py, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - a[0], py - a[1]);
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

function segmentHitsRect(p1, p2, r) {
  const x1 = Math.min(p1[0], p2[0]);
  const x2 = Math.max(p1[0], p2[0]);
  const y1 = Math.min(p1[1], p2[1]);
  const y2 = Math.max(p1[1], p2[1]);
  return x1 < r.x2 && x2 > r.x1 && y1 < r.y2 && y2 > r.y1;
}

function segmentsCross(a1, a2, b1, b2) {
  // Proper crossing or collinear overlap between two axis-aligned segments.
  const ah = a1[1] === a2[1];
  const bh = b1[1] === b2[1];
  if (ah && bh) {
    if (a1[1] !== b1[1]) return false;
    const overlap = Math.min(Math.max(a1[0], a2[0]), Math.max(b1[0], b2[0])) - Math.max(Math.min(a1[0], a2[0]), Math.min(b1[0], b2[0]));
    return overlap > 0.5;
  }
  if (!ah && !bh) {
    if (a1[0] !== b1[0]) return false;
    const overlap = Math.min(Math.max(a1[1], a2[1]), Math.max(b1[1], b2[1])) - Math.max(Math.min(a1[1], a2[1]), Math.min(b1[1], b2[1]));
    return overlap > 0.5;
  }
  const h1 = ah ? a1 : b1;
  const h2 = ah ? a2 : b2;
  const v1 = ah ? b1 : a1;
  const v2 = ah ? b2 : a2;
  const x = v1[0];
  return x > Math.min(h1[0], h2[0]) + 0.5 && x < Math.max(h1[0], h2[0]) - 0.5
    && v1[1] > Math.min(h1[1], h2[1]) + 0.5 && v1[1] < Math.max(h1[1], h2[1]) - 0.5
    && h1[1] > Math.min(v1[1], v2[1]) + 0.5 && h1[1] < Math.max(v1[1], v2[1]) - 0.5;
}

// --------------------------------------------------------------- binary heap
class Heap {
  constructor(less) { this.a = []; this.less = less; }
  push(v) {
    const a = this.a; a.push(v); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (this.less(a[i], a[p])) { [a[i], a[p]] = [a[p], a[i]]; i = p; } else break; }
  }
  pop() {
    const a = this.a; if (!a.length) return null;
    const top = a[0]; const last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = i * 2 + 1; const r = l + 1; let m = i;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]]; i = m;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

// ------------------------------------------------------------------- router
/**
 * Multi-source A* from every current tree node to `target`.
 * Foreign wires are crossable straight over a non-vertex node (the path jumps
 * a→c, so no wire endpoint lands on the foreign wire). `blocked` holds static
 * obstacles plus marker boxes.
 */
function aStar({ sources, target, blocked, usedAt, bounds, grid, turnPenalty, crossPenalty }) {
  const W = bounds.ix2 - bounds.ix1 + 1;
  const idx = (ix, iy) => (iy - bounds.iy1) * W + (ix - bounds.ix1);
  const key = (ix, iy, d) => `${ix},${iy},${d}`;
  const targetKey = `${target.ix},${target.iy}`;
  void idx;
  if (target.ix < bounds.ix1 || target.ix > bounds.ix2 || target.iy < bounds.iy1 || target.iy > bounds.iy2) return null;
  const dist = new Map();
  const prev = new Map();
  const heap = new Heap((a, b) => a.f < b.f || (a.f === b.f && a.g < b.g));
  for (const s of sources) {
    if (s.ix < bounds.ix1 || s.ix > bounds.ix2 || s.iy < bounds.iy1 || s.iy > bounds.iy2) continue;
    const st = key(s.ix, s.iy, 4);
    dist.set(st, 0);
    heap.push({ f: (Math.abs(s.ix - target.ix) + Math.abs(s.iy - target.iy)) * grid, g: 0, ix: s.ix, iy: s.iy, d: 4 });
  }
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let goal = null;
  while (heap.size) {
    const cur = heap.pop();
    const st = key(cur.ix, cur.iy, cur.d);
    if (dist.get(st) !== cur.g) continue;
    if (`${cur.ix},${cur.iy}` === targetKey) { goal = st; break; }
    for (let d = 0; d < 4; d += 1) {
      const dx = dirs[d][0];
      const dy = dirs[d][1];
      let nx = cur.ix + dx;
      let ny = cur.iy + dy;
      if (nx < bounds.ix1 || nx > bounds.ix2 || ny < bounds.iy1 || ny > bounds.iy2) continue;
      let stepCost = grid;
      const nKey = `${nx},${ny}`;
      if (usedAt.has(nKey)) {
        const info = usedAt.get(nKey);
        if (info.vertex || info.axes.size !== 1) continue;
        const ownerAxis = [...info.axes][0];
        const ourAxis = dy !== 0 ? 'v' : 'h';
        if (ownerAxis === ourAxis) continue;
        nx += dx; ny += dy;
        if (nx < bounds.ix1 || nx > bounds.ix2 || ny < bounds.iy1 || ny > bounds.iy2) continue;
        const landKey = `${nx},${ny}`;
        if (blocked.has(landKey) || usedAt.has(landKey)) continue;
        stepCost = grid * 2 + crossPenalty;
      } else if (blocked.has(nKey)) continue;
      const turn = cur.d !== 4 && cur.d !== d ? turnPenalty : 0;
      const ng = cur.g + stepCost + turn;
      const nst = key(nx, ny, d);
      if (ng < (dist.get(nst) === undefined ? Infinity : dist.get(nst))) {
        dist.set(nst, ng);
        prev.set(nst, st);
        const h = (Math.abs(nx - target.ix) + Math.abs(ny - target.iy)) * grid;
        heap.push({ f: ng + h, g: ng, ix: nx, iy: ny, d });
      }
    }
  }
  if (!goal) return null;
  const path = [];
  let s = goal;
  const seen = new Set();
  while (s !== undefined && s !== null) {
    const [ix, iy] = s.split(',').map(Number);
    path.push([ix, iy]);
    if (seen.has(s)) break;
    seen.add(s);
    s = prev.get(s);
  }
  path.reverse();
  const out = [];
  for (const p of path) { const l = out[out.length - 1]; if (!l || l[0] !== p[0] || l[1] !== p[1]) out.push(p); }
  return out;
}

function compressPath(nodePath, specialNodes, adj) {
  if (nodePath.length <= 2) return nodePath.slice();
  const out = [nodePath[0]];
  const dirOf = (a, b) => {
    if (a[0] === b[0]) return b[1] > a[1] ? 'u' : 'd';
    return b[0] > a[0] ? 'r' : 'l';
  };
  for (let i = 1; i < nodePath.length - 1; i += 1) {
    const prev = nodePath[i - 1];
    const cur = nodePath[i];
    const next = nodePath[i + 1];
    const key = `${cur[0]},${cur[1]}`;
    const deg = (adj.get(key) || new Set()).size;
    if (specialNodes.has(key) || deg !== 2 || dirOf(prev, cur) !== dirOf(cur, next)) out.push(cur);
  }
  out.push(nodePath[nodePath.length - 1]);
  const clean = [];
  for (const p of out) { const l = clean[clean.length - 1]; if (!l || l[0] !== p[0] || l[1] !== p[1]) clean.push(p); }
  return clean;
}

function eulerTrail(rootKey, adj) {
  const traversed = new Set();
  const stack = [{ node: rootKey, iter: 0 }];
  const path = [rootKey];
  while (stack.length) {
    const top = stack[stack.length - 1];
    const nbrs = [...(adj.get(top.node) || [])];
    if (top.iter < nbrs.length) {
      const nxt = nbrs[top.iter];
      top.iter += 1;
      const ek = top.node < nxt ? `${top.node}|${nxt}` : `${nxt}|${top.node}`;
      if (traversed.has(ek)) continue;
      traversed.add(ek);
      stack.push({ node: nxt, iter: 0 });
      path.push(nxt);
    } else {
      stack.pop();
      if (stack.length) path.push(stack[stack.length - 1].node);
    }
  }
  return path;
}

// --------------------------------------------------------------- label boxes
function labelBoxFor(net, x, y) {
  const w = Math.max(10, String(net).length * 5.8 + 4);
  return { x1: x - w / 2, y1: y - 5, x2: x + w / 2, y2: y + 5 };
}
function flagBoxAt(net, x, y, kind) {
  const w = Math.max(14, String(net).length * 5.8 + 4);
  return kind === 'down'
    ? { x1: x - 14, y1: y - 22, x2: x + w + 6, y2: y + 7 }
    : { x1: x - 14, y1: y - 7, x2: x + w + 6, y2: y + 22 };
}

// ------------------------------------------------------------------ planning
function keyOf(sheet, net) { return `${sheet}|${net}`; }

function collectContext(design, geometry, spec) {
  const grid = Number(spec.grid) || 5;
  const partsByRef = new Map();
  const pinByRef = new Map();
  const sheetOfPart = new Map();
  for (let i = 0; i < (design.blocks || []).length; i += 1) {
    const b = design.blocks[i];
    for (const id of b.parts || []) sheetOfPart.set(String(id), b.sheet != null ? Number(b.sheet) : i + 1);
  }
  for (const p of geometry.parts || []) {
    partsByRef.set(String(p.ref), p);
    const sheet = p.sheet != null ? Number(p.sheet) : (sheetOfPart.get(String(p.ref)) || 1);
    for (const pin of p.pins || []) {
      pinByRef.set(`${p.ref}.${pin.num}`, {
        kind: 'pin', ref: p.ref, num: String(pin.num), net: pin.net,
        x: pin.sheetAt[0], y: pin.sheetAt[1], sheet
      });
    }
  }
  const sheetNames = design.sheetNames || [];
  const sheetLabel = (n) => sheetNames[n - 1] || `P${n}`;
  const groups = new Map();
  const touch = (sheet, net) => {
    const k = keyOf(sheet, net);
    if (!groups.has(k)) groups.set(k, { sheet, sheetName: sheetLabel(sheet), net, pins: [], ports: [], flags: [] });
    return groups.get(k);
  };
  for (const pin of pinByRef.values()) {
    if (!pin.net || NC.test(pin.net)) continue;
    touch(pin.sheet, pin.net).pins.push(pin);
  }

  // ---- bus nets (opt-in physical tree); only these use power flags from spec/design
  const busNets = new Set();
  for (const b of spec.busNets || []) {
    const s = String(b);
    if (s.includes('|')) busNets.add(s);
    else {
      const sheets = new Set([...pinByRef.values()].filter((p) => p.net === s).map((p) => p.sheet));
      for (const sh of sheets) busNets.add(keyOf(sh, s));
    }
  }
  const powers = design.powers || {};
  let rawFlags = [];
  if (spec.flags !== undefined) rawFlags = spec.flags || [];
  else rawFlags = (design.sch && design.sch.flags) || [];
  const flags = [];
  for (const f of rawFlags) {
    if (!f || !f.net || !Array.isArray(f.at)) continue;
    let sheet = f.sheet != null ? Number(f.sheet) : null;
    if (sheet == null) {
      const hit = [...pinByRef.values()].find((p) => p.net === f.net);
      sheet = hit ? hit.sheet : 1;
    }
    if (!busNets.has(keyOf(sheet, f.net))) continue;
    const rec = { net: f.net, kind: f.kind === 'down' ? 'down' : 'up', at: [Number(f.at[0]), Number(f.at[1])], sheet };
    flags.push(rec);
    touch(sheet, f.net).flags.push(rec);
  }

  // ---- ports: place next to the declared pin on its outward side
  const ports = [];
  const portGap = Number(spec.portGap) || 75;
  for (const ps of spec.ports || []) {
    if (!ps || !ps.net || !ps.pin) throw new Error('wiring spec port needs {net, pin, kind?, side?, gap?}');
    const pin = pinByRef.get(String(ps.pin));
    if (!pin) throw new Error(`wiring spec port ${ps.net}: pin ${ps.pin} not found in geometry`);
    if (pin.net !== ps.net) throw new Error(`wiring spec port ${ps.net}: pin ${ps.pin} is on net ${pin.net}`);
    const part = partsByRef.get(String(pin.ref));
    const body = partBody(part);
    let side = ps.side;
    if (!side) {
      if (body) {
        if (pin.x <= body.x1) side = 'left';
        else if (pin.x >= body.x2) side = 'right';
        else if (pin.y <= body.y1) side = 'down';
        else side = 'up';
      } else side = 'left';
    }
    if (!DIR[side]) throw new Error(`wiring spec port ${ps.net}: bad side "${side}"`);
    const gap = Number.isFinite(Number(ps.gap)) ? Number(ps.gap) : portGap;
    const at = [pin.x + DIR[side][0] * gap, pin.y + DIR[side][1] * gap];
    const rec = { net: ps.net, kind: ps.kind || 'BI', at, sheet: pin.sheet, side, pin: String(ps.pin) };
    ports.push(rec);
    touch(pin.sheet, ps.net).ports.push(rec);
  }

  for (const g of groups.values()) {
    for (const t of [...g.pins, ...g.ports, ...g.flags]) {
      const x = t.x !== undefined ? t.x : t.at[0];
      const y = t.y !== undefined ? t.y : t.at[1];
      if (x % grid !== 0 || y % grid !== 0) {
        throw new Error(`wiring: terminal ${g.net} at ${x},${y} on sheet ${g.sheet} is not on the ${grid}-unit grid; move the part/port/flag onto the grid`);
      }
    }
  }
  return { groups, pins: pinByRef, partsByRef, flags, ports, sheetLabel, busNets, powers };
}

/** Ordered stub directions for a pin: outward first, then the other sides. */
function pinDirs(pin, partRects, partRef) {
  const own = partRects.find((r) => r.ref === partRef);
  const out = [];
  if (own) {
    if (pin.x <= own.x1) out.push('left');
    else if (pin.x >= own.x2) out.push('right');
    else if (pin.y >= own.y2) out.push('up');
    else if (pin.y <= own.y1) out.push('down');
  }
  for (const d of ['left', 'right', 'up', 'down']) if (!out.includes(d)) out.push(d);
  return out;
}

function planCleanWiring({ design, geometry, spec = {} }) {
  const grid = Number(spec.grid) || 5;
  const directMax = spec.directMax === undefined ? 160 : Number(spec.directMax);
  const tieGap = spec.tieGap === undefined ? 80 : Number(spec.tieGap);
  const maxPortGap = spec.maxPortGap === undefined ? 120 : Number(spec.maxPortGap);
  const ctx = collectContext(design, geometry, spec);
  const sheets = [...new Set([...ctx.groups.values()].map((g) => g.sheet))].sort((a, b) => a - b);
  const allWires = [];
  const labelAnchors = {};
  const report = [];
  const placedFlags = [];

  for (const sheet of sheets) {
    const groupsOnSheet = [...ctx.groups.values()].filter((g) => g.sheet === sheet);
    const parts = (geometry.parts || []).filter((p) => (p.sheet != null ? Number(p.sheet) : 1) === sheet);
    const wires = [];
    const anchors = [];

    // ---- obstacles + bounds
    const partRects = [];
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    const addExt = (x, y) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
    for (const p of parts) {
      const r = partBody(p);
      if (r) { partRects.push({ ...r, ref: p.ref }); addExt(r.x1, r.y1); addExt(r.x2, r.y2); }
      for (const pin of p.pins || []) if (Array.isArray(pin.sheetAt)) addExt(pin.sheetAt[0], pin.sheetAt[1]);
    }
    for (const g of groupsOnSheet) {
      for (const t of [...g.pins, ...g.ports, ...g.flags]) {
        const x = t.x !== undefined ? t.x : t.at[0];
        const y = t.y !== undefined ? t.y : t.at[1];
        addExt(x, y);
      }
    }
    const bx1 = Math.max(15, Math.floor((minX - 80) / grid) * grid);
    const by1 = Math.max(225, Math.floor((minY - 80) / grid) * grid);
    const bx2 = Math.ceil((maxX + 110) / grid) * grid;
    const by2 = Math.ceil((maxY + 80) / grid) * grid;
    const bounds = { ix1: bx1 / grid, iy1: by1 / grid, ix2: bx2 / grid, iy2: by2 / grid };

    const bodyNodes = new Set();
    const pinNodes = new Set();
    const hotspotNodes = new Set();
    const portBoxes = new Map();
    const flagBoxes = new Map();
    const addRectNodes = (set, r) => {
      for (let ix = Math.ceil(r.x1 / grid); ix <= Math.floor(r.x2 / grid); ix += 1) {
        for (let iy = Math.ceil(r.y1 / grid); iy <= Math.floor(r.y2 / grid); iy += 1) set.add(`${ix},${iy}`);
      }
    };
    for (const r of partRects) addRectNodes(bodyNodes, expandBox(r, 6));
    for (const p of parts) for (const pin of p.pins || []) {
      if (!Array.isArray(pin.sheetAt)) continue;
      const k = `${pin.sheetAt[0] / grid},${pin.sheetAt[1] / grid}`;
      pinNodes.add(k); hotspotNodes.add(k);
    }
    const allPorts = groupsOnSheet.flatMap((g) => g.ports);
    const allFlags = groupsOnSheet.flatMap((g) => g.flags);
    for (const p of allPorts) {
      const x = p.at[0]; const y = p.at[1];
      hotspotNodes.add(`${x / grid},${y / grid}`);
      const side = p.side || 'left';
      const r = side === 'left' ? { x1: x - 52, y1: y - 12, x2: x - 5, y2: y + 12 }
        : side === 'right' ? { x1: x + 5, y1: y - 12, x2: x + 52, y2: y + 12 }
          : side === 'up' ? { x1: x - 12, y1: y + 5, x2: x + 12, y2: y + 52 }
            : { x1: x - 12, y1: y - 52, x2: x + 12, y2: y - 5 };
      const set = new Set();
      addRectNodes(set, r);
      portBoxes.set(p, set);
    }
    for (const f of allFlags) {
      const x = f.at[0]; const y = f.at[1];
      hotspotNodes.add(`${x / grid},${y / grid}`);
      const set = new Set();
      addRectNodes(set, flagBoxAt(f.net, x, y, f.kind));
      flagBoxes.set(f, set);
    }
    const staticBlocked = new Set([...bodyNodes, ...pinNodes, ...hotspotNodes]);
    for (const set of portBoxes.values()) for (const k of set) staticBlocked.add(k);
    for (const set of flagBoxes.values()) for (const k of set) staticBlocked.add(k);

    // ---- wire bookkeeping + crossing map for A*
    const usedAt = new Map();
    const markNode = (k, axis, vertex, net) => {
      let info = usedAt.get(k);
      if (!info) { info = { axes: new Set(), vertex: false, net }; usedAt.set(k, info); }
      if (axis) info.axes.add(axis);
      if (vertex) info.vertex = true;
      if (!info.net) info.net = net;
    };
    const registerPolyline = (points, net) => {
      const pts = points || [];
      const vertexKeys = new Set(pts.map((p) => `${p[0] / grid},${p[1] / grid}`));
      for (let i = 1; i < pts.length; i += 1) {
        const [x1, y1] = pts[i - 1]; const [x2, y2] = pts[i];
        const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / grid;
        const axis = y1 === y2 ? 'h' : 'v';
        for (let s = 0; s <= steps; s += 1) {
          const ix = Math.round((x1 + ((x2 - x1) / (steps || 1)) * s) / grid);
          const iy = Math.round((y1 + ((y2 - y1) / (steps || 1)) * s) / grid);
          const k = `${ix},${iy}`;
          markNode(k, axis, vertexKeys.has(k) || s === 0 || s === steps, net);
        }
      }
    };
    const registerTree = (treeNodes, adj, terminals, net) => {
      const termKeys = new Set(terminals.map((t) => `${t.x / grid},${t.y / grid}`));
      for (const k of treeNodes) {
        const nbrs = [...(adj.get(k) || [])];
        let vertex = true; let axis = null;
        if (!termKeys.has(k) && nbrs.length === 2) {
          const [cx, cy] = k.split(',').map(Number);
          const a = nbrs[0].split(',').map(Number);
          const b = nbrs[1].split(',').map(Number);
          if (a[1] === cy && b[1] === cy && (a[0] - cx) * (b[0] - cx) < 0) { vertex = false; axis = 'h'; }
          else if (a[0] === cx && b[0] === cx && (a[1] - cy) * (b[1] - cy) < 0) { vertex = false; axis = 'v'; }
        }
        markNode(k, axis, vertex, net);
      }
      for (const [a, set] of adj) for (const b of set) {
        if (a >= b) continue;
        const [ax, ay] = a.split(',').map(Number);
        const [bx, by] = b.split(',').map(Number);
        const steps = Math.abs(ax - bx) + Math.abs(ay - by);
        if (steps <= 1) continue;
        const axis = ay === by ? 'h' : 'v';
        for (let s = 1; s < steps; s += 1) markNode(`${ax + Math.sign(bx - ax) * s},${ay + Math.sign(by - ay) * s}`, axis, false, net);
      }
    };

    // ---- marker occupancy (label/flag boxes), plus wires so far
    const markerBoxes = []; // {box, ref}
    const placedWires = []; // points arrays
    const markerBlockedNodes = () => {
      const s = new Set();
      for (const m of markerBoxes) {
        const r = expandBox(m.box, 4);
        for (let ix = Math.ceil(r.x1 / grid); ix <= Math.floor(r.x2 / grid); ix += 1) {
          for (let iy = Math.ceil(r.y1 / grid); iy <= Math.floor(r.y2 / grid); iy += 1) s.add(`${ix},${iy}`);
        }
      }
      return s;
    };
    const boxClear = (box, ignoreRef, pinNet) => {
      if (box.x1 < 20 || box.y1 < 220 || box.x2 > bx2 + 40 || box.y2 > by2 + 40) return false;
      for (const r of partRects) if (rectsOverlap(box, expandBox(r, 4))) return false;
      for (const p of allPorts) {
        const side = p.side || 'left';
        const b = side === 'left' ? { x1: p.at[0] - 52, y1: p.at[1] - 12, x2: p.at[0] - 5, y2: p.at[1] + 12 }
          : side === 'right' ? { x1: p.at[0] + 5, y1: p.at[1] - 12, x2: p.at[0] + 52, y2: p.at[1] + 12 }
            : side === 'up' ? { x1: p.at[0] - 12, y1: p.at[1] + 5, x2: p.at[0] + 12, y2: p.at[1] + 52 }
              : { x1: p.at[0] - 12, y1: p.at[1] - 52, x2: p.at[0] + 12, y2: p.at[1] - 5 };
        if (rectsOverlap(box, b)) return false;
      }
      for (const f of allFlags) if (rectsOverlap(box, flagBoxAt(f.net, f.at[0], f.at[1], f.kind))) return false;
      for (const m of markerBoxes) if (m.ref !== ignoreRef && rectsOverlap(box, m.box, 0)) return false;
      // Do not cover pin tips (a flag may contain its own net's pins).
      for (const g of groupsOnSheet) {
        if (pinNet && g.net === pinNet) continue;
        for (const p of g.pins) {
          if (p.x > box.x1 - 2 && p.x < box.x2 + 2 && p.y > box.y1 - 2 && p.y < box.y2 + 2) return false;
        }
      }
      return true;
    };
    const segClearOfParts = (a, b) => {
      for (const r of partRects) if (segmentHitsRect(a, b, expandBox(r, 2))) return false;
      return true;
    };
    const segClearOfWires = (a, b) => {
      for (const pts of placedWires) {
        for (let i = 1; i < pts.length; i += 1) if (segmentsCross(a, b, pts[i - 1], pts[i])) return false;
      }
      return true;
    };
    const segClearOfTerminals = (a, b, net, startPoint) => {
      for (const g of groupsOnSheet) {
        for (const t of [...g.pins, ...g.ports, ...g.flags]) {
          const x = t.x !== undefined ? t.x : t.at[0];
          const y = t.y !== undefined ? t.y : t.at[1];
          if (startPoint && Math.abs(x - startPoint[0]) < 0.5 && Math.abs(y - startPoint[1]) < 0.5) continue;
          if (Math.abs(x - a[0]) < 0.5 && Math.abs(y - a[1]) < 0.5) continue;
          if (Math.abs(x - b[0]) < 0.5 && Math.abs(y - b[1]) < 0.5) {
            if (g.net === net) continue;
            return false;
          }
          const on = (a[0] === b[0] && x === a[0] && y > Math.min(a[1], b[1]) - 0.5 && y < Math.max(a[1], b[1]) + 0.5)
            || (a[1] === b[1] && y === a[1] && x > Math.min(a[0], b[0]) - 0.5 && x < Math.max(a[0], b[0]) + 0.5);
          if (on) return false;
        }
      }
      return true;
    };
    const segClearOfMarkers = (a, b) => {
      for (const m of markerBoxes) if (segmentHitsRect(a, b, expandBox(m.box, 2))) return false;
      for (const p of allPorts) {
        const side = p.side || 'left';
        const box = side === 'left' ? { x1: p.at[0] - 52, y1: p.at[1] - 12, x2: p.at[0] - 5, y2: p.at[1] + 12 }
          : side === 'right' ? { x1: p.at[0] + 5, y1: p.at[1] - 12, x2: p.at[0] + 52, y2: p.at[1] + 12 }
            : side === 'up' ? { x1: p.at[0] - 12, y1: p.at[1] + 5, x2: p.at[0] + 12, y2: p.at[1] + 52 }
              : { x1: p.at[0] - 12, y1: p.at[1] - 52, x2: p.at[0] + 12, y2: p.at[1] - 5 };
        if (segmentHitsRect(a, b, box)) return false;
      }
      for (const f of allFlags) if (segmentHitsRect(a, b, flagBoxAt(f.net, f.at[0], f.at[1], f.kind))) return false;
      return true;
    };
    const ptOnForeignTerminal = (p, ownRefs, ownNet) => {
      for (const g of groupsOnSheet) {
        for (const t of [...g.pins, ...g.ports, ...g.flags]) {
          const x = t.x !== undefined ? t.x : t.at[0];
          const y = t.y !== undefined ? t.y : t.at[1];
          if (g.net === ownNet && ownRefs && ownRefs.has(`${x},${y}`)) continue;
          if (Math.abs(p[0] - x) < 0.5 && Math.abs(p[1] - y) < 0.5) {
            if (g.net === ownNet) continue;
            return true;
          }
        }
      }
      return false;
    };

    const wireOut = [];
    const addWire = (net, points, label, kind) => {
      wireOut.push({ net, sheet, label, points });
      placedWires.push(points);
      report.push({ sheet, net, kind, terminals: points.length, points: points.length });
    };

    // ---- 1. port stubs (straight, adjacent)
    const netKeys = new Set(groupsOnSheet.map((g) => keyOf(sheet, g.net)));
    const directNets = [];
    const labelNets = [];
    const busNets = [];
    for (const g of groupsOnSheet) {
      if (g.pins.length === 1 && g.ports.length === 1 && g.flags.length === 0) {
        const pin = g.pins[0]; const port = g.ports[0];
        const aligned = pin.x === port.at[0] || pin.y === port.at[1];
        const len = segLen([pin.x, pin.y], port.at);
        if (!aligned) throw new Error(`wiring: port ${g.net} is not aligned with pin ${pin.ref}.${pin.num}`);
        if (len > maxPortGap) throw new Error(`wiring: port ${g.net} is ${len} units from pin ${pin.ref}.${pin.num}; keep it <= ${maxPortGap}`);
        for (const r of partRects) {
          if (segmentHitsRect([pin.x, pin.y], port.at, expandBox(r, 1))) throw new Error(`wiring: port ${g.net} stub passes through part ${r.ref}`);
        }
        addWire(g.net, [[pin.x, pin.y], [port.at[0], port.at[1]]], false, 'port-stub');
        registerPolyline([[pin.x, pin.y], [port.at[0], port.at[1]]], g.net);
        continue;
      }
      const key = keyOf(sheet, g.net);
      if (ctx.busNets.has(key)) { busNets.push(g); continue; }
      if (g.pins.length === 2 && g.ports.length === 0 && g.flags.length === 0 && !(g.net in ctx.powers)) {
        const d = segLen([g.pins[0].x, g.pins[0].y], [g.pins[1].x, g.pins[1].y]);
        if (d <= directMax) { directNets.push(g); continue; }
      }
      labelNets.push(g);
    }

    // ---- 2. direct two-pin wires (A*)
    const stillLabel = [];
    for (const g of directNets) {
      const [a, b] = g.pins;
      const blocked = new Set(staticBlocked);
      const own = new Set([`${a.x / grid},${a.y / grid}`, `${b.x / grid},${b.y / grid}`]);
      for (const k of own) blocked.delete(k);
      const path = aStar({
        sources: [{ ix: a.x / grid, iy: a.y / grid }],
        target: { ix: b.x / grid, iy: b.y / grid },
        blocked, usedAt, bounds, grid,
        turnPenalty: spec.turnPenalty === undefined ? 12 : Number(spec.turnPenalty),
        crossPenalty: spec.crossPenalty === undefined ? 120 : Number(spec.crossPenalty)
      });
      if (!path) { stillLabel.push(g); continue; }
      let pts = path.map(([ix, iy]) => [ix * grid, iy * grid]);
      // collapse collinear grid points (keep corners)
      const simple = [pts[0]];
      for (let i = 1; i < pts.length - 1; i += 1) {
        const p = pts[i - 1]; const c = pts[i]; const n = pts[i + 1];
        if (sign(c[0] - p[0]) !== sign(n[0] - c[0]) || sign(c[1] - p[1]) !== sign(n[1] - c[1])) simple.push(c);
      }
      simple.push(pts[pts.length - 1]);
      pts = simple;
      const len = pts.reduce((n, p, i) => (i ? n + segLen(pts[i - 1], p) : 0), 0);
      if (len > directMax + 60) { stillLabel.push(g); continue; }
      addWire(g.net, pts, true, 'direct');
      registerPolyline(pts, g.net);
    }

    // ---- helper: tie groups for a label net
    function tieGroupsFor(g) {
      const pins = g.pins.slice();
      const used = new Set();
      const groups = [];
      const tryAxis = (axis) => {
        const byLine = new Map();
        for (const p of pins) {
          if (used.has(p)) continue;
          const line = axis === 'h' ? p.y : p.x;
          if (!byLine.has(line)) byLine.set(line, []);
          byLine.get(line).push(p);
        }
        for (const [line, list] of byLine) {
          list.sort((a, b) => (axis === 'h' ? a.x - b.x : a.y - b.y));
          let run = [];
          const flush = () => {
            if (run.length >= 2) {
              for (const p of run) used.add(p);
              groups.push(run);
            }
            run = [];
          };
          for (const p of list) {
            if (!run.length) { run = [p]; continue; }
            const prev = run[run.length - 1];
            const gap = axis === 'h' ? p.x - prev.x : p.y - prev.y;
            const a = [prev.x, prev.y]; const b = [p.x, p.y];
            let ok = gap >= 10 && gap <= tieGap && segClearOfParts(a, b) && segClearOfMarkers(a, b);
            if (ok) {
              // no foreign terminal on the segment interior
              for (const og of groupsOnSheet) for (const t of [...og.pins, ...og.ports, ...og.flags]) {
                if (og === g) continue;
                const x = t.x !== undefined ? t.x : t.at[0];
                const y = t.y !== undefined ? t.y : t.at[1];
                const on = axis === 'h' ? (Math.abs(y - prev.y) < 0.5 && x > Math.min(prev.x, p.x) && x < Math.max(prev.x, p.x))
                  : (Math.abs(x - prev.x) < 0.5 && y > Math.min(prev.y, p.y) && y < Math.max(prev.y, p.y));
                if (on) { ok = false; break; }
              }
            }
            if (ok) run.push(p); else { flush(); run = [p]; }
            void line;
          }
          flush();
        }
      };
      tryAxis('h');
      tryAxis('v');
      const singles = pins.filter((p) => !used.has(p));
      return { groups, singles };
    }

    // ---- helper: try to place a flag at a pin via a straight stub
    function flagCandidateFromPin(pin, kind, partRef, net) {
      const baseDirs = pinDirs(pin, partRects, partRef);
      const dirs = baseDirs.concat(['up', 'down', 'left', 'right']);
      const baseLen = Number((spec.stubLengths || {})[partRef]) || 25;
      for (const d of dirs) {
        const [dx, dy] = DIR[d];
        for (const len of [baseLen, baseLen + 10, baseLen + 20, baseLen + 30, baseLen + 40]) {
          const end = [pin.x + dx * len, pin.y + dy * len];
          if (end[0] < 20 || end[1] < 225) continue;
          const stub = [[pin.x, pin.y], end];
          if (!segClearOfParts(stub[0], stub[1]) || !segClearOfWires(stub[0], stub[1])) continue;
          if (!segClearOfTerminals(stub[0], stub[1], net, stub[0])) continue;
          if (!segClearOfMarkers(stub[0], stub[1])) continue;
          if (ptOnForeignTerminal(end, null, net)) continue;
          const fb = flagBoxAt(net, end[0], end[1], kind);
          if (!boxClear(fb, null, net)) continue;
          return { chain: stub, flagAt: end, box: fb };
        }
      }
      return null;
    }

    function labelCandidateFromPin(pin, partRef, net) {
      const baseDirs = pinDirs(pin, partRects, partRef);
      const dirs = baseDirs.concat(['up', 'down', 'left', 'right']);
      // Long pin rows (e.g. a USB-C connector with pin numbers outside the
      // body) need longer stubs so labels clear the pin-number text.
      const baseLen = Number((spec.stubLengths || {})[partRef]) || 25;
      for (const d of dirs) {
        const [dx, dy] = DIR[d];
        for (const len of [baseLen, baseLen + 10, baseLen + 20, baseLen + 30, baseLen + 40]) {
          const end = [pin.x + dx * len, pin.y + dy * len];
          if (end[0] < 20 || end[1] < 225) continue;
          const stub = [[pin.x, pin.y], end];
          if (!segClearOfParts(stub[0], stub[1]) || !segClearOfWires(stub[0], stub[1])) continue;
          if (!segClearOfTerminals(stub[0], stub[1], net, stub[0])) continue;
          if (!segClearOfMarkers(stub[0], stub[1])) continue;
          if (ptOnForeignTerminal(end, null, net)) continue;
          const anchor = [end[0] + dx * 10, end[1] + dy * 10];
          const lb = labelBoxFor(net, anchor[0], anchor[1]);
          if (!boxClear(lb)) continue;
          return { chain: stub, anchor, box: lb };
        }
      }
      return null;
    }

    // ---- 3. label-style nets
    const pending = [];
    for (const g of labelNets.concat(stillLabel)) {
      const { groups, singles } = tieGroupsFor(g);
      const clusters = [];
      for (const grp of groups) clusters.push({ kind: 'tie', pins: grp });
      for (const p of singles) clusters.push({ kind: 'single', pins: [p] });
      const isPower = g.net in ctx.powers;
      let flagCluster = null;
      if (isPower) {
        const wantPin = (spec.flagPins || {})[keyOf(sheet, g.net)];
        if (wantPin) flagCluster = clusters.find((c) => c.pins.some((p) => `${p.ref}.${p.num}` === wantPin)) || null;
        if (!flagCluster) flagCluster = clusters.find((c) => c.kind === 'single') || clusters[0];
      }
      pending.push({ g, clusters, isPower, flagCluster });
    }
    // place flags first (they need the most room), then labels top-to-bottom
    const flat = [];
    for (const item of pending) {
      for (const c of item.clusters) flat.push({ item, cluster: c, isFlag: c === item.flagCluster });
    }
    flat.sort((a, b) => {
      if (a.isFlag !== b.isFlag) return a.isFlag ? -1 : 1;
      const pa = a.cluster.pins[0]; const pb = b.cluster.pins[0];
      return (pb.y - pa.y) || (pa.x - pb.x) || a.item.g.net.localeCompare(b.item.g.net);
    });

    for (const { item, cluster, isFlag } of flat) {
      const g = item.g;
      const powerKind = ctx.powers[g.net] === 'down' ? 'down' : 'up';
      if (cluster.kind === 'single') {
        const pin = cluster.pins[0];
        const partRef = pin.ref;
        if (isFlag) {
          const cand = flagCandidateFromPin(pin, powerKind, partRef, g.net);
          if (!cand) throw new Error(`wiring: no room to place ${g.net} power flag next to ${pin.ref}.${pin.num} on sheet ${g.sheet}`);
          addWire(g.net, cand.chain, false, 'flag-stub');
          placedFlags.push({ net: g.net, kind: powerKind, at: cand.flagAt, sheet });
          markerBoxes.push({ box: cand.box, ref: `flag:${g.net}@${pin.ref}.${pin.num}` });
          registerPolyline(cand.chain, g.net);
        } else {
          const cand = labelCandidateFromPin(pin, partRef, g.net);
          if (!cand) throw new Error(`wiring: no room to place label "${g.net}" next to ${pin.ref}.${pin.num} on sheet ${g.sheet}`);
          addWire(g.net, cand.chain, true, 'label-stub');
          markerBoxes.push({ box: cand.box, ref: `label:${g.net}@${pin.ref}.${pin.num}` });
          anchors.push({ net: g.net, x: cand.anchor[0], y: cand.anchor[1] });
          registerPolyline(cand.chain, g.net);
        }
        continue;
      }
      // ---- tie cluster: pins on one line
      const pins = cluster.pins.slice().sort((a, b) => (a.y === b.y ? a.x - b.x : b.y - a.y));
      const horizontal = pins[0].y === pins[1].y;
      const basePts = pins.map((p) => [p.x, p.y]);
      if (isFlag) {
        const ends = [pins[0], pins[pins.length - 1]];
        let done = null;
        for (const endPin of ends) {
          const other = endPin === pins[0] ? pins[pins.length - 1] : pins[0];
          const baseDirs = pinDirs(endPin, partRects, endPin.ref);
          const dirs = baseDirs.concat(horizontal ? ['left', 'right', 'up', 'down'] : ['up', 'down', 'left', 'right']);
          for (const d of dirs) {
            const [dx, dy] = DIR[d];
            if (horizontal && dy === 0 && sign(dx) === sign(other.x - endPin.x)) continue;
            if (!horizontal && dx === 0 && sign(dy) === sign(other.y - endPin.y)) continue;
            for (const len of [20, 30, 40, 50, 60]) {
              const flagAt = [endPin.x + dx * len, endPin.y + dy * len];
              if (flagAt[0] < 20 || flagAt[1] < 225) continue;
              // chain: order pins from the far end to the extending end, then to flag
              const ordered = endPin === pins[0] ? pins.slice().reverse() : pins.slice();
              let chain = ordered.map((p) => [p.x, p.y]);
              if (len > 0) chain = chain.concat([[flagAt[0], flagAt[1]]]);
              let ok = true;
              for (let i = 1; i < chain.length; i += 1) {
                if (!segClearOfParts(chain[i - 1], chain[i]) || !segClearOfWires(chain[i - 1], chain[i])) { ok = false; break; }
                if (!segClearOfMarkers(chain[i - 1], chain[i])) { ok = false; break; }
              }
              if (!ok) continue;
              if (ptOnForeignTerminal(flagAt, null, g.net)) continue;
              const fb = flagBoxAt(g.net, flagAt[0], flagAt[1], powerKind);
              if (!boxClear(fb)) continue;
              done = { chain, flagAt, box: fb };
              break;
            }
            if (done) break;
          }
          if (done) break;
        }
        if (!done) throw new Error(`wiring: no room to attach ${g.net} power flag to tied pins on sheet ${g.sheet}`);
        addWire(g.net, done.chain, false, 'flag-tie');
        placedFlags.push({ net: g.net, kind: powerKind, at: done.flagAt, sheet });
        markerBoxes.push({ box: done.box, ref: `flag:${g.net}` });
        registerPolyline(done.chain, g.net);
        continue;
      }
      // label on / next to the tie wire
      const cands = [];
      const mid = (pins.length - 1) / 2;
      for (let i = 0; i < pins.length - 1; i += 1) {
        const a = [pins[i].x, pins[i].y]; const b = [pins[i + 1].x, pins[i + 1].y];
        for (const f of [0.5, 0.35, 0.65]) {
          const x = a[0] + (b[0] - a[0]) * f; const y = a[1] + (b[1] - a[1]) * f;
          cands.push([x, y]);
          if (horizontal) { cands.push([x, y + 14]); cands.push([x, y - 14]); }
          else { cands.push([x + 14, y]); cands.push([x - 14, y]); }
        }
      }
      void mid;
      let pick = null;
      for (const [x, y] of cands) {
        const lb = labelBoxFor(g.net, x, y);
        if (!boxClear(lb)) continue;
        let ok = true;
        for (const pts of placedWires) for (let i = 1; i < pts.length; i += 1) {
          if (pts === basePts) continue;
          if (segmentsCross([x - 1, y], [x + 1, y], pts[i - 1], pts[i])) { ok = false; break; }
        }
        if (!ok) continue;
        pick = { x, y, box: lb };
        break;
      }
      if (!pick) throw new Error(`wiring: no room to label tied "${g.net}" on sheet ${g.sheet}`);
      addWire(g.net, basePts, true, 'label-tie');
      markerBoxes.push({ box: pick.box, ref: `label:${g.net}` });
      anchors.push({ net: g.net, x: pick.x, y: pick.y });
      registerPolyline(basePts, g.net);
    }

    // ---- 4. bus nets (physical tree with one power flag)
    const busBlocked = new Set([...staticBlocked, ...markerBlockedNodes()]);
    for (const g of busNets) {
      const terminals = [...g.pins.map((p) => ({ ...p, x: p.x, y: p.y })), ...g.flags.map((f) => ({ kind: 'flag', x: f.at[0], y: f.at[1] }))];
      if (!g.flags.length) throw new Error(`wiring: bus net "${g.net}" on sheet ${g.sheet} needs at least one power flag`);
      const rootTerm = terminals.find((t) => t.kind === 'flag');
      const rootKey = `${rootTerm.x / grid},${rootTerm.y / grid}`;
      const termNodes = terminals.map((t) => `${t.x / grid},${t.y / grid}`);
      const special = new Set(termNodes);
      const adj = new Map();
      const treeNodes = new Set([rootKey]);
      const own = new Set(termNodes);
      const blocked = new Set(busBlocked);
      for (const k of own) blocked.delete(k);
      for (const f of g.flags) for (const k of flagBoxes.get(f) || []) blocked.delete(k);
      const addEdge = (a, b) => {
        if (a === b) return;
        if (!adj.has(a)) adj.set(a, new Set());
        if (!adj.has(b)) adj.set(b, new Set());
        adj.get(a).add(b); adj.get(b).add(a);
      };
      let guard = 0;
      for (;;) {
        guard += 1;
        if (guard > 200) throw new Error(`wiring: bus routing did not converge for ${g.net}`);
        const remaining = terminals.filter((t) => !treeNodes.has(`${t.x / grid},${t.y / grid}`));
        if (!remaining.length) break;
        let best = null;
        for (const t of remaining) {
          const ti = [t.x / grid, t.y / grid];
          let d = Infinity;
          for (const k of treeNodes) {
            const [ix, iy] = k.split(',').map(Number);
            const dd = Math.abs(ix - ti[0]) + Math.abs(iy - ti[1]);
            if (dd < d) d = dd;
          }
          if (!best || d < best.d) best = { t, d, node: ti };
        }
        const sources = [...treeNodes].map((k) => { const [ix, iy] = k.split(',').map(Number); return { ix, iy }; });
        const path = aStar({
          sources, target: { ix: best.node[0], iy: best.node[1] }, blocked, usedAt,
          bounds, grid, turnPenalty: spec.turnPenalty === undefined ? 12 : Number(spec.turnPenalty),
          crossPenalty: spec.crossPenalty === undefined ? 120 : Number(spec.crossPenalty)
        });
        if (!path) throw new Error(`wiring: cannot route bus "${g.net}" on sheet ${g.sheet} to ${best.t.x},${best.t.y}`);
        const keys = path.map(([ix, iy]) => `${ix},${iy}`);
        for (let i = 0; i < keys.length; i += 1) treeNodes.add(keys[i]);
        for (let i = 0; i < keys.length - 1; i += 1) addEdge(keys[i], keys[i + 1]);
      }
      const trailKeys = eulerTrail(rootKey, adj);
      const compressed = compressPath(trailKeys.map((k) => k.split(',').map(Number)), special, adj);
      const points = compressed.map(([ix, iy]) => [ix * grid, iy * grid]);
      addWire(g.net, points, false, 'bus');
      registerTree(treeNodes, adj, terminals, g.net);
    }

    // copy out
    for (const w of wireOut) allWires.push(w);
    labelAnchors[ctx.sheetLabel(sheet)] = anchors;
    if (busNets.length) report.push({ sheet, busNets: busNets.map((g) => g.net) });
  }

  return {
    wires: allWires,
    flags: [...ctx.flags, ...placedFlags].map((f) => ({ net: f.net, kind: f.kind, at: f.at, sheet: f.sheet })),
    ports: ctx.ports.map((p) => ({ net: p.net, kind: p.kind, at: p.at, sheet: p.sheet })),
    labelAnchors,
    report: { sheets: sheets.map((s) => {
      const sheetName = ctx.sheetLabel(s);
      return {
        sheet: s, sheetName,
        nets: report.filter((r) => r.sheet === s && r.net).map((r) => ({ ...r })),
        labelAnchors: (labelAnchors[sheetName] || []).length,
        bus: report.filter((r) => r.sheet === s && r.busNets).flatMap((r) => r.busNets)
      };
    }) }
  };
}

function wireDesign({ design, geometry, spec = {} }) {
  const plan = planCleanWiring({ design, geometry, spec });
  design.sch = design.sch || {};
  design.sch.wires = plan.wires;
  design.sch.flags = plan.flags;
  design.sch.ports = plan.ports;
  return plan;
}

module.exports = {
  planCleanWiring,
  wireDesign,
  partBody,
  pointRectDist,
  rectsOverlap,
  segmentHitsRect,
  segmentsCross,
  labelBoxFor,
  flagBoxAt,
  aStar,
  compressPath,
  eulerTrail
};
