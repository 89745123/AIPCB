#!/usr/bin/env node
'use strict';

/**
 * Merge the rendered system block-diagram page (from a block-diagram project)
 * into an existing schematic project as its FIRST sheet.
 *
 * The Skill currently renders a block diagram into its own `.eprj3` project and
 * `pke build` builds the schematic into another; SKILL.md (2026-12-21 18:52)
 * now requires both in ONE project with the block diagram as the first page.
 * This helper performs that merge on the files (no repo changes):
 *   - copies `<block>/sch/<Schematic>/<SHEET>.esch2` into the target project;
 *   - rewrites the embedded owner/client/schematic ids to the target project;
 *   - registers the sheet in the target `.eprj3` manifest with zIndex 1 and
 *     moves the existing schematic sheets after it.
 *
 * Usage:
 *   node merge-blockdiagram.cjs --project <target project dir> \
 *        --block <block project dir> [--sheet SYSTEM] [--zindex 0.5]
 *
 * The caller is responsible for re-running validate/ERC/lint/netlist/sch-drc/
 * audit/screenshot on the merged project and keeping the old block project as
 * intermediate evidence only.
 */

const fs = require('node:fs');
const path = require('node:path');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--project') out.project = argv[++i];
    else if (a === '--block') out.block = argv[++i];
    else if (a === '--sheet') out.sheet = argv[++i];
    else if (a === '--zindex') out.zindex = Number(argv[++i]);
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function singleIndex(dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.eprj3'));
  if (files.length !== 1) throw new Error(`expected one .eprj3 in ${dir}, found ${files.length}`);
  return path.join(dir, files[0]);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function pad(n) { return String(n).padStart(2, '0'); }
function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.project || !args.block) {
    console.log('usage: node merge-blockdiagram.cjs --project <target project dir> --block <block project dir> [--sheet SYSTEM] [--zindex 0.5]');
    process.exit(args.help ? 0 : 1);
  }
  const targetDir = path.resolve(args.project);
  const blockDir = path.resolve(args.block);
  const sheetTitle = args.sheet || 'SYSTEM';
  const sysZ = Number.isFinite(args.zindex) ? args.zindex : 0.5;
  const targetIndexFile = singleIndex(targetDir);
  const blockIndexFile = singleIndex(blockDir);
  const target = readJson(targetIndexFile);
  const block = readJson(blockIndexFile);
  if (target.format !== 'folder' || !target.profile) throw new Error('target is not a folder-format .eprj3 project');

  const targetSchs = Object.values(target.profile.schematics || {});
  if (!targetSchs.length) throw new Error('target project has no schematic');
  const targetSch = targetSchs[0];
  const targetSchDir = path.join(targetDir, 'sch', targetSch.name);
  if (!fs.existsSync(targetSchDir)) throw new Error(`target schematic dir missing: ${targetSchDir}`);

  const blockSheet = Object.values(block.profile.sheets || {}).find((s) => s.title === sheetTitle);
  if (!blockSheet) throw new Error(`block project has no sheet "${sheetTitle}"`);
  const blockSch = (block.profile.schematics || {})[blockSheet.schematic_uuid];
  if (!blockSch) throw new Error('block sheet has no schematic entry');
  const blockPageFile = path.join(blockDir, 'sch', blockSch.name, `${sheetTitle}.esch2`);
  if (!fs.existsSync(blockPageFile)) throw new Error(`block page missing: ${blockPageFile}`);

  // target embedded docs use the target owner/client; read the client id from
  // the existing target page so the copied page matches the project.
  const existingSheets = Object.values(target.profile.sheets || {})
    .filter((s) => s.schematic_uuid === targetSch.uuid)
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
  if (!existingSheets.length) throw new Error('target project has no sheet');
  const firstExistingFile = path.join(targetSchDir, `${existingSheets[0].title}.esch2`);
  const firstLine = fs.readFileSync(firstExistingFile, 'utf8').split(/\r?\n/, 1)[0];
  const m = firstLine.match(/"client":"([0-9a-f]+)"/);
  if (!m) throw new Error('cannot read target client id from ' + firstExistingFile);
  const targetClient = m[1];
  const targetOwner = target.owner_uuid;
  const blockOwner = block.owner_uuid;
  const blockClientMatch = fs.readFileSync(blockPageFile, 'utf8').match(/"client":"([0-9a-f]+)"/);
  const blockClient = blockClientMatch ? blockClientMatch[1] : null;

  // 1) patch + copy the block page
  let pageText = fs.readFileSync(blockPageFile, 'utf8');
  let replaced = 0;
  if (blockOwner && blockOwner !== targetOwner) {
    pageText = pageText.split(blockOwner).join(targetOwner);
    replaced += 1;
  }
  if (blockClient && blockClient !== targetClient) {
    pageText = pageText.split(blockClient).join(targetClient);
    replaced += 1;
  }
  const oldSchUuid = blockSch.uuid;
  const schOccurrences = (pageText.match(new RegExp(`"schematic":"${oldSchUuid}"`, 'g')) || []).length;
  pageText = pageText.split(`"schematic":"${oldSchUuid}"`).join(`"schematic":"${targetSch.uuid}"`);

  // 2) choose/keep the block sheet uuid (unique inside target)
  let newSheetUuid = blockSheet.uuid;
  if (!newSheetUuid || String(newSheetUuid).length !== 16 || target.profile.sheets[newSheetUuid]) {
    newSheetUuid = require('node:crypto').randomBytes(8).toString('hex');
  }
  if (newSheetUuid !== blockSheet.uuid) {
    const oldHead = `"docType":"SCH_PAGE","client":"${targetClient}","uuid":"${blockSheet.uuid}"`;
    const newHead = `"docType":"SCH_PAGE","client":"${targetClient}","uuid":"${newSheetUuid}"`;
    if (!pageText.includes(oldHead)) throw new Error('cannot locate SCH_PAGE DOCHEAD uuid to patch');
    pageText = pageText.replace(oldHead, newHead);
  }
  // The client orders pages by the SCH_PAGE META zIndex (the manifest zIndex
  // alone did not move SYSTEM in front of the existing first page).
  pageText = pageText.replace(
    new RegExp(`("title":"${sheetTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^}]*?"zIndex":)([0-9.]+)`),
    (m, p1) => `${p1}${sysZ}`
  );
  const destFile = path.join(targetSchDir, `${sheetTitle}.esch2`);
  fs.writeFileSync(destFile, pageText, 'utf8');

  // 3) register sheet as first page; push existing pages after it
  const now = Date.now();
  const stamp = String(now);
  let pageOrd = 1;
  for (const s of existingSheets) {
    s.zIndex = pageOrd; // relative order after SYSTEM
    pageOrd += 0.2;
    s.updateTime = now;
    s.version = stamp;
  }
  target.profile.sheets[newSheetUuid] = {
    uuid: newSheetUuid,
    title: sheetTitle,
    schematic_uuid: targetSch.uuid,
    zIndex: sysZ,
    source: '',
    version: stamp,
    updateTime: now
  };
  // keep manifest order: SYSTEM first
  const ordered = {};
  ordered[newSheetUuid] = target.profile.sheets[newSheetUuid];
  for (const [k, v] of Object.entries(target.profile.sheets)) if (k !== newSheetUuid) ordered[k] = v;
  target.profile.sheets = ordered;
  target.updated_at = localDate();
  fs.writeFileSync(targetIndexFile, JSON.stringify(target, null, 2));

  console.log(JSON.stringify({
    ok: true,
    target: targetDir,
    block: blockDir,
    page: destFile,
    sheetUuid: newSheetUuid,
    targetSchematic: targetSch.uuid,
    pages: Object.values(target.profile.sheets).sort((a, b) => a.zIndex - b.zIndex).map((s) => ({ title: s.title, zIndex: s.zIndex })),
    patchedOwner: blockOwner !== targetOwner,
    patchedClient: blockClient !== targetClient,
    patchedSchematicRefs: schOccurrences,
    replacedGroups: replaced
  }, null, 2));
}

try { main(); } catch (e) { console.error(`merge-blockdiagram: ${e && e.message ? e.message : e}`); process.exitCode = 1; }
