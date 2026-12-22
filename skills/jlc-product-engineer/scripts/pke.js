#!/usr/bin/env node
'use strict';

/**
 * pke — local schematic hygiene tooling for the jlc-product-engineer skill.
 *
 * Commands:
 *   doctor                 show toolchain paths
 *   wire --design <f> --spec <wiring.json>
 *                          generate clean physical wiring: one chain per net,
 *                          port stubs next to pins, label anchors
 *   polish --design <f>    auto-frame blocks + one clean label per net
 *   check --design <f>     frames, directness (W001/W002/W003), label rules
 *   build --design <f> --dir <p> [--schematic-only]
 *                          polish + check + run easyeda-eprj3 build
 *   clean --project <p> --spec label-anchors.json
 *                          post-build: fix port orientation + place labels
 *   audit --project <p>    audit built sheets: stacked/duplicate labels,
 *                          port orientation and port stubs, multi-chain nets
 *   postprocess            legacy JSON-spec postprocess (interface maps)
 */

const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { readJson, writeJson, parseArgs, printHelp, commandExists } = require('./lib/util');
const eprj3 = require('./lib/eprj3');
const sch = require('./lib/sch');
const projectPostprocess = require('./lib/project-postprocess');
const cleanWiring = require('./lib/clean-wiring');
const cleanPostprocess = require('./lib/clean-postprocess');
const blockMerge = require('./lib/blockdiagram-merge');

const OPTIONS = [
  { name: 'design', hasValue: true },
  { name: 'dir', hasValue: true },
  { name: 'project', hasValue: true },
  { name: 'spec', hasValue: true },
  { name: 'out', hasValue: true },
  { name: 'report', hasValue: true },
  { name: 'eprj3', hasValue: true },
  { name: 'max-detour', hasValue: true },
  { name: 'max-excess', hasValue: true },
  { name: 'max-port-gap', hasValue: true },
  { name: 'anchors', hasValue: true },
  { name: 'refs', hasValue: true },
  { name: 'margin', hasValue: true },
  { name: 'bottom', hasValue: true },
  { name: 'top', hasValue: true },
  { name: 'json' },
  { name: 'dry-run' },
  { name: 'keep-frames' },
  { name: 'force' },
  { name: 'schematic-only' },
  { name: 'no-polish' },
  { name: 'no-check' },
  { name: 'no-port-fix' },
  { name: 'merge-block', hasValue: true },
  { name: 'block', hasValue: true },
  { name: 'block-sheet', hasValue: true },
  { name: 'block-zindex', hasValue: true },
  { name: 'sheet', hasValue: true },
  { name: 'zindex', hasValue: true },
  { name: 'no-preserve-pages' },
  { name: 'help', alias: ['h'] }
];

const HELP = [
  'pke — 本地原理图工程工具（jlc-product-engineer）',
  '',
  '用法:',
  '  node scripts/pke.js doctor [--eprj3 <dir>]',
  '  node scripts/pke.js wire --design design.json --spec wiring.json [--out design.json] [--anchors label-anchors.json]',
  '  node scripts/pke.js polish --design design.json [--out out.json] [--dry-run] [--keep-frames]',
  '  node scripts/pke.js check  --design design.json [--max-detour 40] [--max-excess 20] [--max-port-gap 120] [--json]',
  '  node scripts/pke.js build  --design design.json --dir <project> [--schematic-only] [--force] [--report build.json]',
  '                             [--merge-block <block-project>] [--block-sheet SYSTEM] [--no-preserve-pages]',
  '  node scripts/pke.js merge-block --project <dir> --block <block-project> [--sheet SYSTEM] [--zindex 0.5]',
  '  node scripts/pke.js clean --project <dir> --spec label-anchors.json [--no-port-fix] [--eprj3 <dir>]',
  '  node scripts/pke.js audit --project <dir> [--max-port-gap 120] [--json]',
  '  node scripts/pke.js fix-nc --project <dir> --refs D8.2 [--eprj3 <dir>]',
  '  node scripts/pke.js final --design design.json [--out design-final.json]',
  '  node scripts/pke.js postprocess --project <dir> --spec postprocess.json [--eprj3 <dir>]',
  '',
  '要点:',
  '  wire    从器件摆放和接线 spec 生成「短桩+标签」走线：端口贴脚直线短接；',
  '          2 脚短网络直连；相邻同网脚短 tie；其余脚短 stub+标签；每页每电源网络',
  '          至少 1 个电源符号；busNets 可让指定电源网络走物理树。',
  '  polish  自动给每个功能块生成外框；接触端口/电源符号的导线隐藏标签，',
  '          其余每条链保留一个可见标签（同网多标签允许，不叠放）。',
  '  check   检查：器件在模块框内；两脚绕远（W002）、端口未贴脚/非直线（W003）、',
  '          多脚绕远（W001）；名字符号叠放/符号链带标签（L001）、无名字（L002）、',
  '          无名字链（L003）。',
  '  clean   构建后处理：按成品真实几何逐链放标签（真实本体/位号值文字/端口名/',
  '          已放标签避让），修正 PORT_IN/OUT 朝向与名字侧；同网多标签各就各位。',
  '  audit   检查成品页：L-STACK/L-OVERLAP/L-ONPART/L-TEXT/L-SYMOVERLAP、',
  '          PORT-ORIENT/PORT-STUB/PORT-WIRE；同网多标签允许，同坐标堆叠报错。',
  '  fix-nc  通过客户端 API 给遗漏的 NC 引脚补 no-connect（部分输出型引脚',
  '          不会被自动标记，sch DRC 会报 CHECKFLOATPIN）。',
  '  final   用几何把 autoNC 引脚显式写成 "NC"，生成 ERC/netlist-audit 用的',
  '          design-final.json（不是构建输入；避免独立检查把 NC 脚报成悬空）。',
  '  build   先 polish/check，再调用 easyeda-eprj3 工具链构建 .eprj3 工程。',
  '          --force 重建前会快照工程中不属于 design 的额外页（如合并进来的 SYSTEM 框图），',
  '          重建后自动按原顺序恢复到最前面（--no-preserve-pages 关闭；--merge-block 构建后',
  '          立即合并一个已渲染的框图工程）；PCB 与原理图在同一工程时同样保留。',
  '  merge-block  原生合并：把已渲染的框图工程页（默认 SYSTEM）并入原理图/PCB 工程并排为第 1 页；',
  '          可重复执行（同名页替换，不会重复）。',
  '  postprocess  构建后处理：占位短接换内置 SHORT、遮挡网络标签移位/合并、',
  '          显示器件参数值、用 POLY 画接口映射分组框。由 JSON spec 驱动。',
  '          （旧接口映射示例仍可用；新设计请用 wire + clean + audit，',
  '            不要再把同名标签叠到同一坐标。）',
  '',
  '选项: --eprj3 <dir> 指定 easyeda-eprj3 skill 目录；也可用环境变量 JLC_EPRJ3_SKILL。'
];

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exitCode = code;
}

function requireDesign(args) {
  if (!args.design) throw new Error('缺少 --design <design.json>');
  return path.resolve(args.design);
}

function frameOptions(args) {
  const num = (v) => (v === undefined ? undefined : Number(v));
  return {
    margin: num(args.margin),
    bottom: num(args.bottom),
    top: num(args.top),
    keepFrames: args['keep-frames'] === true,
    eprj3: args.eprj3
  };
}

function printPolished(result) {
  const c = result.changes;
  const lines = [];
  lines.push(`labels: ${c.labels} change(s)`);
  for (const ch of c.labelChanges) {
    lines.push(`  sheet ${ch.sheet} net ${ch.net}: ${ch.action} (${ch.reason})`);
  }
  if (c.framesChanged) {
    const frames = Object.entries(c.frames).map(([k, v]) => `block ${k} = [${v.join(', ')}]`);
    lines.push(`frames: ${frames.length} block(s) enclosed`);
    for (const frame of frames) lines.push(`  ${frame}`);
  } else {
    lines.push('frames: kept existing');
  }
  return lines.join('\n');
}

function printCheck(result) {
  const lines = [];
  lines.push(`parts=${result.stats.parts} blocks=${result.stats.blocks} frames=${result.stats.frames} `
    + `wireLength=${result.stats.wireLength}`);
  for (const marker of result.stats.markers) {
    lines.push(`  marker ${marker.sheet}/${marker.net}: visible=${marker.visible} `
      + `(flags=${marker.flags}, ports=${marker.ports}, labeledWires=${marker.labeledWires})`);
  }
  for (const wire of result.stats.wiresByNet) {
    lines.push(`  wire ${wire.sheet}/${wire.net}: length=${wire.wireLength} `
      + `tree=${wire.manhattanTree} detour=${wire.detour} terminals=${wire.terminals} `
      + `chains=${wire.wireChains} bends=${wire.bends}`);
  }
  for (const error of result.errors) lines.push(`ERROR ${error.code}: ${error.message}`);
  for (const warning of result.warnings) lines.push(`WARN  ${warning.code}: ${warning.message}`);
  lines.push(result.ok ? 'check: OK' : `check: FAILED (${result.errors.length} error(s))`);
  return lines.join('\n');
}

function cmdDoctor(args) {
  const out = {
    node: process.version,
    cwd: process.cwd(),
    eprj3Skill: null,
    easyedaCli: commandExists('lceda-pro') || commandExists('easyeda-pro') || null,
    localSkill: __dirname
  };
  try {
    out.eprj3Skill = eprj3.findEprj3Skill({ eprj3: args.eprj3 });
  } catch (err) {
    out.eprj3Error = err.message;
  }
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

function cmdPolish(args) {
  const designFile = requireDesign(args);
  const design = readJson(designFile);
  const geo = eprj3.geometry(designFile, { eprj3: args.eprj3, schematicOnly: true });
  const result = sch.polishDesign(design, geo, frameOptions(args));
  if (!args['dry-run']) {
    const outFile = args.out ? path.resolve(args.out) : designFile;
    writeJson(outFile, result.design);
    process.stdout.write(`wrote ${outFile}\n`);
  }
  process.stdout.write(`${printPolished(result)}\n`);
}

function cmdCheck(args) {
  const designFile = requireDesign(args);
  const design = readJson(designFile);
  const geo = eprj3.geometry(designFile, { eprj3: args.eprj3, schematicOnly: true });
  const result = sch.checkDesign(design, geo, {
    maxDetour: args['max-detour'] === undefined ? undefined : Number(args['max-detour']),
    maxExcess: args['max-excess'] === undefined ? undefined : Number(args['max-excess']),
    maxPortGap: args['max-port-gap'] === undefined ? undefined : Number(args['max-port-gap'])
  });
  if (args.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`${printCheck(result)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}

function cmdBuild(args) {
  const designFile = requireDesign(args);
  if (!args.dir) throw new Error('缺少 --dir <project>');
  const design = readJson(designFile);
  // Snapshot extra pages (e.g. a merged SYSTEM block diagram) before a
  // --force rebuild deletes & recreates the project.
  const extraSnapshot = args['no-preserve-pages'] ? null : blockMerge.snapshotExtraPages(args.dir, blockMerge.designSheetTitles(design));
  if (!args['no-polish']) {
    const geo = eprj3.geometry(designFile, { eprj3: args.eprj3, schematicOnly: true });
    const result = sch.polishDesign(design, geo, frameOptions(args));
    const check = sch.checkDesign(result.design, geo, {
      maxDetour: args['max-detour'] === undefined ? undefined : Number(args['max-detour']),
      maxExcess: args['max-excess'] === undefined ? undefined : Number(args['max-excess']),
      maxPortGap: args['max-port-gap'] === undefined ? undefined : Number(args['max-port-gap'])
    });
    writeJson(designFile, result.design);
    process.stdout.write(`${printPolished(result)}\n${printCheck(check)}\n`);
    if (!check.ok) {
      process.exitCode = 1;
      return;
    }
  }
  const res = eprj3.runBuild(designFile, args.dir, {
    eprj3: args.eprj3,
    force: args.force === true,
    schematicOnly: args['schematic-only'] === true || design.pcb === false,
    report: args.report
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (extraSnapshot && fs.existsSync(args.dir)) {
    try {
      const restored = blockMerge.restoreExtraPages(args.dir, extraSnapshot);
      if (restored.restored.length) {
        process.stdout.write(`pke build: preserved extra page(s): ${restored.restored.map((p) => `${p.title}@${p.zIndex}`).join(', ')}\n`);
      }
    } catch (e) {
      process.stderr.write(`pke build: could not restore extra page(s): ${e.message}\n`);
    }
  }
  let mergeFailed = false;
  if (args['merge-block']) {
    try {
      const merged = blockMerge.mergeBlockDiagram({
        projectDir: args.dir,
        blockDir: args['merge-block'],
        sheet: args['block-sheet'] || 'SYSTEM',
        zindex: args['block-zindex'] === undefined ? 0.5 : Number(args['block-zindex']),
      });
      process.stdout.write(`pke build: merged block page ${merged.pages[0].title} first (${merged.pages.map((p) => `${p.title}@${p.zIndex}`).join(', ')})\n`);
    } catch (e) {
      process.stderr.write(`pke build: block-diagram merge failed: ${e.message}\n`);
      mergeFailed = true;
    }
  }
  process.exitCode = (res.ok && !mergeFailed) ? 0 : (mergeFailed ? 1 : (res.status || 1));
}

function cmdMergeBlock(args) {
  if (!args.project) throw new Error('缺少 --project <dir>');
  if (!args.block) throw new Error('缺少 --block <block-project>');
  const result = blockMerge.mergeBlockDiagram({
    projectDir: args.project,
    blockDir: args.block,
    sheet: args.sheet || 'SYSTEM',
    zindex: args.zindex === undefined ? 0.5 : Number(args.zindex),
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function cmdPostprocess(args) {
  if (!args.project) throw new Error('缺少 --project <dir>');
  if (!args.spec) throw new Error('缺少 --spec <postprocess.json>');
  const result = projectPostprocess.postprocessProject({
    projectDir: args.project,
    specFile: path.resolve(args.spec),
    eprj3: args.eprj3
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = 0;
}

function cmdWire(args) {
  const designFile = requireDesign(args);
  if (!args.spec) throw new Error('缺少 --spec <wiring.json>');
  const design = readJson(designFile);
  const specFile = path.resolve(args.spec);
  const spec = readJson(specFile);
  const geo = eprj3.geometry(designFile, { eprj3: args.eprj3, schematicOnly: true });
  const plan = cleanWiring.wireDesign({ design, geometry: geo, spec });
  const outFile = args.out ? path.resolve(args.out) : designFile;
  writeJson(outFile, design);
  const anchorsFile = args.anchors ? path.resolve(args.anchors) : path.join(path.dirname(outFile), 'label-anchors.json');
  writeJson(anchorsFile, {
    generatedAt: new Date().toISOString(),
    anchors: plan.labelAnchors,
    componentLabels: spec.componentLabels || {}
  });
  const lines = [];
  for (const sheet of plan.report.sheets) {
    lines.push(`sheet ${sheet.sheetName}: ${sheet.nets.length} wire chain(s), ${sheet.labelAnchors} label anchor(s)`
      + (sheet.bus.length ? `, bus nets: ${sheet.bus.join(', ')}` : ''));
    for (const n of sheet.nets) {
      lines.push(`  net ${n.net}: ${n.kind}, points=${n.points}`);
    }
  }
  lines.push(`wrote ${outFile}`);
  lines.push(`wrote ${anchorsFile}`);
  process.stdout.write(`${lines.join('\n')}\n`);
  if (!args['no-check']) {
    const polished = sch.polishDesign(design, geo, frameOptions(args));
    const check = sch.checkDesign(polished.design, geo, {
      maxDetour: args['max-detour'] === undefined ? undefined : Number(args['max-detour']),
      maxExcess: args['max-excess'] === undefined ? undefined : Number(args['max-excess']),
      maxPortGap: args['max-port-gap'] === undefined ? undefined : Number(args['max-port-gap'])
    });
    writeJson(outFile, polished.design);
    process.stdout.write(`${printPolished(polished)}\n${printCheck(check)}\n`);
    if (!check.ok) process.exitCode = 1;
  }
}

function cmdClean(args) {
  if (!args.project) throw new Error('缺少 --project <dir>');
  const spec = args.spec || args.anchors;
  if (!spec) throw new Error('缺少 --spec <label-anchors.json>');
  const result = cleanPostprocess.cleanProject({
    projectDir: args.project,
    specFile: path.resolve(spec),
    eprj3: args.eprj3,
    portOrientation: !args['no-port-fix']
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = 0;
}

function cmdAudit(args) {
  if (!args.project) throw new Error('缺少 --project <dir>');
  const result = cleanPostprocess.auditProject({
    projectDir: args.project,
    eprj3: args.eprj3,
    maxPortGap: args['max-port-gap'] === undefined ? undefined : Number(args['max-port-gap'])
  });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const lines = [];
    for (const s of result.sheets) {
      lines.push(`sheet ${s.sheet}: nets=${s.stats.nets} chains=${s.stats.wireChains} `
        + `printedLabels=${s.stats.effectiveLabels} ports=${s.stats.ports} flags=${s.stats.flags}`);
    }
    for (const e of result.errors) lines.push(`ERROR ${e.code} [${e.sheet}]: ${e.message}`);
    for (const w of result.warnings) lines.push(`WARN  ${w.code} [${w.sheet}]: ${w.message}`);
    lines.push(result.ok
      ? `audit: OK (${result.stats.effectiveLabels} printed label(s), ${result.stats.ports} port(s), 0 error(s), ${result.stats.warnings} warning(s))`
      : `audit: FAILED (${result.stats.errors} error(s), ${result.stats.warnings} warning(s))`);
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  process.exitCode = result.ok ? 0 : 1;
}

function cmdFixNc(args) {
  if (!args.project) throw new Error('缺少 --project <dir>');
  const refs = String(args.refs || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!refs.length) throw new Error('缺少 --refs <Ref.Pin[,Ref.Pin]>');
  const skillDir = eprj3.findEprj3Skill({ eprj3: args.eprj3 });
  const eda = path.join(skillDir, 'scripts', 'eda.js');
  const script = path.join(__dirname, 'client-fix-nc.js');
  const res = cp.spawnSync(process.execPath, [
    eda, 'run', '--dir', path.resolve(args.project), '--file', script,
    '--args', JSON.stringify({ refs })
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exitCode = res.status || 0;
}

function cmdFinal(args) {
  const designFile = requireDesign(args);
  const design = readJson(designFile);
  const geo = eprj3.geometry(designFile, { eprj3: args.eprj3, schematicOnly: true });
  const byRef = new Map((geo.parts || []).map((p) => [String(p.ref), p]));
  let added = 0;
  for (const part of design.parts || []) {
    const gp = byRef.get(String(part.id));
    if (!gp) continue;
    part.pins = part.pins || {};
    for (const pin of gp.pins || []) {
      const k = String(pin.num);
      if (part.pins[k] === undefined && pin.net) {
        part.pins[k] = pin.net;
        added += 1;
      }
    }
  }
  const out = args.out ? path.resolve(args.out) : path.join(path.dirname(designFile), 'design-final.json');
  writeJson(out, design);
  const nc = (design.parts || []).reduce((n, p) => n + Object.values(p.pins || {}).filter((v) => /^(NC|DNC\d*)$/i.test(v)).length, 0);
  process.stdout.write(`wrote ${out}: ${design.parts.length} parts, ${added} pin entries filled from geometry, ${nc} NC pins explicit\n`);
}

function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp(HELP[0], HELP.slice(1));
    return;
  }
  if (command.startsWith('-')) {
    fail(`unknown command or option: ${command}\n用 --help 查看用法`);
    return;
  }
  const args = parseArgs(rest, OPTIONS);
  if (args.help) {
    printHelp(HELP[0], HELP.slice(1));
    return;
  }
  try {
    if (command === 'doctor') cmdDoctor(args);
    else if (command === 'polish') cmdPolish(args);
    else if (command === 'check') cmdCheck(args);
    else if (command === 'build') cmdBuild(args);
    else if (command === 'postprocess') cmdPostprocess(args);
    else if (command === 'wire') cmdWire(args);
    else if (command === 'clean') cmdClean(args);
    else if (command === 'audit') cmdAudit(args);
    else if (command === 'fix-nc') cmdFixNc(args);
    else if (command === 'final') cmdFinal(args);
    else if (command === 'merge-block') cmdMergeBlock(args);
    else fail(`unknown command: ${command}\n用 --help 查看用法`);
  } catch (err) {
    fail(err && err.message ? err.message : String(err));
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = {
  main,
  OPTIONS
};
