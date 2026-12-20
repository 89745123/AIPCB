'use strict';

/**
 * 标准原理图收尾（构建之后执行，只处理显示属性；clean 模式会移除冗余网络标签，
 * 是否安全由调用方在收尾后复核 ERC 判断）。
 *
 * clean 模式：
 *   - 有电源符号/端口（或同名网络由同名标记标识）的网络：删除导线上冗余的 NET 标签，
 *     网络名由电源符号/端口显示；删除前已通过导线物理连通。
 *   - 本地网络：保留一个可见 NET 标签（优先保留设计里带标签的导线附近那个），
 *     删除其余重复标签。
 *   - 把通用 CAP/RES 等器件的实例 Name 属性写成设计中的 value，显示 1uF、10k 等参数。
 *
 * safe 模式：
 *   不删除任何标签，只把重复标签设为隐藏/合并位置并显示器件值，用于极少数
 *   “仅靠同名标签连接导线”的设计。
 */

const path = require('node:path');
const { findEprj3Skill } = require('./eprj3');

function libs(opts = {}) {
  const skillDir = findEprj3Skill({ eprj3: opts.eprj3 });
  return { skillDir, E: require(path.join(skillDir, 'scripts', 'lib', 'eprj3.js')) };
}

function sheetOf(item) {
  return item && item.sheet != null ? Number(item.sheet) : 1;
}

function wirePoints(wire) {
  if (Array.isArray(wire.points)) return wire.points;
  if (Array.isArray(wire.from) && Array.isArray(wire.to)) return [wire.from, wire.to];
  return [];
}

function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.abs(Number(points[i][0]) - Number(points[i - 1][0]))
      + Math.abs(Number(points[i][1]) - Number(points[i - 1][1]));
  }
  return total;
}

function pathMidpoint(points) {
  if (!points.length) return null;
  if (points.length === 1) return { x: Number(points[0][0]), y: Number(points[0][1]) };
  const total = pathLength(points);
  let remain = total / 2;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.abs(Number(b[0]) - Number(a[0])) + Math.abs(Number(b[1]) - Number(a[1]));
    if (len > 0 && remain <= len) {
      const t = remain / len;
      return {
        x: Number(a[0]) + (Number(b[0]) - Number(a[0])) * t,
        y: Number(a[1]) + (Number(b[1]) - Number(a[1])) * t
      };
    }
    remain -= len;
  }
  const last = points[points.length - 1];
  return { x: Number(last[0]), y: Number(last[1]) };
}

/** 收集：哪些网络有电源符号/端口；哪些本地网络在设计里保留了标签（及目标位置）。 */
function designLabelInfo(design) {
  const sch = design.sch || {};
  const markers = new Set();
  const labeled = new Map();
  for (const group of ['flags', 'ports']) {
    for (const item of sch[group] || []) {
      if (item && item.net != null) markers.add(`${sheetOf(item)}\u0000${item.net}`);
    }
  }
  for (const wire of sch.wires || []) {
    if (!wire || wire.net == null || wire.label === false) continue;
    const key = `${sheetOf(wire)}\u0000${wire.net}`;
    const points = wirePoints(wire);
    const item = { length: pathLength(points), mid: pathMidpoint(points) };
    if (!labeled.has(key)) labeled.set(key, []);
    labeled.get(key).push(item);
  }
  return { markers, labeled };
}

function projectPages(project) {
  const pages = [];
  for (const sch of Object.values(project.profile.schematics || {})) {
    const sheets = Object.values(project.profile.sheets || {})
      .filter((s) => s.schematic_uuid === sch.uuid)
      .sort((a, b) => Number(a.zIndex || 0) - Number(b.zIndex || 0));
    for (const sheet of sheets) pages.push({ schematic: sch, sheet });
  }
  return pages;
}

function mergePatch(patches, index, body) {
  patches.set(index, { ...(patches.get(index) || {}), ...body });
}

function nearestLabel(items, target) {
  if (!target) return items[0];
  let chosen = items[0];
  let best = Infinity;
  for (const item of items) {
    const d = Math.abs(Number(item.body.x) - target.x) + Math.abs(Number(item.body.y) - target.y);
    if (d < best) {
      best = d;
      chosen = item;
    }
  }
  return chosen;
}

/**
 * @param {object} opts
 * @param {string} opts.projectDir
 * @param {object} opts.design       已 polish 的 design.json 内容
 * @param {'clean'|'safe'} [opts.mode='clean']
 * @param {string} [opts.eprj3]
 */
function finishProject(opts = {}) {
  if (!opts.projectDir) throw new Error('finishProject: 缺少 projectDir');
  if (!opts.design) throw new Error('finishProject: 缺少 design');
  const mode = opts.mode === 'safe' ? 'safe' : 'clean';
  const projectDir = path.resolve(opts.projectDir);
  const { E } = libs(opts);
  const project = E.Project.load(projectDir);
  const pages = projectPages(project);
  const labelInfo = designLabelInfo(opts.design);
  const designParts = new Map((opts.design.parts || []).map((p) => [String(p.id), p]));

  const stats = {
    mode,
    pages: pages.length,
    deletedLabels: 0,
    hiddenLabels: 0,
    keptLabels: 0,
    alignedLabels: 0,
    namesUpdated: 0,
    namesMissing: []
  };
  const seenNameRefs = new Set();

  pages.forEach(({ sheet }, pageIndex) => {
    const sheetNo = pageIndex + 1;
    const pageFile = project.sheetFile(sheet);
    const lines = E.readLines(pageFile);
    const records = lines.map((line) => E.parseRecord(line));
    const drop = new Set();
    const patches = new Map();

    // 收集 NET 标签与位号。
    const labelsByNet = new Map();
    const refByParent = new Map();
    records.forEach((r, i) => {
      if (!r || r.type !== 'ATTR' || !r.body) return;
      if (r.body.key === 'Designator' && r.body.parentId) {
        refByParent.set(r.body.parentId, String(r.body.value));
      } else if (r.body.key === 'NET' && r.body.value != null) {
        const net = String(r.body.value);
        if (!labelsByNet.has(net)) labelsByNet.set(net, []);
        labelsByNet.get(net).push({ index: i, body: r.body });
      }
    });

    // 器件值显示（两种模式都做）。
    records.forEach((r, i) => {
      if (!r || r.type !== 'ATTR' || !r.body) return;
      if (r.body.key === 'Name') {
        const ref = refByParent.get(r.body.parentId);
        if (ref) seenNameRefs.add(ref);
        const part = ref ? designParts.get(ref) : null;
        if (!part) return;
        const text = part.value != null && String(part.value).trim()
          ? String(part.value)
          : (part.name != null ? String(part.name) : '');
        if (!text) return;
        if (r.body.value === text && r.body.valueVisible !== false) return;
        mergePatch(patches, i, { value: text, valueVisible: true });
        stats.namesUpdated += 1;
      }
    });

    for (const [net, items] of labelsByNet.entries()) {
      const key = `${sheetNo}\u0000${net}`;
      const hasMarker = labelInfo.markers.has(key);
      const intended = labelInfo.labeled.get(key) || [];
      let target = null;
      if (intended.length) {
        let shortest = intended[0];
        for (const item of intended) if (item.length < shortest.length) shortest = item;
        target = shortest.mid;
      }

      if (mode === 'clean') {
        if (hasMarker) {
          // 有电源符号/端口：导线标签全部删除，名称由符号显示。
          for (const item of items) {
            drop.add(item.index);
            stats.deletedLabels += 1;
          }
          continue;
        }
        // 本地网络：保留一个可见标签，其余删除。
        const keep = nearestLabel(items, target);
        for (const item of items) {
          if (item === keep) {
            if (item.body.valueVisible === false) mergePatch(patches, item.index, { valueVisible: true });
            stats.keptLabels += 1;
          } else {
            drop.add(item.index);
            stats.deletedLabels += 1;
          }
        }
        continue;
      }

      // safe 模式：不删除标签，只隐藏/合并重复标签。
      if (hasMarker) {
        const anchor = items[0].body;
        for (const item of items) {
          const patch = { valueVisible: false };
          if (items.length > 1) {
            patch.x = anchor.x;
            patch.y = anchor.y;
            patch.rotation = anchor.rotation == null ? 0 : anchor.rotation;
            if (item !== items[0]) stats.alignedLabels += 1;
          }
          if (item.body.valueVisible !== false) stats.hiddenLabels += 1;
          mergePatch(patches, item.index, patch);
        }
        continue;
      }
      const keep = nearestLabel(items, target);
      stats.keptLabels += 1;
      for (const item of items) {
        if (item === keep) {
          mergePatch(patches, item.index, { valueVisible: true });
        } else {
          mergePatch(patches, item.index, {
            valueVisible: false,
            x: keep.body.x,
            y: keep.body.y,
            rotation: keep.body.rotation == null ? 0 : keep.body.rotation
          });
          stats.alignedLabels += 1;
          if (item.body.valueVisible !== false) stats.hiddenLabels += 1;
        }
      }
    }

    if (drop.size || patches.size) {
      const out = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (drop.has(i)) continue;
        const patch = patches.get(i);
        out.push(patch ? E.formatRecord(records[i].head, { ...records[i].body, ...patch }) : lines[i]);
      }
      E.writeLines(pageFile, out);
    }
  });

  for (const [ref, part] of designParts.entries()) {
    const hasValue = part.value != null && String(part.value).trim();
    if (hasValue && !seenNameRefs.has(ref)) stats.namesMissing.push(ref);
  }
  return stats;
}

module.exports = {
  finishProject,
  designLabelInfo,
  pathMidpoint,
  pathLength
};
