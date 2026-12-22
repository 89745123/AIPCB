'use strict';

/**
 * Native block-diagram ↔ schematic project merging.
 *
 * `render-blockdiagram.js --merge --into <project>` uses `mergeBlockDiagram()`
 * to inject the rendered SYSTEM page into an existing schematic/PCB project as
 * its first page.  `pke build` uses the snapshot/restore helpers to keep such
 * extra pages across `--force` rebuilds.
 *
 * All operations are file-level edits of the .eprj3 folder: page `.esch2`
 * owner/client/schematic ids are rewritten to the target project, the page's
 * SCH_PAGE META zIndex is set below the design pages, and the target manifest
 * registers the page first.  No EDA client is required.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function singleIndex(dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.eprj3') && fs.statSync(path.join(dir, f)).isFile());
  if (files.length !== 1) throw new Error(`expected exactly one .eprj3 index in ${dir}, found ${files.length}`);
  return path.join(dir, files[0]);
}

function pad2(n) { return String(n).padStart(2, '0'); }
function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function readClient(pageFile) {
  const firstLine = fs.readFileSync(pageFile, 'utf8').split(/\r?\n/, 1)[0];
  const m = firstLine.match(/"client":"([0-9a-f]+)"/);
  return m ? m[1] : null;
}

function loadTarget(projectDir) {
  const dir = path.resolve(projectDir);
  const indexFile = singleIndex(dir);
  const data = readJson(indexFile);
  if (data.format !== 'folder' || !data.profile) throw new Error('target is not a folder-format .eprj3 project');
  const schs = Object.values(data.profile.schematics || {});
  if (!schs.length) throw new Error('target project has no schematic');
  const schematic = schs[0];
  const schDir = path.join(dir, 'sch', schematic.name);
  if (!fs.existsSync(schDir)) throw new Error(`target schematic dir missing: ${schDir}`);
  const sheets = Object.values(data.profile.sheets || {})
    .filter((s) => s.schematic_uuid === schematic.uuid)
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
  return { dir, indexFile, data, schematic, schDir, sheets };
}

function sheetFile(schDir, title) {
  return path.join(schDir, `${title}.esch2`);
}

function targetClientOf(project, excludeTitle) {
  for (const s of project.sheets) {
    if (excludeTitle && s.title === excludeTitle) continue;
    const f = sheetFile(project.schDir, s.title);
    if (fs.existsSync(f)) {
      const c = readClient(f);
      if (c) return c;
    }
  }
  return null;
}

function patchIdList(text, from, to) {
  if (!from || !to || from === to) return { text, count: 0 };
  const parts = text.split(from);
  return { text: parts.join(to), count: parts.length - 1 };
}

/**
 * Rewrite a copied page so it belongs to the target project and carries the
 * requested sheet uuid / zIndex.
 */
function rewritePage(pageText, opts) {
  let text = pageText;
  let owner = 0; let client = 0; let schematicRefs = 0;
  let r = patchIdList(text, opts.oldOwner, opts.newOwner);
  text = r.text; owner = r.count;
  r = patchIdList(text, opts.oldClient, opts.newClient);
  text = r.text; client = r.count;
  r = patchIdList(text, `"schematic":"${opts.oldSchematic}"`, `"schematic":"${opts.newSchematic}"`);
  text = r.text; schematicRefs = r.count;
  if (opts.oldSheetUuid && opts.newSheetUuid && opts.oldSheetUuid !== opts.newSheetUuid) {
    const oldHead = `"docType":"SCH_PAGE","client":"${opts.newClient || opts.oldClient || ''}","uuid":"${opts.oldSheetUuid}"`;
    const newHead = `"docType":"SCH_PAGE","client":"${opts.newClient || opts.oldClient || ''}","uuid":"${opts.newSheetUuid}"`;
    if (text.includes(oldHead)) text = text.replace(oldHead, newHead);
    else {
      // Fall back to a narrower match (client may be absent in synthetic pages).
      text = text.replace(`"docType":"SCH_PAGE","client":"${opts.oldClient || ''}","uuid":"${opts.oldSheetUuid}"`,
        `"docType":"SCH_PAGE","client":"${opts.newClient || opts.oldClient || ''}","uuid":"${opts.newSheetUuid}"`);
    }
  }
  const esc = String(opts.title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`("title":"${esc}"[^}]*?"zIndex":)([0-9.]+)`);
  let metaZ = false;
  if (re.test(text)) {
    text = text.replace(re, (m, p1) => `${p1}${opts.zIndex}`);
    metaZ = true;
  }
  return { text, owner, client, schematicRefs, metaZ };
}

function uniqueSheetUuid(project, preferred) {
  const taken = new Set(Object.keys(project.data.profile.sheets || {}));
  if (preferred && String(preferred).length === 16 && !taken.has(preferred)) return preferred;
  let id;
  do { id = crypto.randomBytes(8).toString('hex'); } while (taken.has(id));
  return id;
}

function sortPages(data) {
  return Object.values(data.profile.sheets || {}).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
}

function writeManifest(project) {
  project.data.updated_at = localDate();
  fs.writeFileSync(project.indexFile, JSON.stringify(project.data, null, 2));
}

/**
 * Inject the block-diagram page (by title) from a rendered block project into
 * an existing schematic/PCB project as its FIRST sheet.  Idempotent: when the
 * target already has a page with the same title it is replaced in place.
 *
 * @returns {{ok:boolean,target:string,block:string,page:string,sheetUuid:string,
 *            targetSchematic:string,pages:Array<{title:string,zIndex:number}>,
 *            replaced:boolean,patched:{owner:number,client:number,schematicRefs:number,metaZ:boolean}}}
 */
function mergeBlockDiagram(opts = {}) {
  if (!opts.projectDir) throw new Error('mergeBlockDiagram: projectDir is required');
  if (!opts.blockDir) throw new Error('mergeBlockDiagram: blockDir is required');
  const sheetTitle = opts.sheet || 'SYSTEM';
  const sysZ = Number.isFinite(Number(opts.zindex)) ? Number(opts.zindex) : 0.5;
  if (!(sysZ < 1)) throw new Error('zindex for the merged block page must be < 1 (so it is the first page)');
  const project = loadTarget(opts.projectDir);
  const blockDir = path.resolve(opts.blockDir);
  const blockIndexFile = singleIndex(blockDir);
  const block = readJson(blockIndexFile);
  const blockSheet = Object.values(block.profile && block.profile.sheets || {}).find((s) => s.title === sheetTitle);
  if (!blockSheet) throw new Error(`block project has no sheet "${sheetTitle}"`);
  const blockSch = (block.profile.schematics || {})[blockSheet.schematic_uuid];
  if (!blockSch) throw new Error(`block sheet "${sheetTitle}" has no schematic entry`);
  const blockPageFile = sheetFile(path.join(blockDir, 'sch', blockSch.name), sheetTitle);
  if (!fs.existsSync(blockPageFile)) throw new Error(`block page missing: ${blockPageFile}`);

  const targetClient = targetClientOf(project, sheetTitle);
  const oldPage = project.sheets.find((s) => s.title === sheetTitle);
  const newSheetUuid = oldPage ? oldPage.uuid : uniqueSheetUuid(project, blockSheet.uuid);
  const pageText = fs.readFileSync(blockPageFile, 'utf8');
  const patched = rewritePage(pageText, {
    oldOwner: block.owner_uuid,
    newOwner: project.data.owner_uuid,
    oldClient: readClient(blockPageFile),
    newClient: targetClient,
    oldSchematic: blockSch.uuid,
    newSchematic: project.schematic.uuid,
    oldSheetUuid: blockSheet.uuid,
    newSheetUuid,
    title: sheetTitle,
    zIndex: sysZ,
  });
  const destFile = sheetFile(project.schDir, sheetTitle);
  fs.writeFileSync(destFile, patched.text, 'utf8');

  const now = Date.now();
  const stamp = String(now);
  const entry = {
    uuid: newSheetUuid,
    title: sheetTitle,
    schematic_uuid: project.schematic.uuid,
    zIndex: sysZ,
    source: '',
    version: stamp,
    updateTime: now,
  };
  // Rebuild manifest sheets: merged page first, existing pages after it.
  const rest = project.sheets.filter((s) => s.title !== sheetTitle);
  let ord = 1;
  for (const s of rest) {
    if ((s.zIndex || 0) <= sysZ) s.zIndex = ord;
    s.updateTime = now;
    s.version = stamp;
    if (s.zIndex < 1) { s.zIndex = ord; }
    ord = (s.zIndex || 1) + 0.2;
  }
  const ordered = {};
  ordered[newSheetUuid] = entry;
  for (const s of rest) ordered[s.uuid] = s;
  // Preserve any manifest entries for other schematics (should normally be none).
  for (const [k, v] of Object.entries(project.data.profile.sheets || {})) {
    if (!ordered[k] && !rest.some((s) => s.uuid === k) && k !== newSheetUuid) ordered[k] = v;
  }
  project.data.profile.sheets = ordered;
  writeManifest(project);

  return {
    ok: true,
    target: project.dir,
    block: blockDir,
    page: destFile,
    sheetUuid: newSheetUuid,
    targetSchematic: project.schematic.uuid,
    pages: sortPages(project.data).map((s) => ({ title: s.title, zIndex: s.zIndex })),
    replaced: !!oldPage,
    patched: { owner: patched.owner, client: patched.client, schematicRefs: patched.schematicRefs, metaZ: patched.metaZ },
  };
}

/** Sheet titles that belong to the design (i.e. must be rebuilt, not preserved). */
function designSheetTitles(design) {
  if (!design) return [];
  if (Array.isArray(design.sheetNames)) return design.sheetNames.map(String);
  if (Array.isArray(design.sheets)) {
    return design.sheets.map((s) => (typeof s === 'string' ? s : s && (s.name || s.title))).filter(Boolean);
  }
  return [];
}

/**
 * Capture pages in the existing target project that are NOT part of the design
 * (e.g. a merged SYSTEM block page) before a `--force` rebuild.
 */
function snapshotExtraPages(projectDir, designTitles) {
  if (!projectDir || !fs.existsSync(projectDir)) return null;
  let project;
  try { project = loadTarget(projectDir); } catch (e) { return null; }
  if (!project.sheets.length) return null;
  const keep = new Set((designTitles || []).map(String));
  const extras = project.sheets.filter((s) => !keep.has(String(s.title)));
  if (!extras.length) return null;
  const pages = [];
  for (const s of extras) {
    const f = sheetFile(project.schDir, s.title);
    if (!fs.existsSync(f)) continue;
    pages.push({
      title: s.title,
      uuid: s.uuid,
      zIndex: s.zIndex,
      pageText: fs.readFileSync(f, 'utf8'),
    });
  }
  if (!pages.length) return null;
  return {
    owner: project.data.owner_uuid,
    client: targetClientOf(project),
    schematicUuid: project.schematic.uuid,
    pages,
  };
}

/**
 * Re-inject captured extra pages into a freshly built project.  They become the
 * leading pages (zIndex 0.5, 0.6, ...); built design pages keep their order.
 * Idempotent: pages whose title already exists are skipped.
 */
function restoreExtraPages(projectDir, snapshot) {
  if (!snapshot || !Array.isArray(snapshot.pages) || !snapshot.pages.length) return { restored: [], skipped: [] };
  if (!projectDir || !fs.existsSync(projectDir)) throw new Error(`restoreExtraPages: project missing: ${projectDir}`);
  const project = loadTarget(projectDir);
  const newClient = targetClientOf(project) || snapshot.client;
  const existingTitles = new Set(project.sheets.map((s) => String(s.title)));
  const restored = [];
  const skipped = [];
  const now = Date.now();
  const stamp = String(now);
  const capturedUuids = new Set(project.sheets.map((s) => s.uuid));
  const applied = [];
  for (const page of snapshot.pages) {
    if (existingTitles.has(String(page.title))) { skipped.push(page.title); continue; }
    const newUuid = (page.uuid && String(page.uuid).length === 16 && !capturedUuids.has(page.uuid))
      ? page.uuid : crypto.randomBytes(8).toString('hex');
    capturedUuids.add(newUuid);
    const zIndex = 0.5 + restored.length * 0.1;
    const p = rewritePage(page.pageText, {
      oldOwner: snapshot.owner,
      newOwner: project.data.owner_uuid,
      oldClient: snapshot.client,
      newClient,
      oldSchematic: snapshot.schematicUuid,
      newSchematic: project.schematic.uuid,
      oldSheetUuid: page.uuid,
      newSheetUuid: newUuid,
      title: page.title,
      zIndex,
    });
    fs.writeFileSync(sheetFile(project.schDir, page.title), p.text, 'utf8');
    existingTitles.add(String(page.title));
    applied.push({
      uuid: newUuid,
      title: page.title,
      schematic_uuid: project.schematic.uuid,
      zIndex,
      source: '',
      version: stamp,
      updateTime: now,
    });
    restored.push({ title: page.title, zIndex, sheetUuid: newUuid });
  }
  if (!applied.length) return { restored, skipped };
  // Leading pages first, then the built pages in their current zIndex order.
  const ordered = {};
  for (const a of applied) ordered[a.uuid] = a;
  for (const s of project.sheets) ordered[s.uuid] = s;
  for (const [k, v] of Object.entries(project.data.profile.sheets || {})) if (!ordered[k]) ordered[k] = v;
  project.data.profile.sheets = ordered;
  writeManifest(project);
  return { restored, skipped, pages: sortPages(project.data).map((s) => ({ title: s.title, zIndex: s.zIndex })) };
}

module.exports = {
  mergeBlockDiagram,
  snapshotExtraPages,
  restoreExtraPages,
  designSheetTitles,
  rewritePage,
  singleIndex,
};
