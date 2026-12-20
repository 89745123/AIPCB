#!/usr/bin/env node
'use strict';

/**
 * jlc-schematic 的唯一入口：把 design.json 画成带功能框的标准原理图。
 *
 * 流程（全部属于“标准原理图绘制”这一件事）：
 *   1. 读取设计并解析符号几何；
 *   2. 给每个功能块自动生成外框（框住器件与本块专属连线），合并重复网络名；
 *   3. 检查器件是否全部在框内、同名网络是否重复、导线是否明显绕远；
 *   4. 调用 easyeda-eprj3 构建仅原理图的 .eprj3 工程；
 *   5. 收尾：删除电源符号/端口网络上冗余的导线标签，显示器件参数值；
 *   6. 复核 validate / ERC / lint；若删除标签破坏了仅靠标签连接的导线，
 *      自动回退为保留标签并重试。
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  readJson, writeJson, parseArgs, printHelp, listFilesRecursive, run, parseJsonLoose
} = require('./lib/util');
const eprj3 = require('./lib/eprj3');
const sch = require('./lib/sch');
const { finishProject } = require('./lib/sch-finish');

const OPTIONS = [
  { name: 'design', hasValue: true },
  { name: 'dir', hasValue: true },
  { name: 'report', hasValue: true },
  { name: 'eprj3', hasValue: true },
  { name: 'max-detour', hasValue: true },
  { name: 'margin', hasValue: true },
  { name: 'bottom', hasValue: true },
  { name: 'top', hasValue: true },
  { name: 'force' },
  { name: 'help', alias: ['h'] }
];

const HELP = [
  'jlc-schematic — 通用标准原理图绘制（带功能框、标准连线与校验）',
  '',
  '用法：',
  '  node scripts/schematic.js --design <design.json> --dir <工程目录> [选项]',
  '',
  '选项：',
  '  --design <文件>   原理图设计文件（固定输入）',
  '  --dir <目录>      输出 .eprj3 工程目录',
  '  --force           覆盖已有工程（重新生成）',
  '  --report <文件>   构建报告路径，默认 <工程目录>/build.json',
  '  --eprj3 <目录>    指定 easyeda-eprj3 技能目录；默认自动探测',
  '  --max-detour <n>  允许的导线绕行上限，默认 40',
  '  --margin <n>      功能框左右留白，默认 25',
  '  --bottom <n>      功能框下留白，默认 35',
  '  --top <n>         功能框上留白（含标题空间），默认 60',
  '  --help, -h        显示帮助',
  '',
  '本命令只做一件事：把任意电路画成“器件都在功能框内”的标准原理图，并完成构建与校验。',
  '不生成 PCB、BOM、制造文件，也不包含需求/选型报表或团队流程。'
];

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exitCode = code;
}

function compactFrameText(result) {
  const frames = result.changes.frames || {};
  const keys = Object.keys(frames);
  if (!keys.length) return 'frames: 未生成';
  return `frames: ${keys.map((k) => `块${k}=[${frames[k].join(', ')}]`).join('；')}`;
}

function printCheckDetails(check) {
  for (const error of check.errors) {
    process.stderr.write(`检查错误 ${error.code}: ${error.message}\n`);
  }
  for (const warning of check.warnings) {
    process.stderr.write(`检查警告 ${warning.code}: ${warning.message}\n`);
  }
  for (const wire of check.stats.wiresByNet) {
    if (wire.detour > 0) {
      process.stderr.write(
        `  绕线 ${wire.sheet}/${wire.net}: 线长=${wire.wireLength}，最小树下界=${wire.manhattanTree}，绕行=${wire.detour}\n`
      );
    }
  }
}

function snapshotPages(projectDir) {
  return listFilesRecursive(path.join(projectDir, 'sch'))
    .filter((file) => file.endsWith('.esch2'))
    .map((file) => ({ file, content: fs.readFileSync(file) }));
}

function restorePages(snapshot) {
  for (const item of snapshot) fs.writeFileSync(item.file, item.content);
}

function runJsonScript(eprj3Dir, scriptName, args) {
  const script = path.join(eprj3Dir, 'scripts', scriptName);
  const result = run(process.execPath, [script, ...args], {
    cwd: path.dirname(script),
    timeoutMs: 180000
  });
  const data = parseJsonLoose(result.stdout);
  return { result, data };
}

function verifyProject(eprj3Dir, projectDir, designFile) {
  const validateRun = runJsonScript(eprj3Dir, 'validate.js', ['--dir', projectDir, '--json']);
  const ercRun = runJsonScript(eprj3Dir, 'erc.js', [
    '--dir', projectDir, '--design', designFile, '--no-pcb', '--json'
  ]);
  const lintRun = runJsonScript(eprj3Dir, 'lint-layout.js', ['--dir', projectDir, '--json']);

  const validate = validateRun.data || {};
  const erc = ercRun.data || {};
  const lint = lintRun.data || {};
  const problems = [];

  if (!validateRun.data) {
    problems.push(`validate 无有效 JSON 输出（退出码 ${validateRun.result.status}）`);
  } else {
    for (const e of validate.errors || []) problems.push(`validate: ${e.message || JSON.stringify(e)}`);
  }
  if (!ercRun.data) {
    problems.push(`ERC 无有效 JSON 输出（退出码 ${ercRun.result.status}）`);
  } else {
    for (const e of erc.errors || []) problems.push(`ERC: ${e.message || JSON.stringify(e)}`);
  }
  if (!lintRun.data) {
    problems.push(`lint 无有效 JSON 输出（退出码 ${lintRun.result.status}）`);
  } else {
    for (const e of lint.findings || []) {
      if (e && e.level === 'error') problems.push(`lint: ${e.rule || ''} ${e.message || JSON.stringify(e)}`);
    }
    if (Number(lint.errors || 0) > 0 && !(lint.findings || []).some((f) => f && f.level === 'error')) {
      problems.push(`lint: ${lint.errors} 个错误`);
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    validate: {
      errors: (validate.errors || []).length,
      warnings: (validate.warnings || []).length
    },
    erc: {
      errors: (erc.errors || []).length,
      warnings: (erc.warnings || []).length,
      nets: erc.stats && Array.isArray(erc.stats.sheets)
        ? erc.stats.sheets.reduce((sum, s) => sum + Number(s.nets || 0), 0)
        : null
    },
    lint: {
      errors: Number(lint.errors || 0),
      warnings: Number(lint.warnings || 0),
      score: lint.score == null ? null : lint.score
    }
  };
}

function findProjectFile(projectDir, designName) {
  if (!fs.existsSync(projectDir)) return null;
  const files = fs.readdirSync(projectDir).filter((name) => name.endsWith('.eprj3'));
  const preferred = designName ? files.find((name) => name === `${designName}.eprj3`) : null;
  return path.join(projectDir, preferred || files[0] || `${designName || 'schematic'}.eprj3`);
}

function buildSummary(report) {
  const parts = [];
  if (report && report.schDrc) {
    const c = report.schDrc.counts || {};
    parts.push(`客户端原理图 DRC：${c.fatalError || 0} 致命 / ${c.error || 0} 错误 / ${c.warn || 0} 警告`);
  }
  if (report && report.schematic) {
    parts.push(`器件 ${report.schematic.parts} 个；模块 ${(report.schematic.blocks || []).length} 个；导线 ${report.schematic.segments} 段`);
  }
  return parts.join('；');
}

function main(argv) {
  const args = parseArgs(argv, OPTIONS);
  if (args.help) {
    printHelp(HELP[0], HELP.slice(1));
    return;
  }
  if (!args.design) throw new Error('缺少 --design <design.json>');
  if (!args.dir) throw new Error('缺少 --dir <工程目录>');
  const designFile = path.resolve(args.design);
  const projectDir = path.resolve(args.dir);
  const reportFile = args.report ? path.resolve(args.report) : path.join(projectDir, 'build.json');
  const design = readJson(designFile);
  const eprj3Dir = eprj3.findEprj3Skill({ eprj3: args.eprj3 });

  // 1. 几何、功能框与标签收口。
  const geometry = eprj3.geometry(designFile, { eprj3: args.eprj3, schematicOnly: true });
  const num = (v) => (v === undefined ? undefined : Number(v));
  const frameOptions = {
    margin: num(args.margin),
    bottom: num(args.bottom),
    top: num(args.top)
  };
  const polished = sch.polishDesign(design, geometry, frameOptions);
  writeJson(designFile, polished.design);
  process.stdout.write(`功能框与标签：${polished.changes.labels} 处标签调整，${compactFrameText(polished)}\n`);

  // 2. 规则检查（不通过不构建）。
  const maxDetour = args['max-detour'] === undefined ? undefined : Number(args['max-detour']);
  const check = sch.checkDesign(polished.design, geometry, { maxDetour });
  if (!check.ok) {
    printCheckDetails(check);
    throw new Error(`原理图检查未通过（${check.errors.length} 个错误），未开始构建`);
  }
  for (const warning of check.warnings) {
    process.stderr.write(`检查警告 ${warning.code}: ${warning.message}\n`);
  }
  process.stdout.write(
    `设计检查通过：器件 ${check.stats.parts} 个全部在功能框内；`
    + `网络 ${check.stats.markers.length} 个；导线总长 ${check.stats.wireLength}\n`
  );

  // 3. 构建仅原理图工程。
  const build = eprj3.runBuild(designFile, projectDir, {
    eprj3: args.eprj3,
    force: args.force === true,
    schematicOnly: true,
    report: reportFile
  });
  if (!build.ok) {
    if (build.stdout) process.stdout.write(build.stdout);
    if (build.stderr) process.stderr.write(build.stderr);
    throw new Error(`easyeda-eprj3 构建失败（退出码 ${build.status == null ? '未知' : build.status}）`);
  }
  process.stdout.write('easyeda-eprj3 构建成功。\n');

  // 4. 收尾 + 终检：先清理冗余标签；若影响仅靠标签连接的导线，则回退保留标签。
  const snapshot = snapshotPages(projectDir);
  let finish = finishProject({
    projectDir,
    design: polished.design,
    eprj3: args.eprj3,
    mode: 'clean'
  });
  let verify = verifyProject(eprj3Dir, projectDir, designFile);
  let fallback = false;
  if (!verify.ok) {
    restorePages(snapshot);
    finish = finishProject({
      projectDir,
      design: polished.design,
      eprj3: args.eprj3,
      mode: 'safe'
    });
    verify = verifyProject(eprj3Dir, projectDir, designFile);
    fallback = true;
    if (!verify.ok) {
      process.stderr.write('收尾后复核仍失败：\n');
      for (const problem of verify.problems) process.stderr.write(`  - ${problem}\n`);
      throw new Error('标准原理图终检未通过');
    }
    process.stdout.write('提示：收尾清理会影响复核结果，已自动回退为保留标签（safe 收尾）并重新复核通过。\n');
  }

  let report = null;
  try {
    report = readJson(reportFile);
  } catch {
    report = null;
  }
  const projectFile = findProjectFile(projectDir, polished.design.name);
  process.stdout.write([
    `收尾（${fallback ? 'safe' : 'clean'}）：删除冗余导线标签 ${finish.deletedLabels} 个；`
      + `保留/隐藏标签 ${finish.keptLabels}/${finish.hiddenLabels}；显示器件值 ${finish.namesUpdated} 个。`,
    `终检：validate ${verify.validate.errors} 错 / ${verify.validate.warnings} 警；`
      + `ERC ${verify.erc.errors} 错 / ${verify.erc.warnings} 警`
      + (verify.erc.nets == null ? '' : `（${verify.erc.nets} 个网络）`) + '；'
      + `lint ${verify.lint.score == null ? '?' : verify.lint.score}/100`
      + `（${verify.lint.errors} 错 / ${verify.lint.warnings} 警）。`,
    buildSummary(report) ? `${buildSummary(report)}。` : '',
    `完成：${projectFile}`,
    `报告：${reportFile}`
  ].filter(Boolean).join('\n') + '\n');
}

try {
  main(process.argv.slice(2));
} catch (err) {
  fail(err && err.message ? err.message : String(err));
}
