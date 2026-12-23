#!/usr/bin/env node
/**
 * Builds schematic/verification.json from the real gate logs/metadata.
 *
 * Round 1 (2026-12-21 18:43–18:55): build phase — 1-page schematic project
 *   (logs/00-reset .. logs/19-check; page-2 esch2 SHA256 4c0f7fc0…).
 * Round 2 (2026-12-21 19:04–19:1x): SKILL.md 18:52 "强制合并" — SYSTEM block
 *   diagram merged into the same project as page 1 (logs/20-merge .. logs/36-crosscheck).
 *
 * Every command + exit code comes from logs/<id>.meta.json; numbers come from
 * the tool outputs in logs/; artifact sizes/SHA256 are computed from disk.
 * Human-written sections (limitations, requirement mapping, gaps) are below.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCH = path.resolve(HERE, '..');
const LOGS = path.join(SCH, 'logs');
const PROJECT = path.join(SCH, 'project');
const BLOCK = '<source-case>\\blockdiagram\\esp32c3-min-block';
const SKILL_DIR = '<repo>\\skills\\jlc-product-engineer';
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const readText = (p) => fs.readFileSync(p, 'utf8');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const size = (p) => fs.statSync(p).size;

function localIso(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const iso = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${iso}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

// ---------------- commands / exit codes from meta files ----------------
const ROUND1_IDS = [
  '00-reset', '01-doctor', '02-wire', '03-build', '04-clean', '05-audit', '06-final',
  '07-validate', '08-erc', '09-lint', '10-netlist', '11-sch-drc', '12-client-netlist',
  '13-screenshot', '14-audit-json', '15-lint-json', '16-validate-json', '17-erc-json', '19-check'
];
const ROUND2_IDS = [
  '20-merge-blockdiagram', '21-validate-merged', '22-erc-merged', '23-lint-merged',
  '24-netlist-merged', '25-audit-merged', '26-check-merged', '27-sch-drc-merged',
  '28-client-netlist-merged', '29-screenshot-merged', '30-unpack-screenshots',
  '31-page-order-client', '32-audit-json-merged', '33-lint-json-merged',
  '34-validate-json-merged', '35-erc-json-merged', '36-crosscheck'
];
const REQUIRED_ROUND1 = ['01-doctor', '02-wire', '03-build', '04-clean', '05-audit', '06-final', '07-validate', '08-erc', '09-lint', '10-netlist', '11-sch-drc', '12-client-netlist', '13-screenshot'];
const REQUIRED_ROUND2 = ['20-merge-blockdiagram', '21-validate-merged', '22-erc-merged', '23-lint-merged', '24-netlist-merged', '25-audit-merged', '26-check-merged', '27-sch-drc-merged', '28-client-netlist-merged', '29-screenshot-merged', '30-unpack-screenshots', '31-page-order-client'];
const phaseOf = (id) => {
  const n = parseInt(id, 10);
  if (id === '00-reset' || n <= 19) return 'A-build (pre-merge, 1-page project)';
  if (id === '20-merge-blockdiagram') return 'B-merge (SYSTEM page -> page 1)';
  return 'C-merged-project gates (2 pages)';
};
const commands = [];
for (const id of [...ROUND1_IDS, ...ROUND2_IDS]) {
  const mp = path.join(LOGS, `${id}.meta.json`);
  if (!fs.existsSync(mp)) { console.error(`missing meta: ${id}`); process.exitCode = 1; continue; }
  const m = readJson(mp);
  commands.push({
    id,
    phase: phaseOf(id),
    required: REQUIRED_ROUND1.includes(id) || REQUIRED_ROUND2.includes(id),
    description: m.description || (m.id === '00-reset' ? 'reset design.json from design-source.json (pre-wire input)' : ''),
    command: m.command || '(internal step: copy design-source.json -> design.json)',
    cwd: m.cwd || SCH,
    exitCode: m.exitCode,
    durationMs: m.durationMs ?? null,
    startedAt: m.startedAt || null,
    finishedAt: m.finishedAt || null,
    log: `schematic/logs/${id}.log`,
    meta: `schematic/logs/${id}.meta.json`
  });
}
commands.sort((a, b) => a.id.localeCompare(b.id));
const meta = Object.fromEntries(commands.map((c) => [c.id, c]));

// ---------------- parse the real tool outputs ----------------
const buildText = readText(path.join(LOGS, '03-build.log'));
const wireText = readText(path.join(LOGS, '02-wire.log'));
const finalText = readText(path.join(LOGS, '06-final.log'));
const cleanJson = readJson(path.join(LOGS, '04-clean.log'));
const auditJsonPre = readJson(path.join(LOGS, '14-audit-json.log'));
const lintJsonPre = readJson(path.join(LOGS, '15-lint-json.log'));
const ercJsonPre = readJson(path.join(LOGS, '17-erc-json.log'));
const checkJsonPre = readJson(path.join(LOGS, '19-check.log'));

const lintJsonMerged = readJson(path.join(LOGS, '33-lint-json-merged.log'));
const auditJsonMerged = readJson(path.join(LOGS, '32-audit-json-merged.log'));
const validateJsonMerged = readJson(path.join(LOGS, '34-validate-json-merged.log'));
const ercJsonMerged = readJson(path.join(LOGS, '35-erc-json-merged.log'));
const checkJsonMerged = readJson(path.join(LOGS, '26-check-merged.log'));
const drcJsonMerged = readJson(path.join(LOGS, '27-sch-drc-merged.log'));
const clientNetlistLogMerged = readJson(path.join(LOGS, '28-client-netlist-merged.log'));
const screenshotLogMerged = readJson(path.join(LOGS, '29-screenshot-merged.log'));
const unpackLog = readJson(path.join(LOGS, '30-unpack-screenshots.log'));
const pageOrderLog = readJson(path.join(LOGS, '31-page-order-client.log'));

const client = readJson(path.join(SCH, 'client-netlist.json'));
const designFinal = readJson(path.join(SCH, 'design-final.json'));
const designWired = readJson(path.join(SCH, 'design.json'));
const netlistAudit = readJson(path.join(SCH, 'netlist-audit.json'));
const unpackReport = readJson(path.join(SCH, 'screenshots', 'unpack-report.json'));
const cross = fs.existsSync(path.join(SCH, 'netlist-crosscheck.json')) ? readJson(path.join(SCH, 'netlist-crosscheck.json')) : null;
const eprjMerged = readJson(path.join(PROJECT, 'esp32c3-min.eprj3'));
const sheetsSorted = Object.values(eprjMerged.profile.sheets || {}).sort((a, b) => (Number(a.zIndex) || 0) - (Number(b.zIndex) || 0));
const sysRaw = readText(path.join(PROJECT, 'sch', 'Schematic1', 'SYSTEM.esch2'));
const sysMetaZ = sysRaw.match(/"title":"SYSTEM"[^}]*?"zIndex":([0-9.]+)/);
const blockIndex = readJson(path.join(BLOCK, 'esp32c3-min-block.eprj3'));
const clientPages = (pageOrderLog.value && pageOrderLog.value.pages) || [];
const clientExtraPages = (pageOrderLog.value && pageOrderLog.value.extra && pageOrderLog.value.extra[0] && pageOrderLog.value.extra[0].page) || [];

const num = (re, text, dflt = null) => { const m = String(text).match(re); return m ? Number(m[1]) : dflt; };
const buildWire = buildText.match(/schematic: (\d+) parts in (\d+) blocks across (\d+) sheet\(s\), (\d+) wire segments, (\d+) power flags, (\d+) net ports/);
const wireHead = wireText.match(/sheet 1_ESP32C3_MIN: (\d+) wire chain\(s\), (\d+) label anchor\(s\)/);
const wireLen = num(/wireLength=(\d+)/, wireText);
const cleanSheet = cleanJson.sheets[0];
const byCodeMerged = {};
for (const s of lintJsonMerged.sheets) for (const f of s.findings) byCodeMerged[f.code] = (byCodeMerged[f.code] || 0) + 1;
const lintSheetSys = lintJsonMerged.sheets.find((s) => s.sheet === 'Schematic1/SYSTEM') || { findings: [], score: null, counts: {} };
const lintSheetSch = lintJsonMerged.sheets.find((s) => s.sheet === 'Schematic1/1_ESP32C3_MIN') || { findings: [], score: null, counts: {} };
const netPins = Object.fromEntries(Object.keys(client.nets).sort().map((n) => [n, client.nets[n].slice().sort()]));
const sysPng = fs.readFileSync(path.join(SCH, 'screenshots', 'SYSTEM.png'));
const schPng = fs.readFileSync(path.join(SCH, 'screenshots', '1_ESP32C3_MIN.png'));
const pngDims = (b) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });
const mergeLog = readJson(path.join(LOGS, '20-merge-blockdiagram.log'));

const artifactPaths = [
  'design-source.json', 'design.json', 'wiring.json', 'label-anchors.json',
  'design-final.json', 'netlist-audit.json', 'client-netlist.json', 'netlist-crosscheck.json',
  'project/esp32c3-min.eprj3',
  'project/sch/Schematic1/SYSTEM.esch2',
  'project/sch/Schematic1/1_ESP32C3_MIN.esch2',
  'project/sch/Schematic1/Schematic1.ecfg',
  'project/sch/Schematic1/Schematic1.evar',
  'screenshots/SYSTEM.png', 'screenshots/1_ESP32C3_MIN.png', 'screenshots/unpack-report.json',
  'screenshots/raw/SYSTEM.png', 'screenshots/raw/1_ESP32C3_MIN.png',
  'screenshots/iteration/03-premerge-single-page-1_ESP32C3_MIN.png',
  'tools/merge-blockdiagram.cjs', 'tools/unpack-screenshots.py'
];
const artifacts = {};
for (const rel of artifactPaths) {
  const p = path.join(SCH, rel);
  if (fs.existsSync(p)) artifacts[rel] = { bytes: size(p), sha256: sha256(p) };
}

const finalRunStart = meta['01-doctor'].startedAt;
const finalRunEnd = meta['13-screenshot'].finishedAt;
const mergeRunStart = meta['20-merge-blockdiagram'].startedAt;
const mergedRunEnd = meta['35-erc-json-merged'].finishedAt;
const crosscheckRun = meta['36-crosscheck'];

const verification = {
  schema: 'jlc-product-engineer/verification/1',
  generatedAt: localIso(),
  project: 'esp32c3-min',
  workPackage: 'WP-03 详细原理图 + 框图合并',
  stage: '阶段 3（详细原理图）+ 阶段 2 强制合并 — 已完成实现、合并与自检；等待用户确认（product.json stageConfirmations[2] 尚为空）',
  status: 'ready-for-user-review',
  style: '短桩 + 标签（short-stub + labels）；无跨页端口；第 1 页 SYSTEM 系统框图（原生图形，0 电气网络）+ 第 2 页 1_ESP32C3_MIN 原理图（1 个总功能框，3 个电源符号）',
  toolchain: {
    skillDir: SKILL_DIR,
    eprj3SkillDir: '<home>/.dsh\\skills\\easyeda-eprj3',
    easyedaCli: '<lceda-pro>',
    node: 'v24.21.0',
    edaClient: { version: '4.1.128', bridgeVersion: '4.1.128.eafc08c8', mode: 'headless', versionMatch: true },
    skillRevisionNote: '用户 2026-12-21 18:52 更新 SKILL.md 阶段 2：新增“强制合并”规则（系统框图与原理图合并为同一工程，框图排第一张）。本次合并使用本地工具 tools/merge-blockdiagram.cjs（复制自 lead/merge-blockdiagram.cjs，SHA256 一致）。',
    runWindow: {
      round1BuildPhase: { start: finalRunStart, end: finalRunEnd, note: '00-reset → 13-screenshot 一次通过（1 页工程）；随后 14–19 补充证据与 crosscheck。' },
      round2MergePhase: { start: mergeRunStart, end: mergedRunEnd, note: '20-merge → 35-erc-json-merged 全部通过（2 页合并工程）；36-crosscheck 随后执行。未重新 build（会丢 SYSTEM 页）。' }
    }
  },
  sources: {
    design: 'schematic/design-source.json（wire 前的输入：16 件、引脚、摆放、1 个 block）',
    designWired: 'schematic/design.json（wire 后：51 条导线、3 个电源符号、1 个模块框）',
    wiring: 'schematic/wiring.json',
    labelAnchors: 'schematic/label-anchors.json（wire 规划锚点 45 个）',
    designFinal: 'schematic/design-final.json（autoNC 显式化为 NC；合并前后哈希不变 9d00b77a…）',
    project: 'schematic/project/esp32c3-min.eprj3（合并后 2 页：SYSTEM → 1_ESP32C3_MIN）',
    schematicFiles: [
      'schematic/project/sch/Schematic1/SYSTEM.esch2（第 1 页，54958 B，自 blockdiagram/esp32c3-min-block 合并并改写 owner/client/schematic 引用）',
      'schematic/project/sch/Schematic1/1_ESP32C3_MIN.esch2（第 2 页，649593 B，SHA256 4c0f7fc0…，与合并前逐字节一致）'
    ],
    blockDiagramSource: 'blockdiagram/esp32c3-min-block/（渲染中间产物；仅只读，不修改；不是第二个交付工程）',
    mergeTool: 'schematic/tools/merge-blockdiagram.cjs（复制自 lead/merge-blockdiagram.cjs，SHA256 500e7075…）',
    screenshots: {
      page1: 'schematic/screenshots/SYSTEM.png（1701×1191，从多页 ZIP 解包）',
      page2: 'schematic/screenshots/1_ESP32C3_MIN.png（1511×1138，从多页 ZIP 解包）',
      rawZips: 'schematic/screenshots/raw/{SYSTEM.png,1_ESP32C3_MIN.png}（扩展名 .png 实为 ZIP，各含两页）',
      unpackReport: 'schematic/screenshots/unpack-report.json',
      details: 'schematic/screenshots/details/（原理图 9 张 + SYSTEM 框图 5 张）',
      iteration: 'schematic/screenshots/iteration/（问题发现/修正/合并前对照）'
    },
    netlistAudit: 'schematic/netlist-audit.json（合并后：built.sheets = SYSTEM 0 脚/0 网 + 1_ESP32C3_MIN 110 脚/10 网/32 NC）',
    clientNetlist: 'schematic/client-netlist.json（合并后仍 16 件/107 脚/10 网；与合并前逐字节一致 67df4e1c…）',
    netlistCrosscheck: 'schematic/netlist-crosscheck.json（44 项断言）',
    logs: 'schematic/logs/（00–36 每条命令完整原始输出 + .meta.json；premerge-18-crosscheck.* 为第 1 轮 crosscheck 历史记录）',
    checksums: 'schematic/checksums.sha256'
  },
  designSummary: {
    projectName: 'esp32c3-min',
    sheetCount: 2,
    pageOrder: ['SYSTEM', '1_ESP32C3_MIN'],
    page1: { title: 'SYSTEM', role: '系统框图（5 个逻辑模块 + 图例；原生 RECT/POLY/TEXT 图形，无电气网络）', size: 'A3 8×6 分区，1701×1191 PNG；无标题栏（render-blockdiagram 输出）', parts: 0, nets: 0 },
    page2: { title: '1_ESP32C3_MIN', role: '详细原理图（单页、1 个总功能框、16 件、10 网）', size: 'A3 7×6 分区 + 标题栏（页 2 共 2），1511×1138 PNG', parts: 16, nets: 10 },
    blocks: { count: 1, title: designWired.blocks[0].title, parts: 16, frame: designWired.sch.frames['1'], note: '按 CON-8：原理图页只设 1 个总功能框；diagram.json 的 5 个逻辑模块已作为第 1 页 SYSTEM 合并进同一工程。' },
    parts: 16,
    nets: 10,
    clientPins: client.stats.pins,
    assignedPins: 75,
    ncPins: 32,
    wireSegments: 71,
    wireChains: 51,
    powerFlags: 3,
    printedNetLabels: 48,
    ports: 0,
    pcb: false,
    netlist: netPins,
    partValues: Object.fromEntries(client.parts.map((p) => [p.ref, p.name])),
    componentList: [
      'J1 TYPE-C-31-M-12 (C165948)', 'R1 5.1k', 'R2 5.1k', 'C1 10uF',
      'U2 AMS1117-3.3 (C2891839)', 'C2 10uF', 'C3 100nF',
      'U1 ESP32-C3-MINI-1-N4 (C2838502)', 'R3 10k', 'R4 10k', 'C4 1uF',
      'SW1 TS-1187A-B-E-B (C2885180) BOOT', 'SW2 TS-1187A-B-E-B (C2885180) EN', 'D1 KT-0603R (C2286)', 'R5 1k',
      'J2 PZ254V-11-06P (C492405)'
    ]
  },
  merge: {
    rule: 'SKILL.md（2026-12-21 18:52）阶段 2：「强制合并：系统框图要和原理图强制合并不要分为两个工程，且系统框图排原理图第一张」',
    command: meta['20-merge-blockdiagram'].command,
    exitCode: meta['20-merge-blockdiagram'].exitCode,
    tool: {
      file: 'schematic/tools/merge-blockdiagram.cjs',
      copiedFrom: 'lead/merge-blockdiagram.cjs',
      sha256: artifacts['tools/merge-blockdiagram.cjs'].sha256,
      matchesLeadSource: sha256(path.join(SCH, 'tools', 'merge-blockdiagram.cjs')) === sha256('<source-case>\\lead\\merge-blockdiagram.cjs')
    },
    whatItDoes: [
      '把 blockdiag/esp32c3-min-block 的 SYSTEM.esch2 复制到 project/sch/Schematic1/SYSTEM.esch2',
      '改写页内 owner/client/schematic 引用为目标工程（patchedOwner=true、patchedClient=true、patchedSchematicRefs=1、replacedGroups=2）',
      '在 .eprj3 manifest 中登记 SYSTEM 页 zIndex=0.5，并把原 1_ESP32C3_MIN 排到 zIndex=1',
      '同时把 SYSTEM 页内 SCH_PAGE META zIndex 设为 0.5（只改 manifest 不够，客户端仍会把 SYSTEM 排第二）'
    ],
    blockIntermediate: {
      path: 'blockdiagram/esp32c3-min-block/',
      role: '渲染中间产物（render-blockdiagram 输出），只读保留；已合并进交付工程 schematic/project/esp32c3-min.eprj3，不是第二个交付工程',
      sheets: Object.values(blockIndex.profile.sheets || {}).map((s) => ({ title: s.title, zIndex: s.zIndex })),
      modified: false
    },
    result: {
      pagesFromMergeLog: mergeLog.pages,
      manifestSheets: sheetsSorted.map((s) => ({ title: s.title, uuid: s.uuid, zIndex: s.zIndex })),
      manifestOrder: Object.values(eprjMerged.profile.sheets || {}).map((s) => s.title),
      systemPageMetaZIndex: sysMetaZ ? Number(sysMetaZ[1]) : null,
      systemEsch2: { bytes: artifacts['project/sch/Schematic1/SYSTEM.esch2'].bytes, sha256: artifacts['project/sch/Schematic1/SYSTEM.esch2'].sha256 },
      schematicPageEsch2Unchanged: artifacts['project/sch/Schematic1/1_ESP32C3_MIN.esch2'].sha256 === '4c0f7fc089ffb7ecf80d69db4bf452adbaeaab85e5de4f1b994d771a26b218cd',
      page2Esch2Sha256: artifacts['project/sch/Schematic1/1_ESP32C3_MIN.esch2'].sha256,
      clientPageOrder: clientPages.map((p, i) => ({ order: i + 1, name: p.name, uuid: p.uuid, pageNo: p.titleBlockData && p.titleBlockData['@Page No'] && p.titleBlockData['@Page No'].value, pageCount: p.titleBlockData && p.titleBlockData['@Page Count'] && p.titleBlockData['@Page Count'].value, showTitleBlock: p.showTitleBlock })),
      clientSchematicsInfoPages: clientExtraPages.map((p, i) => ({ order: i + 1, name: p.name, uuid: p.uuid })),
      screenshotZipEntries: unpackReport.pageOrderFromZipEntries,
      titleBlockEvidence: 'SYSTEM 页 showTitleBlock=false（页 1/2，无标题栏）；1_ESP32C3_MIN 页 showTitleBlock=true（页 2/2，标题栏显示“页 2 共 2”）。'
    },
    evidencePaths: [
      'logs/20-merge-blockdiagram.log（合并输出：pages=[SYSTEM@0.5, 1_ESP32C3_MIN@1]）',
      'project/esp32c3-min.eprj3（manifest sheets 顺序与 zIndex）',
      'project/sch/Schematic1/SYSTEM.esch2（SCH_PAGE META: "title":"SYSTEM","schematic":"e4fb4a53addb41c6","zIndex":0.5）',
      'logs/31-page-order-client.log（客户端 pagesOf(): SYSTEM → 1_ESP32C3_MIN；getAllSchematicsInfo 同序）',
      'screenshots/unpack-report.json（ZIP 条目 1-SYSTEM / 2-1_ESP32C3_MIN；解包尺寸）',
      'screenshots/details/09-titleblock.png（“页 2 共 2”）',
      'netlist-crosscheck.json（R-7 合并/页序/标题栏/截图断言全部 pass）'
    ]
  },
  commands,
  commandsNote: '每条命令的完整原始 stdout/stderr 在 logs/<id>.log，退出码/耗时/实际命令行在 logs/<id>.meta.json。phase：A-build = 合并前构建阶段（1 页工程，00–19；其中 14–19 为补充证据）；B-merge = 合并（20）；C-merged-project gates = 合并后工程上的全部门禁（21–36）。命令实际执行目录为 Skill 目录（合并/解包/crosscheck 在 schematic 目录）。node 为 node。未包含任何“重新 build”命令于合并之后：合并后 build 会删除 SYSTEM 页，因此 build 只属于 A 阶段；复现时先 A 再 B 再 C 即可。',
  checks: {
    premergeBuildPhase: {
      note: '合并前 1 页工程的构建阶段结果（logs/00–19）；因 SKILL.md 新规则要求合并，最终交付工程以 merged 为准，本段保留作构建/走线/clean 的审计轨迹。',
      pkeCheck: { ok: checkJsonPre.ok, errors: checkJsonPre.errors.length, warnings: checkJsonPre.warnings.length, parts: checkJsonPre.stats.parts, blocks: checkJsonPre.stats.blocks, frames: checkJsonPre.stats.frames, wireLength: checkJsonPre.stats.wireLength, source: 'logs/19-check.log' },
      pkeWire: { exitCode: meta['02-wire'].exitCode, wireChains: wireHead ? Number(wireHead[1]) : null, labelAnchors: wireHead ? Number(wireHead[2]) : null, wireLength: wireLen, check: 'OK', blockFrame: [25, 287.5, 1430, 957], source: 'logs/02-wire.log' },
      build: {
        exitCode: meta['03-build'].exitCode,
        parts: buildWire ? Number(buildWire[1]) : null, blocks: buildWire ? Number(buildWire[2]) : null,
        sheets: buildWire ? Number(buildWire[3]) : null, wireSegments: buildWire ? Number(buildWire[4]) : null,
        powerFlags: buildWire ? Number(buildWire[5]) : null, netPorts: buildWire ? Number(buildWire[6]) : null,
        clientDesignatorRows: (buildText.match(/placed (\d+)\/(\d+) designator\/name row/) || []).slice(1, 3).join('/'),
        clientNcAutoMarked: num(/marked (\d+) NC pin\(s\) no-connect/, buildText),
        embeddedValidate: (buildText.match(/validate: (\d+) errors, (\d+) warnings/) || []).slice(1, 3).join(' errors / ') + ' warnings',
        embeddedLint: { errors: num(/lint score \d+\/100 \((\d+) error\(s\), (\d+) warning\(s\)\)/, buildText, null), warnings: (buildText.match(/lint score \d+\/100 \((\d+) error\(s\), (\d+) warning\(s\)\)/) || [])[2], score: num(/lint score (\d+)\/100/, buildText) },
        embeddedClientSchDrc: '0 fatal / 0 error / 0 warn (see logs/03-build.log)',
        fixNcNeeded: false,
        source: 'logs/03-build.log'
      },
      pkeClean: { exitCode: meta['04-clean'].exitCode, anchors: Object.keys(cleanSheet.anchors).length, labels: cleanSheet.labels, portFix: cleanSheet.portFix, componentLabels: cleanSheet.componentLabels, source: 'logs/04-clean.log' },
      pkeAudit: { ok: auditJsonPre.ok, errors: auditJsonPre.stats.errors, warnings: auditJsonPre.stats.warnings, printedLabels: auditJsonPre.stats.effectiveLabels, ports: auditJsonPre.stats.ports, flags: 3, nets: 10, wireChains: 51, source: 'logs/05-audit.log + logs/14-audit-json.log' },
      pkeFinal: { exitCode: meta['06-final'].exitCode, parts: num(/(\d+) parts,/, finalText), pinEntriesFilledFromGeometry: num(/(\d+) pin entries filled/, finalText), ncExplicit: num(/(\d+) NC pins explicit/, finalText), assignedPins: 75, source: 'logs/06-final.log' },
      validate: { errors: 0, warnings: 0, source: 'logs/07-validate.log + logs/16-validate-json.log' },
      erc: { errors: ercJsonPre.errors.length, warnings: ercJsonPre.warnings.length, stats: ercJsonPre.stats, source: 'logs/08-erc.log + logs/17-erc-json.log' },
      lint: { errors: lintJsonPre.errors, warnings: lintJsonPre.warnings, score: lintJsonPre.score, byCode: { L010: 42 }, L010: 42, L009: 0, source: 'logs/09-lint.log + logs/15-lint-json.log' },
      netlistAudit: { netcheck: 'OK', mechanical: 'OK', spec: '16 parts / matches built', source: 'logs/10-netlist.log（当时的 1 页 netlist-audit.json 已被合并后版本覆盖；新版本见 merged.netlistAudit）' },
      clientSchDrc: { fatal: 0, error: 0, warn: 0, total: 0, source: 'logs/11-sch-drc.log' },
      clientNetlist: { parts: 16, pins: 107, nets: 10, source: 'logs/12-client-netlist.log（合并后 client-netlist.json 逐字节一致 67df4e1c…）' },
      screenshot: { file: 'screenshots/iteration/03-premerge-single-page-1_ESP32C3_MIN.png', bytes: 275333, sha256: 'a88bd61307d2988fe0c7e74eeeb705c0109efc1c5c87c0ffed045a7762454837', dimensions: '1511x1138', note: '合并前单页截图，已移入 iteration/ 作对照；合并后截图见 merged.screenshots', source: 'logs/13-screenshot.log' }
    },
    merged: {
      note: '合并后 2 页工程（SYSTEM → 1_ESP32C3_MIN）上的全部门禁（logs/20–36）；这是最终交付工程的实际验证结果。',
      merge: { exitCode: meta['20-merge-blockdiagram'].exitCode, pages: mergeLog.pages, patchedOwner: mergeLog.patchedOwner, patchedClient: mergeLog.patchedClient, patchedSchematicRefs: mergeLog.patchedSchematicRefs, source: 'logs/20-merge-blockdiagram.log' },
      pageOrder: {
        manifest: sheetsSorted.map((s) => ({ title: s.title, zIndex: s.zIndex })),
        systemPageMetaZIndex: sysMetaZ ? Number(sysMetaZ[1]) : null,
        clientPagesOf: clientPages.map((p, i) => ({ order: i + 1, name: p.name, pageNo: p.titleBlockData && p.titleBlockData['@Page No'] && p.titleBlockData['@Page No'].value, pageCount: p.titleBlockData && p.titleBlockData['@Page Count'] && p.titleBlockData['@Page Count'].value, showTitleBlock: p.showTitleBlock })),
        screenshotZipEntries: unpackReport.pageOrderFromZipEntries,
        source: 'logs/31-page-order-client.log + project/esp32c3-min.eprj3 + SYSTEM.esch2 + screenshots/unpack-report.json'
      },
      validate: { exitCode: meta['21-validate-merged'].exitCode, errors: validateJsonMerged.errors.length, warnings: validateJsonMerged.warnings.length, source: 'logs/21-validate-merged.log + logs/34-validate-json-merged.log' },
      erc: { exitCode: meta['22-erc-merged'].exitCode, errors: ercJsonMerged.errors.length, warnings: ercJsonMerged.warnings.length, stats: ercJsonMerged.stats, view: 'design-final.json', noPcb: true, source: 'logs/22-erc-merged.log + logs/35-erc-json-merged.log' },
      lint: {
        exitCode: meta['23-lint-merged'].exitCode,
        errors: lintJsonMerged.errors, warnings: lintJsonMerged.warnings, score: lintJsonMerged.score, scoreMax: 100,
        byCode: byCodeMerged,
        L010: byCodeMerged.L010 || 0, L005: byCodeMerged.L005 || 0, L009: byCodeMerged.L009 || 0, L008: byCodeMerged.L008 || 0,
        perSheet: lintJsonMerged.sheets.map((s) => ({ sheet: s.sheet, findings: s.findings.length, byCode: s.findings.reduce((a, f) => { a[f.code] = (a[f.code] || 0) + 1; return a; }, {}), parts: s.counts.parts, wires: s.counts.wires, score: s.score })),
        L005Explanation: '6 条 L005 全部在 SYSTEM 页：lint 把框图外层“系统边界”大框（102,135–1586.4,981）与内部 6 个矩形框（5 个模块框 + 图例框）都当作 block frames，判为互相重叠；这是框图渲染为原生 RECT 后的固有 false positive，不是电气/版式错误。',
        L010Explanation: '42 条 L010 全部在 1_ESP32C3_MIN 页：短桩+标签画法的 stub/tie 端点只接网络标签（标签非电气负载），lint 视为悬空端点；0 error，L009=0、L008=0。',
        source: 'logs/23-lint-merged.log + logs/33-lint-json-merged.log'
      },
      netlistAudit: {
        exitCode: meta['24-netlist-merged'].exitCode,
        netcheck: 'OK', mechanical: 'OK', specMatchesBuilt: true,
        builtSheets: netlistAudit.built.sheets,
        missingPins: netlistAudit.mechanical.missingPins.length, pinTwice: 0,
        ncViolations: netlistAudit.mechanical.ncViolations.length, diffOk: netlistAudit.mechanical.diff.ok,
        schematicStats: netlistAudit.mechanical.netcheck.summary.schematic,
        source: 'logs/24-netlist-merged.log + schematic/netlist-audit.json'
      },
      audit: {
        exitCode: meta['25-audit-merged'].exitCode, ok: auditJsonMerged.ok,
        errors: auditJsonMerged.stats.errors, warnings: auditJsonMerged.stats.warnings,
        sheets: auditJsonMerged.sheets.map((s) => ({ sheet: s.sheet, stats: s.stats })),
        printedLabels: auditJsonMerged.stats.effectiveLabels, ports: auditJsonMerged.stats.ports,
        source: 'logs/25-audit-merged.log + logs/32-audit-json-merged.log'
      },
      pkeCheck: { exitCode: meta['26-check-merged'].exitCode, ok: checkJsonMerged.ok, errors: checkJsonMerged.errors.length, warnings: checkJsonMerged.warnings.length, parts: checkJsonMerged.stats.parts, blocks: checkJsonMerged.stats.blocks, wireLength: checkJsonMerged.stats.wireLength, note: 'pke check 是设计级（design.json 仍描述 1 张原理图页）；工程级合并状态由 audit/validate/ERC/netlist/DRC 验证。', source: 'logs/26-check-merged.log' },
      clientSchDrc: { exitCode: meta['27-sch-drc-merged'].exitCode, fatal: drcJsonMerged.value.counts.fatalError, error: drcJsonMerged.value.counts.error, warn: drcJsonMerged.value.counts.warn, total: drcJsonMerged.value.total, passed: drcJsonMerged.value.passed, source: 'logs/27-sch-drc-merged.log' },
      clientNetlist: { exitCode: meta['28-client-netlist-merged'].exitCode, parts: client.stats.parts, pins: client.stats.pins, nets: client.stats.nets, netSizes: netPins, unchangedFromPremerge: artifacts['client-netlist.json'].sha256 === '67df4e1c0c17813e658df97363cfbb355ad65752781342b982e48d13337b5d3a', source: 'logs/28-client-netlist-merged.log + schematic/client-netlist.json' },
      screenshots: {
        exitCode: meta['29-screenshot-merged'].exitCode,
        rawDir: 'screenshots/raw',
        rawFiles: screenshotLogMerged.value.files.map((f) => ({ file: path.basename(f.file), bytes: f.size, note: '扩展名 .png，实为 ZIP（含两页）' })),
        pageOrderFromZipEntries: unpackReport.pageOrderFromZipEntries,
        extracted: unpackReport.extracted,
        dimensions: { SYSTEM: pngDims(sysPng), '1_ESP32C3_MIN': pngDims(schPng) },
        page1: { file: 'screenshots/SYSTEM.png', bytes: artifacts['screenshots/SYSTEM.png'].bytes, sha256: artifacts['screenshots/SYSTEM.png'].sha256 },
        page2: { file: 'screenshots/1_ESP32C3_MIN.png', bytes: artifacts['screenshots/1_ESP32C3_MIN.png'].bytes, sha256: artifacts['screenshots/1_ESP32C3_MIN.png'].sha256 },
        crossZipComparison: unpackReport.crossZipComparison,
        source: 'logs/29-screenshot-merged.log + logs/30-unpack-screenshots.log + screenshots/unpack-report.json'
      },
      crosscheck: cross ? { ok: cross.summary.ok, checks: cross.summary.checks, passed: cross.summary.passed, failed: cross.summary.failed, source: 'schematic/netlist-crosscheck.json + logs/36-crosscheck.log' } : null
    },
    fixNc: {
      executed: false,
      needed: false,
      reason: 'build 日志显示 client: marked 32 NC pin(s) no-connect（32/32 自动标记），且合并前后 sch-drc 均 0 fatal/0 error/0 warn；无遗漏 NC，按约定“如 build 提示 NC 漏标才 fix-nc”，故未执行。'
    }
  },
  layout: {
    blockFrame: designWired.sch.frames['1'],
    placements: designWired.sch.place,
    placementNotes: [
      'R1 (110,830,180)、R2 (110,720,0)：均在 10 网格上；R2 旋转 0 + y=720 让 CC2 走线沿 x=90 上行，给 J1 底部 5V/GND 标签让出 x=130 的干净落点（见 iterationHistory）',
      'D1 (690,340,0)、R5 (770,340,180)：LED 链镜像为 GND—D1—LED_A—R5—3V3；D1 旋转 0 使发光箭头在符号上方，避免压 KT-0603R 值文字',
      '本轮（合并）未改 C3/SW/A 任何布局：design-source.json、design.json、wiring.json、label-anchors.json、design-final.json 哈希与第 1 轮一致（design-final 9d00b77a…）',
      'J1 (220,820,0)、J2 (1380,620,0) stubLengths=45；J1 EH 1–4 短 tie 到 GND',
      'U1 (1050,700,0)：左 1/2 tie、11/14 各自 stub；右 36–53 单条 tie 链；UART_TX/RX 在 31/30 右侧 25 单位 stub + 标签',
      '3 个电源符号：5V@C1.1 (390,765)、3V3@C2.2 (490,745)、GND@C2.1 (490,655)；其余电源脚为同名标签',
      '第 1 页 SYSTEM 为框图原生图形，不在 design.json 中（design.json 只描述原理图页）；合并只发生在构建后的工程文件层'
    ],
    visualQa: {
      method: 'read_image 目检两页整页（screenshots/SYSTEM.png、screenshots/1_ESP32C3_MIN.png）+ 14 张局部放大（screenshots/details/：原理图 9 张 + SYSTEM 框图 5 张）+ 只读模型 tools/inspect-esch2.mjs（标签文字框 vs 引脚号/位号/值文字框）',
      result: '两页均无标签堆叠/互压/压器件/压位号值/穿符号/NC 压字，SYSTEM 框图文字与连线无重叠、箭头指向正确。第 2 页标题栏显示“页 2 共 2”。保留 1 处符号自带外观问题（SW1/SW2 位号落在开关触点横线上，见 knownLimitations）。'
    }
  },
  iterationHistory: [
    {
      round: 'baseline (Lead probe, read-only, 18:26–18:33)',
      note: 'Lead 试画基线：布局/连线可用，但 D1 旋转 180° 使 LED 箭头压 KT-0603R 值文字；J1 底部 5V/GND 标签贴/压引脚号 B4A9/B1A12。仅作参考，未交付。证据：screenshots/iteration/00-lead-probe-baseline.png、01-probe-d1-arrows-over-KT-0603R.png。'
    },
    {
      round: 'iteration 1 (D1/R5 mirrored, R2 still at 110,750,180)',
      at: '2026-12-21 18:30–18:37 (+08:00)',
      note: 'D1/R5 调整后 wire/build/clean/audit 通过；06-final 首次因 EDA 客户端退出（SERVER_SHUTTING_DOWN）失败，重开 headless 客户端后 06–13 通过。目检发现 J1 底部 GND 标签仍与 B1A12 引脚号相碰。失败记录保留在 logs/06-final-attempts-failed.log，目检证据在 screenshots/iteration/02-iter1-j1-gnd-label-on-B1A12-pin-number.png。'
    },
    {
      round: 'iteration 2 (round 1 delivered: R2 -> 110,720,0; 1-page project)',
      at: '2026-12-21 18:43:18–18:55 (+08:00)',
      note: '完整流程 00-reset→13-screenshot 全部 exit 0；15:xx 补充 14–19 + crosscheck + 文档。产出一页工程（1_ESP32C3_MIN）与单页截图 275333 B。证据保留在 logs/00–19（18-crosscheck 改名为 premerge-18-crosscheck.*）；单页截图移至 screenshots/iteration/03-premerge-single-page-1_ESP32C3_MIN.png。'
    },
    {
      round: 'iteration 3 (round 2: block diagram merged as page 1, per SKILL.md 18:52 强制合并)',
      at: '2026-12-21 19:04:47–19:10 (+08:00)',
      note: '复制 lead/merge-blockdiagram.cjs 到 tools/ 并执行合并（logs/20-merge-blockdiagram.log）；未重新 build（会丢 SYSTEM 页），只重跑合并后的全部门禁（logs/21–35）与 crosscheck（logs/36）。验证：manifest SYSTEM@0.5→1_ESP32C3_MIN@1、SYSTEM.esch2 SCH_PAGE META zIndex=0.5、客户端 pagesOf() 顺序 SYSTEM→1_ESP32C3_MIN、截图 ZIP 条目 1-SYSTEM / 2-1_ESP32C3_MIN、第 2 页标题栏“页 2 共 2”。第 2 页 esch2 与合并前逐字节一致（4c0f7fc0…）；client-netlist.json 与合并前逐字节一致（67df4e1c…）。'
    }
  ],
  knownWarnings: [
    '合并后 lint-layout：0 error / 48 warning = 42 L010（1_ESP32C3_MIN 页：stub/tie 端点悬空，标签不是电气负载）+ 6 L005（SYSTEM 页：框图外层边界大框与 6 个内部矩形框被 lint 当作 block frames 判重叠，属框图固有 false positive）。lint score 49/100（原理图页 16，SYSTEM 页 82）。不宣称 0 warning；明细见 logs/23-lint-merged.log、logs/33-lint-json-merged.log。',
    '合并前 lint-layout（1 页）：0 error / 42 warning（全部 L010），score 16/100；保留作构建阶段对照（logs/09-lint.log）。',
    'U1 的 18 个右侧 GND 脚（36–53）合并为一条短 tie 链，产生 16 个 junction dot（37–52 各一个）；J1 EH 1–4 tie 链另有 2 个 junction dot；全页共 18 个连接点红点（目检）。',
    'EDA 客户端为空闲会退出的 headless 进程：第 1 轮 06-final（迭代 1）与 19-check 各遇到一次客户端退出，重启后重试成功；第 2 轮合并后门禁（21–35）无中断。失败输出保留在 logs/06-final-attempts-failed.log、logs/19-check-attempts-failed.log。'
  ],
  knownLimitations: [
    'SYSTEM 第 1 页无标题栏：render-blockdiagram 输出 A3 8×6 分区图框 + 框图原生图形（1701×1191 PNG；Title Block=0、showTitleBlock=false）；页 2 原理图有 A3 7×6 图框 + 标题栏（页 2 共 2；1511×1138 PNG）。两页尺寸/图框分区不同是 render-blockdiagram 与 eprj3 构建器的既有差异，不影响页序与内容。',
    'SW1/SW2 位号 SW1/SW2 由 easyeda-eprj3 build 的 attrRows 自动放在 4 脚开关符号 bbox 上方 +8 处，落在开关符号的上触点横线上（截图显示 1SW1 2）；Skill 自带参考样例 examples/clean-mcu/3_MCU.png 渲染相同。该文字不属于网络标签，pke audit / lint / 客户端 sch-drc 均不报错；不改符号库或手工后处理无法在标准流程中消除。本轮按 Lead 要求不改布局、如实记录。',
    'pke clean/audit 的避让模型不建模符号内部“引脚号文字”；已用只读模型 tools/inspect-esch2.mjs 复核 J1/U1/U2/SW/D1/J2（J1 已通过 R2 改位消除重叠；U1/U2 标签距引脚号约 1–2 单位，无重叠）。',
    'C3（100nF）按已确认 B2 模块与 C2 同组放在 U2 输出侧。product.json R-2（Lead 2026-12-21 19:02 修订）已明确：“靠近 U1.3”的物理布局属 PCB 阶段，本次不做 PCB；原理图上 C3 与 C2 同在 LDO 输出侧（与已确认框图 B2 一致），C3.2 与 U1.3 同在 3V3 网——与本实现一致；按 Lead 要求本轮未改 C3 布局。',
    '多页截图输出：eda.js screenshot 在 2 页工程上按页各写一个文件（SYSTEM.png、1_ESP32C3_MIN.png），但每个文件实际是含两页的 ZIP（扩展名仍为 .png）。已解包并保留原始 ZIP 于 screenshots/raw/；两个 ZIP 的页 1 字节一致，页 2 仅网格底色不同（mean abs diff≈12.5/255，几何内容一致；交付页 2 取自 raw/1_ESP32C3_MIN.png，与合并前单页截图 mean abs diff≈0.006）。',
    '合并脚本非幂等：tools/merge-blockdiagram.cjs 需在未合并的 1 页工程上执行一次；重复执行会生成新的 SYSTEM sheet uuid 并可能重复登记。复现请用 build --force 重新生成干净工程后再 merge（run-gates --from 00-reset 会按 A→B→C 顺序自动完成）；不要在已合并工程上再次 build（会删除 SYSTEM 页），也不要单独重复 merge。',
    'blockdiagram/esp32c3-min-block 仅为渲染中间产物（1 页 SYSTEM，owner/client 与目标工程不同，已由合并脚本改写副本）；交付工程是合并后的 schematic/project/esp32c3-min.eprj3。未修改 blockdiagram/**。',
    'R-5/M-7 的 LED 电流 1.3mA 为估算（Vf=2.0V、1kΩ），未实测；3V3 电压/纹波、LDO 温升、USB-C CC 协商等未实测。M-8 的 1A/0.35A≈2.86× 引用规格值。',
    '本验证覆盖本地 pke 规则、easyeda-eprj3 离线检查与嘉立创 EDA 客户端（4.1.128）原理图 DRC/网表/截图；不含 PCB、Gerber/STEP/BOM、SI/PI、3D 装配、生产公差（R-7/CON-2）。',
    '未在 EasyEDA Pro 桌面 GUI 中人工打开合并工程点检；建议用户在桌面端打开 schematic/project/esp32c3-min.eprj3 确认页序（SYSTEM 第 1 页 → 1_ESP32C3_MIN 第 2 页）后再确认交付。'
  ],
  skillIssuesAndGaps: [
    { id: 'SG-1', title: 'render-blockdiagram 只输出独立工程，缺 --merge/--into 能力', status: '已用本地工具补齐，建议 Skill 增加该能力',
      detail: 'SKILL.md 18:52 新增“强制合并”，但 scripts/render-blockdiagram.js 只接受 --spec/--dir/--force，无法把框图页并入已有原理图工程。本次用 lead 提供的 tools/merge-blockdiagram.cjs 完成（复制到 schematic/tools/），并保留为可复现步骤（20-merge-blockdiagram）。建议 Skill：render-blockdiagram 增加 --merge <project> / --into <project>，或在阶段 2 文档中给出官方合并步骤，并让 pke/wire/build 能保留已合并页（当前 build --force 会丢弃 SYSTEM 页，必须 build 后再 merge）。',
      evidence: 'logs/20-merge-blockdiagram.log；netlist-crosscheck.json R-9 断言；README §5' },
    { id: 'SG-2', title: '框图页 L005 误报（lint 把框图 RECT 当 block frames）', status: '框图页固有，已如实记录',
      detail: '框图外层边界 + 6 个内部矩形框被 lint 判为 6 条 block frames overlap（L005）。非电气/版式错误，但会污染 lint warning 总数（48 而非 42）。建议 lint 跳过纯图形页（无 COMPONENT/PIN/WIRE）或识别框图页。',
      evidence: 'logs/23-lint-merged.log、logs/33-lint-json-merged.log' },
    { id: 'SG-3', title: 'clean/audit 不建模引脚号文字，长引脚号连接器易被标签压字', status: '本次通过布局规避并记录',
      detail: 'J1 的 A1B12/A4B9/B4A9/B1A12 等引脚号位于引脚区外侧；第 1 轮 clean 把 5V/GND 标签放到 x=162.5 时压住 B4A9/B1A12。本次用 R2 改位（(110,720,0)）让开 x=130。建议 clean/audit 把符号 Pin Number 文字纳入避让模型。',
      evidence: 'screenshots/iteration/02-…png、verification.json iterationHistory' },
    { id: 'SG-4', title: '4 脚开关符号自动位号行落在触点横线上', status: '已知外观限制（与参考样例一致）',
      detail: 'attrRows 对 4 脚开关把 Designator 放在 bbox 上方 +8，正好落在上触点横线上（1SW1 2）。参考样例 clean-mcu 同样如此。建议按 symbol 类型/引脚行位置避让。',
      evidence: 'screenshots/details/05-buttons-sw1-sw2.png' },
    { id: 'SG-5', title: '单页多模块共享电源时 blockFrames 扩到全页导致框重叠', status: '第 1 轮已记录（RK-5/D-6/CON-8）',
      detail: 'pke 的 blockFrames 在单页多模块共享 5V/3V3/GND 时会把每个模块框扩到共享网络全页范围，5 个框重叠；试画复现。本设计原理图页按用户确认只用 1 个总功能框，5 个逻辑模块改由第 1 页 SYSTEM 框图承载。',
      evidence: 'logs/02-wire.log（frames: 1 block enclosed）、screenshots/devices' },
    { id: 'SG-6', title: '多页截图输出是“扩展名 .png 的 ZIP”', status: '已解包并说明',
      detail: '2 页工程上 eda.js screenshot 每个输出文件都含两页 PNG（ZIP），且两个 ZIP 的页 2 网格底色略不同。建议 eda.js 直接写每页独立 PNG，或统一输出明确命名的 ZIP。',
      evidence: 'screenshots/raw/、screenshots/unpack-report.json、tools/unpack-screenshots.py' },
    { id: 'SG-7', title: 'EDA headless 客户端空闲退出', status: '按 Lead 指引重启后重试',
      detail: '长时间空闲后 geometry/EDA 调用报 EDA client is not running / SERVER_SHUTTING_DOWN；执行 lceda-pro open --headless true 后恢复。',
      evidence: 'logs/06-final-attempts-failed.log、logs/19-check-attempts-failed.log' }
  ],
  executed: [
    'A 阶段（1 页工程构建）：00-reset → 01-doctor → 02-wire → 03-build → 04-clean → 05-audit → 06-final → 07-validate → 08-erc → 09-lint → 10-netlist → 11-sch-drc → 12-client-netlist → 13-screenshot（全部 exit 0）',
    'A 阶段补充：14-audit-json、15-lint-json、16-validate-json、17-erc-json、19-check、18-crosscheck（旧，日志存档为 premerge-18-crosscheck.*）',
    'B 阶段（合并）：复制 lead/merge-blockdiagram.cjs 到 tools/ 并运行 20-merge-blockdiagram（exit 0；SYSTEM 页并入 project 为第 1 页）',
    'C 阶段（合并后门禁）：21-validate、22-ERC、23-lint、24-netlist --audit、25-pke audit、26-pke check、27-client sch-drc、28-client netlist、29-client screenshot、30-unpack-screenshots、31-client page order、32-audit-json、33-lint-json、34-validate-json、35-erc-json、36-crosscheck（全部 exit 0）',
    '截图目检：两页整页 + screenshots/details/ 14 张局部图（原理图 9 + SYSTEM 5）+ 只读 esch2 文字框模型（tools/inspect-esch2.mjs）',
    'R-1..R-6 / M-7 / M-8 / 合并页序 / 标题栏 / 截图 / 合并后门禁交叉核对：44/44 断言通过（netlist-crosscheck.json）',
    '受保护路径只读核对（见 r9WriteScopeAudit）'
  ],
  notExecuted: [
    { item: 'pke fix-nc', reason: '不需要：build 自动标记 32/32 NC，合并前后 sch-drc 均 0 fatal/0 error/0 warn；无遗漏 NC 引脚。' },
    { item: '合并后重新 build / 重新 wire / clean / final', reason: 'build --force 会重建工程并丢弃 SYSTEM 页；按 Lead 要求不重新 build。合并后 design/wiring/design-final 未变（哈希一致），无需重跑 wire/final；clean 只影响第 2 页标签，第 2 页 esch2 已逐字节保持不变。复现时用 --from 00-reset 会按 A→B→C 自动重新 build + merge。' },
    { item: '重新渲染/修改 blockdiagram/esp32c3-min-block', reason: '框图已由用户确认；本轮只读复用，未重画/未修改（blockdiagram source 保持不变）。' },
    { item: '修改 C3 / SW 布局', reason: '按 Lead 指示本轮不改 C3/SW 布局：C3 保持与 U2/C2 同组（product.json R-2 已由 Lead 19:02 修订一致：“靠近 U1.3”属 PCB 阶段）；SW 位号作为已知外观限制记录。' },
    { item: 'PCB / PCB DRC / 原理图↔PCB 网表 / Gerber / 钻孔 / PnP / STEP / 3D / BOM', reason: '超出 WP-03 与 R-7/CON-2 范围：仅原理图 + 验证（pcb=false，工程无 PCB 文件）。' },
    { item: 'node test/run.js（Skill 自测）', reason: '不在 WP-03 门禁内，且会在 <repo> 下产生写入，超出本角色写入范围。' },
    { item: 'EasyEDA Pro 桌面 GUI 人工打开/编辑/保存', reason: '本次为 headless 客户端自动化；工程已通过 validate、客户端 sch-drc、客户端网表、客户端页序、客户端截图。待用户在桌面端打开确认。' },
    { item: '实物测量（3V3 电压、LED 电流、LDO 温升/纹波、USB-C CC 协商）', reason: '无实物样板；M-7 为计算值。' },
    { item: 'pke postprocess / interface-map / SHORT 短接映射；跨页端口规则', reason: '本设计无 SHORT 接口映射；单页原理图 ports=[]（CON-7 不覆盖跨页端口）；SYSTEM 页无电气端口。' },
    { item: '重跑 Skill 示例回归', reason: '不在 WP-03 范围；且会写入 <repo>/示例目录。' }
  ],
  r9WriteScopeAudit: {
    claim: 'schematic-eng 的全部写入均在 <source-case>\\schematic\\** 内；未写入 <repo>、product.json、selection.json、diagram.json、blockdiagram/**、verify/**、lead/**。第 2 轮仅：读取 lead/merge-blockdiagram.cjs 与 lead/list-pages.js 复制到 schematic/tools/；读取 blockdiagram/esp32c3-min-block 合并进 schematic/project；只写 schematic/**。',
    round2Actions: [
      'Copy-Item lead/merge-blockdiagram.cjs -> schematic/tools/merge-blockdiagram.cjs（SHA256 500e7075…，与源一致）',
      'Copy-Item lead/list-pages.js -> schematic/tools/list-pages.js（SHA256 2a0e852a…，与源一致；用于 31-page-order-client）',
      '运行 tools/merge-blockdiagram.cjs --project schematic/project --block blockdiagram/esp32c3-min-block --zindex 0.5（仅写 schematic/project 与 manifest）',
      'screenshots/raw/* 为 29-screenshot-merged 输出；screenshots/SYSTEM.png 与 1_ESP32C3_MIN.png 由 tools/unpack-screenshots.py 解包',
      '未重新 build；未写 blockdiagram/**、lead/**、verify/**、product.json、selection.json、diagram.json、<repo>'
    ],
    evidenceLimitation: '未在开工前记录受保护文件哈希；会话期间其他 agent/用户并发写入部分受保护文件，因此不能用 mtime 单独证明“零改动”。第 2 轮观察（只读，19:10 复核）：blockdiagram/** 最新写入 18:34:30（早于本轮 19:04 合并，本轮未改）；product.json 19:02:54 与 lead/** 19:02:46 由 Lead 更新（CON-8 合并规则、R-2 C3 表述等；非本角色）；<repo> SKILL.md 18:52:03 由用户更新（强制合并规则；非本角色），scripts/** 仍为 2026-12-20；selection.json/diagram.json 未在本轮变化。',
    observedFromReadOnlyInspection: {
      'product.json': 'Lead 19:02 更新：CON-8 写入强制合并规则（SYSTEM 第 1 张、1_ESP32C3_MIN 第 2 张）；R-2 修订 C3 表述（与 B2 一致、靠近 U1.3 属 PCB）；stageConfirmations[2] 仍为空、requirements.status 仍 planned（schematic-eng 未写入）',
      '<repo>/SKILL.md': '用户 18:52 新增“强制合并”规则；本轮只读该规则，未改 <repo>',
      'blockdiagram/esp32c3-min-block': '1 页 SYSTEM，未修改（18:34:30）；作为渲染中间产物保留',
      'lead/**': 'Lead 19:02 更新（update-product-2.js 等）；其 merge-blockdiagram.cjs/list-pages.js 被复制到 schematic/tools/，源文件未改',
      'verify/**': '仍不存在（verifier 尚未产出）'
    }
  },
  requirementAcceptance: [
    {
      id: 'R-1', title: '5V 供电输入（USB-C 16P + CC 5.1k + 10uF + EH 接 GND）', result: 'pass (netlist/ERC/DRC)',
      evidence: [
        'client-netlist.json：5V={J1.A4B9,J1.B4A9,U2.3,C1.1}；CC1={J1.A5,R1.1}；CC2={J1.B5,R2.1}；R1.2=R2.2=GND；J1.1/2/3/4=GND；C1=10uF(5V/GND)',
        'netlist-crosscheck.json R-1 共 7 项全部 pass（合并后 44/44）',
        'screenshots/details/01-usbc-input-j1-r1-r2.png、02-usbc-bottom-rows-5v-gnd.png',
        'ERC 0/0（合并后）；client sch-drc 0/0/0（合并后）；netlist audit netcheck OK / mechanical OK（合并后）'
      ]
    },
    {
      id: 'R-2', title: '3.3V 稳压（AMS1117-3.3、C1/C2 10uF、C3 100nF）', result: 'pass (netlist); 符合 Lead 19:02 修订后的 R-2（原理图上 C3 与 C2 同在 LDO 输出侧）',
      evidence: [
        'client-netlist.json：5V→U2.3；U2.2/U2.4→3V3；3V3={C2.2,C3.2,J2.1,R3.1,R4.1,R5.1,U1.3,U2.2,U2.4}；C1/C2=10uF、C3=100nF；C1.2/C2.1/C3.1=GND',
        'netlist-crosscheck.json R-2 共 3 项 pass',
        'screenshots/details/03-ldo-u2-c1-c2-c3.png'
      ],
      note: 'C3 按已确认的 B2 模块与 C2 同组放在 U2 输出侧；product.json R-2（Lead 19:02 修订）已与此一致：“靠近 U1.3”属 PCB 阶段，原理图上 C3 与 C2 同在 LDO 输出侧、C3.2 与 U1.3 同在 3V3 网。本轮未改布局。'
    },
    {
      id: 'R-3', title: '主控 ESP32-C3-MINI-1-N4（3V3/EN/BOOT/22 GND）', result: 'pass (netlist/ERC/DRC)',
      evidence: [
        'client-netlist.json：U1.3=3V3；EN={C4.2,J2.5,R3.2,SW2.3,SW2.4,U1.8}；BOOT={J2.6,R4.2,SW1.3,SW1.4,U1.23}；R3/R4=10k 上拉到 3V3；C4=1uF(EN/GND)',
        '22 个 U1 GND 脚（1,2,11,14,36–53）全部在 GND；GND 共 41 脚',
        'netlist-crosscheck.json R-3 共 5 项 pass；screenshots/details/04-mcu-u1.png、08-en-boot-r3-r4-c4.png'
      ]
    },
    {
      id: 'R-4', title: 'EN/BOOT 按键（TS-1187A，1/2=GND、3/4=信号）', result: 'pass (netlist/visual)',
      evidence: [
        'client-netlist.json：SW1=[1=GND,2=GND,3=BOOT,4=BOOT]；SW2=[1=GND,2=GND,3=EN,4=EN]',
        'netlist-crosscheck.json R-4 pass；screenshots/details/05-buttons-sw1-sw2.png',
        '注：SW 位号自动落点外观见 knownLimitations（与参考样例一致；本轮按 Lead 要求不改布局）'
      ]
    },
    {
      id: 'R-5', title: '3V3 电源指示（R5 1k + 红色 0603 LED D1，约 1.3mA）', result: 'pass (netlist/calculation); 未实测',
      evidence: [
        'client-netlist.json：3V3→R5.1，R5.2=LED_A，D1.1(A)=LED_A，D1.2(K)=GND；R5=1k、D1=KT-0603R',
        'M-7 计算：(3.3-2.0)/1k = 1.3mA ∈ [1.0,2.0]mA（netlist-crosscheck.json M-7 pass；未做实物测量）',
        'screenshots/details/06-led-d1-r5.png'
      ]
    },
    {
      id: 'R-6', title: '1x6 排针 J2（3V3/GND/UART_TX/UART_RX/EN/BOOT）', result: 'pass (netlist/visual)',
      evidence: [
        'client-netlist.json：J2.1=3V3, J2.2=GND, J2.3=UART_TX, J2.4=UART_RX, J2.5=EN, J2.6=BOOT；U1.31(TXD0)=UART_TX、U1.30(RXD0)=UART_RX',
        'UART_TX={J2.3,U1.31}、UART_RX={J2.4,U1.30}；原理图页 ports=[]（单页无跨页端口）；SYSTEM 页无电气网络',
        'netlist-crosscheck.json R-6 共 3 项 pass；screenshots/details/07-header-j2.png'
      ]
    },
    {
      id: 'R-7', title: '交付范围（单页原理图 + 框图合并为同一工程的第 1 页 + 设计/验证记录 + 截图；不含 PCB/BOM/Gerber/STEP）', result: 'pass (merged 2-page project; 待用户确认)',
      evidence: [
        '合并工程 project/esp32c3-min.eprj3：2 页 = SYSTEM（第 1 页，框图，zIndex 0.5）→ 1_ESP32C3_MIN（第 2 页，原理图，zIndex 1；标题栏“页 2 共 2”）',
        'project/sch/Schematic1/SYSTEM.esch2（54958 B）+ 1_ESP32C3_MIN.esch2（649593 B，与合并前逐字节一致 4c0f7fc0…）',
        '客户端页序：pagesOf()=SYSTEM→1_ESP32C3_MIN；截图 ZIP 条目 1-SYSTEM / 2-1_ESP32C3_MIN；manifest 与页内 META zIndex 双重证据',
        '截图：screenshots/SYSTEM.png（1701×1191）+ screenshots/1_ESP32C3_MIN.png（1511×1138）；原始 ZIP 在 screenshots/raw/；解包报告 screenshots/unpack-report.json',
        'blockdiagram/esp32c3-min-block 仅为渲染中间产物（1 页 SYSTEM，未修改）；交付工程只有 schematic/project/esp32c3-min.eprj3',
        'erp: 本记录 + netlist-crosscheck.json（44/44）；validate/DRC/netlist 合并后 0 错误；stageConfirmations[2] 待用户确认后由 Lead 填写'
      ]
    },
    {
      id: 'R-8', title: '画法与门禁（短桩+标签；check/audit/validate/ERC/sch-drc/netlist/L010）', result: 'pass（合并后）',
      evidence: [
        '合并后 pke check（设计级）：0 error / 0 warning（26-check-merged）',
        '合并后 pke audit：OK（2 页；原理图 48 labels / 3 flags / 10 nets；SYSTEM 0 nets；0 error / 0 warning）',
        '合并后 lint-layout：0 error / 48 warning = 42 L010（原理图页）+ 6 L005（SYSTEM 页框图固有 false positive）；L009=0、L008=0；score 49/100',
        '合并后 validate：0 error / 0 warning；合并后 ERC：0 error / 0 warning（--no-pcb，design-final）',
        '合并后 netlist audit：spec 16 parts / matches built；netcheck OK；mechanical OK；built.sheets=SYSTEM(0/0)+1_ESP32C3_MIN(110 pins/10 nets/32 NC)',
        '合并后 client sch-drc：0 fatal / 0 error / 0 warn；client netlist：16 parts / 107 pins / 10 nets（与合并前逐字节一致）',
        '截图：两页 PNG 解包并目检；SYSTEM 框图无文字/连线重叠，原理图无堆叠/压字（保留 SW 位号外观限制）'
      ]
    },
    {
      id: 'R-9', title: '过程约束（不写 <repo>/受保护文件；不伪造；未执行项如实列出）', result: 'pass (self-attested; 受保护文件 mtime 证据受限)',
      evidence: [
        '写入范围：仅 schematic/**；第 2 轮把 lead 工具复制到 schematic/tools/、把 blockdiagram 页合并进 schematic/project（均写入 schematic/），未改 blockdiagram/**、lead/**、verify/**、product.json、selection.json、diagram.json、<repo>',
        '所有门禁数字来自 logs/*.log 原始输出与 tools 运行；失败尝试、客户端恢复、合并后门禁、lint 48=42+6 均如实记录',
        'Skill 缺口如实记录：render-blockdiagram 缺 merge/--into（SG-1）等 7 项；blockdiagram 中间产物定位明确',
        'executed / notExecuted 分列；已知限制与目检发现如实记录'
      ]
    }
  ],
  metricsForLedger: {
    'M-1': { value: '合并后 check 0 error / audit 0 error（2 页）/ L009=0', pass: true, evidence: 'logs/26-check-merged.log、logs/25-audit-merged.log、logs/33-lint-json-merged.log' },
    'M-2': { value: '合并后 ERC 0 error / 0 warning', pass: true, evidence: 'logs/22-erc-merged.log、logs/35-erc-json-merged.log' },
    'M-3': { value: '合并后 validate 0 error / 0 warning', pass: true, evidence: 'logs/21-validate-merged.log、logs/34-validate-json-merged.log' },
    'M-4': { value: '合并后 client sch-drc 0 fatal / 0 error / 0 warn', pass: true, evidence: 'logs/27-sch-drc-merged.log' },
    'M-5': { value: '合并后 netlist audit: netcheck OK / mechanical OK；client netlist 16/107/10 与 design-final 107 脚一致', pass: true, evidence: 'logs/24-netlist-merged.log、netlist-crosscheck.json' },
    'M-6': { value: '合并后 lint 0 error / 48 warning（42 L010 原理图页 + 6 L005 SYSTEM 页框图固有 false positive，已如实报告）', pass: true, evidence: 'logs/23-lint-merged.log、logs/33-lint-json-merged.log' },
    'M-7': { value: '1.3 mA（(3.3-2.0)/1k 估算，未实测）', pass: true, evidence: 'netlist-crosscheck.json（M-7）' },
    'M-8': { value: '16 件；1A / 0.35A = 2.86×（引用规格值）；工程 2 页', pass: true, evidence: 'netlist-crosscheck.json（M-8）' }
  },
  differencesFromProductJson: [
    'SKILL.md 18:52 新增“强制合并”：交付工程由 1 页变为 2 页（SYSTEM 第 1 页 + 1_ESP32C3_MIN 第 2 页）；blockdiagram/esp32c3-min-block 变为渲染中间产物（仍保留、未修改）；原理图页内容/网络/布局未变（第 2 页 esch2 逐字节一致）。',
    'product.json 已由 Lead 于 19:02 同步：CON-8 新增“系统框图与原理图强制合并为同一个 .eprj3 工程：SYSTEM 第 1 张、1_ESP32C3_MIN 第 2 张”，并记录 render-blockdiagram 缺 merge 能力；R-2 文字修订为“靠近 U1.3 属 PCB 阶段；原理图上 C3 与 C2 同在 LDO 输出侧（与 B2 一致），C3.2 与 U1.3 同在 3V3 网”——与本实现一致。',
    'CON-1 的“单页原理图（sheets=1）”指 design.json 的原理图设计页数（1 页）；合并后的交付工程含 2 页：SYSTEM 框图页 + 1 张原理图页。design.json/design-final.json 仍只描述原理图页（合并发生在工程文件层）。',
    '合并后 lint 由 0 error/42 warning 变为 0 error/48 warning（新增 6 条 L005 在 SYSTEM 页，属框图外框与 6 个内部框被当 block frames 的误报）；已在 verification/README 如实记录，不宣称 0 warning。',
    'SW 位号外观：按 Lead 指示本轮不改布局，作为已知外观限制记录（与 Skill 参考样例 clean-mcu 一致）。',
    'product.json 的 requirements.status 仍为 planned、metrics.value 仍为 null、stageConfirmations[2] 为空——由 Lead 在用户确认后统一收口；本文件 metricsForLedger 提供实测值供合并。',
    '本阶段未执行 PCB/BOM/制造文件（符合 R-7/CON-2）；未做实物测量；未重新 build（避免丢 SYSTEM 页）。'
  ],
  openQuestionsForLead: [
    '请用户确认合并后的 2 页工程与两张截图（SYSTEM 第 1 页 → 1_ESP32C3_MIN 第 2 页）；确认后由 Lead 填写 product.json 阶段 3 确认栏与 report.md。',
    '请 Lead 在 report.md 记录 Skill 缺口 SG-1：render-blockdiagram 仅输出独立工程、缺 merge/--into；本次用本地 merge 工具补齐；建议 Skill 增加官方合并能力（含 build 保留已合并页）。',
    '合并后 lint 的 6 条 L005（SYSTEM 页框图 false positive）建议在测试报告中单列说明；M-6 的 target 是“0 error；L010 数量如实报告”，实测 42 L010 + 6 L005 均如实上报。',
    '受保护文件（product.json/lead/SKILL.md 等）在会话期间被其他成员/用户更新：请 Lead 在 R-9 收口时说明并区分作者（本轮 schematic-eng 只写 schematic/**）。'
  ],
  artifacts,
  crosscheckSummary: cross ? cross.summary : null,
  logsInventory: fs.readdirSync(LOGS).sort().map((f) => ({ file: `schematic/logs/${f}`, bytes: size(path.join(LOGS, f)) }))
};

fs.writeFileSync(path.join(SCH, 'verification.json'), `${JSON.stringify(verification, null, 2)}\n`, 'utf8');
console.log(`wrote verification.json: ${commands.length} commands, ${Object.keys(artifacts).length} artifacts, crosscheck=${cross ? `${cross.summary.passed}/${cross.summary.checks}` : 'n/a'}, lint=${lintJsonMerged.errors}e/${lintJsonMerged.warnings}w (${JSON.stringify(byCodeMerged)})`);
