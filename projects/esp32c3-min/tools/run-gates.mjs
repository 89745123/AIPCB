#!/usr/bin/env node
/**
 * WP-03 gate runner for esp32c3-min.
 *
 * Runs the exact commands required by the task in the jlc-product-engineer
 * skill directory, captures the complete raw stdout/stderr and the real exit
 * code of each command, and writes:
 *   schematic/logs/<id>.log        combined raw output (stdout + [stderr])
 *   schematic/logs/<id>.meta.json  command, cwd, timing, exit code, byte counts
 *
 * Usage:
 *   node tools/run-gates.mjs                 # all steps, stop on first failure
 *   node tools/run-gates.mjs --from 04-clean # run from a step onward
 *   node tools/run-gates.mjs --only 01-doctor,02-wire
 *   node tools/run-gates.mjs --no-reset      # do not copy design-source -> design
 *   node tools/run-gates.mjs --keep-going
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCH = path.resolve(HERE, '..');
const LOGS = path.join(SCH, 'logs');
const SKILL = '<repo>\\skills\\jlc-product-engineer';
const EPRJ3 = '<home>/.dsh\\skills\\easyeda-eprj3';
const PROJECT = path.join(SCH, 'project');
const BLOCK = '<source-case>\\blockdiagram\\esp32c3-min-block';
const NODE = process.execPath;
const PY = '<home>/.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

fs.mkdirSync(LOGS, { recursive: true });
fs.mkdirSync(path.join(SCH, 'screenshots', 'raw'), { recursive: true });

const design = path.join(SCH, 'design.json');
const wiring = path.join(SCH, 'wiring.json');
const anchors = path.join(SCH, 'label-anchors.json');
const designFinal = path.join(SCH, 'design-final.json');
const auditJson = path.join(SCH, 'netlist-audit.json');
const clientNetlist = path.join(SCH, 'client-netlist.json');
const screenshots = path.join(SCH, 'screenshots');

const eprj3Script = (name) => path.join(EPRJ3, 'scripts', name);
const pke = (args) => [path.join(SKILL, 'scripts', 'pke.js'), ...args];

const STEPS = [
  {
    id: '00-reset',
    desc: 'reset design.json from design-source.json (pre-wire input)',
    internal: true
  },
  {
    id: '01-doctor',
    desc: 'pke doctor (toolchain + EDA client discovery)',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['doctor'])
  },
  {
    id: '02-wire',
    desc: 'pke wire: short-stub + label clean wiring plan; writes design.json + label-anchors.json',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['wire', '--design', design, '--spec', wiring, '--anchors', anchors])
  },
  {
    id: '03-build',
    desc: 'pke build: polish + check + easyeda-eprj3 schematic build (schematic only, force)',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['build', '--design', design, '--dir', PROJECT, '--schematic-only', '--force']),
    timeoutMs: 600000
  },
  {
    id: '04-clean',
    desc: 'pke clean: post-build label placement / port orientation from real geometry',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['clean', '--project', PROJECT, '--spec', anchors]),
    timeoutMs: 300000
  },
  {
    id: '05-audit',
    desc: 'pke audit: finished-sheet label audit (stack/overlap/on-part/text/port)',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['audit', '--project', PROJECT])
  },
  {
    id: '06-final',
    desc: 'pke final: design-final.json with explicit NC pins for ERC/netlist audit',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['final', '--design', design, '--out', designFinal])
  },
  {
    id: '07-validate',
    desc: 'easyeda-eprj3 validate: project structure / records',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('validate.js'), '--dir', PROJECT]
  },
  {
    id: '08-erc',
    desc: 'easyeda-eprj3 ERC against design-final.json (no PCB view)',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('erc.js'), '--dir', PROJECT, '--design', designFinal, '--no-pcb']
  },
  {
    id: '09-lint',
    desc: 'easyeda-eprj3 lint-layout: layout warnings (L010 counted; L009 must be 0)',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('lint-layout.js'), '--dir', PROJECT]
  },
  {
    id: '10-netlist',
    desc: 'easyeda-eprj3 netlist audit: built netlist vs design-final.json',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('netlist.js'), '--dir', PROJECT, '--design', designFinal, '--audit', auditJson]
  },
  {
    id: '11-sch-drc',
    desc: 'EDA client schematic DRC',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('eda.js'), 'sch-drc', '--dir', PROJECT],
    timeoutMs: 300000
  },
  {
    id: '12-client-netlist',
    desc: 'EDA client netlist export',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('eda.js'), 'netlist', '--dir', PROJECT, '--out', clientNetlist],
    timeoutMs: 300000
  },
  {
    id: '13-screenshot',
    desc: 'EDA client schematic screenshot export',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('eda.js'), 'screenshot', '--dir', PROJECT, '--out', screenshots],
    timeoutMs: 300000
  },
  // ---- supplementary evidence (structured JSON; same tools, read-only) ----
  {
    id: '14-audit-json',
    desc: 'supplementary: pke audit --json (structured label-audit statistics)',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['audit', '--project', PROJECT, '--json'])
  },
  {
    id: '15-lint-json',
    desc: 'supplementary: lint-layout --json (structured warning breakdown, L009/L010 counts)',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('lint-layout.js'), '--dir', PROJECT, '--json']
  },
  {
    id: '16-validate-json',
    desc: 'supplementary: validate --json',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('validate.js'), '--dir', PROJECT, '--json']
  },
  {
    id: '17-erc-json',
    desc: 'supplementary: ERC --json against design-final.json',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('erc.js'), '--dir', PROJECT, '--design', designFinal, '--no-pcb', '--json']
  },
  {
    id: '18-crosscheck',
    desc: 'supplementary: R-1..R-6 / M-7 / M-8 netlist cross-check against client netlist',
    cwd: SCH,
    cmd: NODE,
    args: [path.join(HERE, 'crosscheck.mjs')]
  },
  {
    id: '19-check',
    desc: 'supplementary: standalone pke check --json on the wired design.json',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['check', '--design', design, '--json'])
  },
  // ======================= merged project (round 2, 2026-12-21 19:xx) =======================
  // SKILL.md 2026-12-21 18:52 stage 2: the system block diagram MUST be merged
  // into the schematic project as its first page. The block page is merged AFTER
  // build/clean (a rebuild drops SYSTEM), then every gate is re-run on the merged
  // 2-page project. Steps 00..19 are the build phase (pre-merge, 1 page); 20..36
  // are the merge phase and the merged-project gates.
  {
    id: '20-merge-blockdiagram',
    desc: 'merge SYSTEM block-diagram page from blockdiagram/esp32c3-min-block into project as page 1 (zIndex 0.5); local helper copied from lead/merge-blockdiagram.cjs',
    cwd: SCH,
    cmd: NODE,
    args: [path.join(HERE, 'merge-blockdiagram.cjs'), '--project', PROJECT, '--block', BLOCK, '--zindex', '0.5']
  },
  {
    id: '21-validate-merged',
    desc: 'validate.js on the merged 2-page project',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('validate.js'), '--dir', PROJECT]
  },
  {
    id: '22-erc-merged',
    desc: 'erc.js --design design-final.json --no-pcb on the merged project',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('erc.js'), '--dir', PROJECT, '--design', designFinal, '--no-pcb']
  },
  {
    id: '23-lint-merged',
    desc: 'lint-layout.js on the merged project (expect 42 L010 on schematic page + 6 L005 on SYSTEM page)',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('lint-layout.js'), '--dir', PROJECT]
  },
  {
    id: '24-netlist-merged',
    desc: 'netlist.js --design design-final.json --audit netlist-audit.json on the merged project',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('netlist.js'), '--dir', PROJECT, '--design', designFinal, '--audit', auditJson]
  },
  {
    id: '25-audit-merged',
    desc: 'pke audit on the merged project (SYSTEM page nets=0; schematic page 48 labels / 3 flags)',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['audit', '--project', PROJECT])
  },
  {
    id: '26-check-merged',
    desc: 'pke check --json on design.json (design-level; design.json still describes the 1 schematic sheet; project merge is verified by audit/validate/ERC/netlist/DRC)',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['check', '--design', design, '--json'])
  },
  {
    id: '27-sch-drc-merged',
    desc: 'EDA client sch-drc on the merged project',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('eda.js'), 'sch-drc', '--dir', PROJECT],
    timeoutMs: 300000
  },
  {
    id: '28-client-netlist-merged',
    desc: 'EDA client netlist export from the merged project',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('eda.js'), 'netlist', '--dir', PROJECT, '--out', clientNetlist],
    timeoutMs: 300000
  },
  {
    id: '29-screenshot-merged',
    desc: 'EDA client screenshot of the merged 2-page project -> screenshots/raw (each .png is a ZIP with both pages)',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('eda.js'), 'screenshot', '--dir', PROJECT, '--out', path.join(screenshots, 'raw')],
    timeoutMs: 300000
  },
  {
    id: '30-unpack-screenshots',
    desc: 'unpack the 2-page screenshot ZIPs -> screenshots/SYSTEM.png (page 1) + screenshots/1_ESP32C3_MIN.png (page 2); write unpack-report.json',
    cwd: SCH,
    cmd: PY,
    args: [path.join(HERE, 'unpack-screenshots.py')]
  },
  {
    id: '31-page-order-client',
    desc: 'EDA client page order evidence (pagesOf() list from the running client; script from lead/list-pages.js)',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('eda.js'), 'run', '--dir', PROJECT, '--file', path.join(HERE, 'list-pages.js')],
    timeoutMs: 300000
  },
  {
    id: '32-audit-json-merged',
    desc: 'supplementary: pke audit --json on the merged project (per-sheet stats incl. SYSTEM nets=0)',
    cwd: SKILL,
    cmd: NODE,
    args: pke(['audit', '--project', PROJECT, '--json'])
  },
  {
    id: '33-lint-json-merged',
    desc: 'supplementary: lint-layout --json on the merged project (L010/L005 breakdown)',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('lint-layout.js'), '--dir', PROJECT, '--json']
  },
  {
    id: '34-validate-json-merged',
    desc: 'supplementary: validate --json on the merged project',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('validate.js'), '--dir', PROJECT, '--json']
  },
  {
    id: '35-erc-json-merged',
    desc: 'supplementary: ERC --json on the merged project',
    cwd: SKILL,
    cmd: NODE,
    args: [eprj3Script('erc.js'), '--dir', PROJECT, '--design', designFinal, '--no-pcb', '--json']
  },
  {
    id: '36-crosscheck',
    desc: 'supplementary: R-1..R-6 / M-7 / M-8 + merged-project page-order/screenshot cross-check',
    cwd: SCH,
    cmd: NODE,
    args: [path.join(HERE, 'crosscheck.mjs')]
  }
];

function parseArgs(argv) {
  const opts = { only: null, from: null, keepGoing: false, reset: true };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--only') opts.only = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--from') opts.from = String(argv[++i] || '');
    else if (a === '--keep-going') opts.keepGoing = true;
    else if (a === '--no-reset') opts.reset = false;
    else throw new Error(`unknown option: ${a}`);
  }
  return opts;
}

function quote(s) {
  return /[\s"]/.test(s) ? JSON.stringify(s) : s;
}

function writeMeta(id, meta) {
  fs.writeFileSync(path.join(LOGS, `${id}.meta.json`), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
}

function runStep(step, reset) {
  const started = new Date();
  if (step.internal) {
    // 00-reset: copy the pristine pre-wire source over design.json so the wire
    // step always starts from the same declared input.
    const src = path.join(SCH, 'design-source.json');
    const dst = design;
    if (reset && fs.existsSync(src)) fs.copyFileSync(src, dst);
    const text = `reset: copied ${src} -> ${dst} (${reset ? 'done' : 'skipped'})\n`;
    fs.writeFileSync(path.join(LOGS, `${step.id}.log`), text, 'utf8');
    writeMeta(step.id, {
      id: step.id,
      description: step.desc,
      internal: true,
      startedAt: started.toISOString(),
      finishedAt: new Date().toISOString(),
      exitCode: 0,
      note: reset ? 'design-source.json copied to design.json' : 'skipped (--no-reset)'
    });
    return { id: step.id, exitCode: 0, durationMs: 0, stdout: text, stderr: '' };
  }
  const cmdLine = [step.cmd, ...step.args].map(quote).join(' ');
  const res = spawnSync(step.cmd, step.args, {
    cwd: step.cwd,
    encoding: 'buffer',
    maxBuffer: 128 * 1024 * 1024,
    timeout: step.timeoutMs || 180000,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }
  });
  const finished = new Date();
  const stdout = res.stdout || Buffer.alloc(0);
  const stderr = res.stderr || Buffer.alloc(0);
  const pieces = [stdout];
  if (stderr.length) pieces.push(Buffer.from('\n--- STDERR ---\n', 'utf8'), stderr);
  if (res.error) pieces.push(Buffer.from(`\n--- RUNNER ERROR ---\n${res.error.stack || res.error}\n`, 'utf8'));
  const combined = Buffer.concat(pieces);
  fs.writeFileSync(path.join(LOGS, `${step.id}.log`), combined);
  const exitCode = res.error ? (typeof res.status === 'number' ? res.status : 1) : res.status;
  const meta = {
    id: step.id,
    description: step.desc,
    command: cmdLine,
    cwd: step.cwd,
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    durationMs: finished - started,
    exitCode,
    timedOut: res.error && res.error.code === 'ETIMEDOUT' ? true : false,
    stdoutBytes: stdout.length,
    stderrBytes: stderr.length,
    logFile: `schematic/logs/${step.id}.log`
  };
  writeMeta(step.id, meta);
  return { id: step.id, exitCode, durationMs: meta.durationMs, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') };
}

const opts = parseArgs(process.argv.slice(2));
let steps = STEPS;
if (opts.only) steps = STEPS.filter((s) => opts.only.includes(s.id));
else if (opts.from) {
  const idx = STEPS.findIndex((s) => s.id === opts.from);
  if (idx < 0) throw new Error(`unknown --from step: ${opts.from}`);
  steps = STEPS.slice(idx);
}

let failed = false;
for (const step of steps) {
  const out = runStep(step, opts.reset);
  const tail = out.stdout.trim().split(/\r?\n/).slice(-6).join('\n');
  console.log(`[${out.exitCode === 0 ? 'ok' : 'FAIL'}] ${step.id} exit=${out.exitCode} ${(out.durationMs / 1000).toFixed(1)}s log=logs/${step.id}.log`);
  if (tail) console.log(tail.split('\n').map((l) => `    ${l}`).join('\n'));
  if (out.stderr.trim()) console.log(`    [stderr] ${out.stderr.trim().split(/\r?\n/).slice(-3).join(' | ')}`);
  if (out.exitCode !== 0) {
    failed = true;
    if (!opts.keepGoing) break;
  }
}
process.exitCode = failed ? 1 : 0;
