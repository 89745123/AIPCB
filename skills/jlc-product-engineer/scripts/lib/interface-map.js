'use strict';

/**
 * Generic authoring helper for interface-map columns that use SHORT net ties.
 *
 * It knows nothing about a particular MCU, bus, or net naming convention.  A
 * caller supplies any groups/rows:
 *
 *   layoutInterfaceMap({
 *     groups: [
 *       { name: 'CTRL', rows: [{ sourceNet: 'MCU_IO0', targetNet: 'PWR_EN' }] },
 *       { name: 'BUS',  rows: [
 *           { sourceNet: 'MCU_IO4', targetNet: 'SENSOR_SCL' },
 *           { sourceNet: 'MCU_IO4', targetNet: 'DISP_SCL' },
 *           { sourceNet: 'MCU_IO5', targetNet: 'SENSOR_SDA' }
 *       ] },
 *       { name: 'RSV', rows: [{ sourceNet: 'MCU_IO9', targetNet: 'MCU_IO9', tied: false }] }
 *     ],
 *     geometry: { wireStartX: 150, tieX: 210, portX: 260, startY: 660 }
 *   })
 *
 * Each tied row is authored as:
 *   wire(sourceNet) -> two-pin raw diamond placeholder -> wire(targetNet) -> port(targetNet)
 * and a group's repeated sourceNet rows get a vertical bus at wireStartX.
 * Postprocessing (project-postprocess.js) later swaps the placeholders for the
 * built-in SHORT special symbol and lays out the real NET labels.
 *
 * Returned fragments can be merged into a design.json:
 *   { rows, parts, place, wires, ports, bounds }
 * `rows` is ready to be saved as layout/interface-map JSON for `pke postprocess`.
 */

function shortPlaceholderPart(id, sourceNet, targetNet, name) {
  return {
    id,
    // Same geometry as EasyEDA's built-in SHORT special device: two pins at
    // x = -10 / +10 with length 5 and a 10x6 diamond body.  It is authored as a
    // raw inline symbol because easyeda-eprj3's builder cannot place a special
    // SHORT device directly in design.json yet.
    symbol: {
      name: name || 'SHORT',
      designator: 'NT',
      raw: true,
      pins: [
        { num: '1', name: '1', x: -10, y: 0, rotation: 0, length: 5 },
        { num: '2', name: '2', x: 10, y: 0, rotation: 180, length: 5 }
      ],
      graphics: [
        {
          type: 'POLY',
          body: {
            points: [
              { x: -5, y: 0 }, { x: 0, y: -3 }, { x: 5, y: 0 },
              { x: 0, y: 3 }, { x: -5, y: 0 }
            ],
            closed: true,
            rotation: 0,
            strokeColor: '#C00000',
            strokeStyle: 'SOLID',
            fillColor: null,
            strokeWidth: 1.5,
            fillStyle: 'NONE'
          }
        }
      ]
    },
    pins: { 1: sourceNet, 2: targetNet }
  };
}

function geometryOf(spec) {
  const g = Object.assign({
    wireStartX: 150,
    tieX: 210,
    portX: 260,
    startY: 660,
    rowPitch: 14,
    groupGap: 8,
    tiePrefix: 'NT',
    tieSymbolName: 'SHORT',
    portKind: 'BI',
    bus: true
  }, spec.geometry || {});
  for (const key of ['wireStartX', 'tieX', 'portX', 'startY', 'rowPitch', 'groupGap']) {
    if (!Number.isFinite(Number(g[key]))) throw new Error(`interface-map geometry.${key} must be a number`);
  }
  if (Number(g.rowPitch) <= 0) throw new Error('interface-map geometry.rowPitch must be > 0');
  return g;
}

function normalizeRow(row, groupName, index) {
  const out = {
    group: groupName,
    sourceNet: row.sourceNet !== undefined ? row.sourceNet : row.gpio,
    targetNet: row.targetNet !== undefined ? row.targetNet : row.net,
    tied: row.tied !== false,
    index
  };
  if (out.tied && (!out.sourceNet || !out.targetNet)) {
    throw new Error(`interface-map row ${groupName}[${index}] needs sourceNet and targetNet`);
  }
  if (!out.tied) {
    out.targetNet = out.targetNet || out.sourceNet;
    out.sourceNet = out.sourceNet || out.targetNet;
    if (!out.targetNet) throw new Error(`interface-map row ${groupName}[${index}] needs targetNet`);
  }
  return out;
}

function layoutInterfaceMap(spec = {}) {
  const groups = Array.isArray(spec.groups) ? spec.groups : [];
  if (!groups.length) throw new Error('interface-map needs a non-empty groups[] array');
  const geo = geometryOf(spec);
  const parts = [];
  const place = {};
  const wires = [];
  const ports = [];
  const rows = [];
  let sequence = 0;
  let portY = Number(geo.startY);

  const addWire = (net, points, label = false) => wires.push({ net, points, label });

  for (let gi = 0; gi < groups.length; gi += 1) {
    const group = groups[gi];
    if (!group || !Array.isArray(group.rows) || !group.rows.length) {
      throw new Error(`interface-map group ${gi} needs a non-empty rows[] array`);
    }
    const baseRows = new Map();
    for (let ri = 0; ri < group.rows.length; ri += 1) {
      const row = normalizeRow(group.rows[ri], group.name || `GROUP${gi + 1}`, ri);
      const y = portY;
      if (row.tied) {
        const id = `${geo.tiePrefix}${++sequence}`;
        parts.push(shortPlaceholderPart(id, row.sourceNet, row.targetNet, geo.tieSymbolName));
        place[id] = [Number(geo.tieX), y, 0];
        addWire(row.sourceNet, [[Number(geo.wireStartX), y], [Number(geo.tieX) - 10, y]], false);
        addWire(row.targetNet, [[Number(geo.tieX) + 10, y], [Number(geo.portX), y]], false);
        if (!baseRows.has(row.sourceNet)) baseRows.set(row.sourceNet, []);
        baseRows.get(row.sourceNet).push(y);
      } else {
        addWire(row.targetNet, [[Number(geo.wireStartX), y], [Number(geo.portX), y]], false);
      }
      ports.push({ net: row.targetNet, at: [Number(geo.portX), y], kind: geo.portKind });
      rows.push({
        group: row.group,
        sourceNet: row.sourceNet,
        targetNet: row.targetNet,
        tied: row.tied,
        y
      });
      portY -= Number(geo.rowPitch);
    }
    if (geo.bus) {
      for (const [sourceNet, ys] of baseRows.entries()) {
        if (ys.length < 2) continue;
        const sorted = ys.slice().sort((a, b) => b - a);
        addWire(sourceNet, sorted.map((y) => [Number(geo.wireStartX), y]), false);
      }
    }
    if (gi < groups.length - 1) portY -= Number(geo.groupGap);
  }

  const ys = rows.map((r) => r.y);
  return {
    rows,
    parts,
    place,
    wires,
    ports,
    bounds: {
      wireStartX: Number(geo.wireStartX),
      tieX: Number(geo.tieX),
      portX: Number(geo.portX),
      minY: Math.min(...ys),
      maxY: Math.max(...ys)
    },
    geometry: geo
  };
}

module.exports = {
  shortPlaceholderPart,
  layoutInterfaceMap
};
