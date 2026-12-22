#!/usr/bin/env node
'use strict';
/**
 * route.js — CLI for the jlc-pcb-route skill.
 *
 *   relation : analyse the relation between two pads/points
 *   run      : route a routing plan, verify, write routed.json/report.json (+svg/png)
 *   pair     : route a single two-point connection and print/write the result
 *   verify   : independently verify a routed.json
 *
 * See references/routing-method.md for the method and plan/input schemas.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Model } = require('./lib/model');
const { Router } = require('./lib/router');
const { analyzeRelation } = require('./lib/templates');
const { verify, buildReport } = require('./lib/verify');

const ROOT = path.resolve(__dirname, '..');
const r2 = v => Math.round(v * 100) / 100;

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    let key = a.slice(2), val;
    const eq = key.indexOf('=');
    if (eq >= 0) { val = key.slice(eq + 1); key = key.slice(0, eq); }
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) val = argv[++i];
    else val = true;
    out[key] = val;
  }
  return out;
}
function readJson(p) {
  if (!p) throw new Error('missing file path');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
function writeJson(p, obj) {
  if (!p) return;
  fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}
function parseEscape(s) {
  if (!s) return undefined;
  const [dir, extra] = String(s).split(':');
  const out = {};
  if (dir) out.dir = dir;
  if (extra != null && extra !== '') out.extra = Number(extra);
  return out;
}
function findPython() {
  const cands = [
    process.env.DSH_PYTHON,
    'python', 'python3', 'py',
  ].filter(Boolean);
  for (const c of cands) {
    try {
      const r = spawnSync(c, ['-c', 'import PIL; print(PIL.__version__)'], { encoding: 'utf8', timeout: 15000 });
      if (r.status === 0) return c;
    } catch (e) { /* next */ }
  }
  return null;
}
function render({ inputPath, routedPath, png, svg, title }) {
  if (!png && !svg) return { rendered: false };
  const script = path.join(ROOT, 'scripts', 'render_board.py');
  if (!fs.existsSync(script)) {
    console.error('render skipped: scripts/render_board.py not found');
    return { rendered: false };
  }
  const py = findPython();
  if (!py) {
    console.error('render skipped: Python+Pillow not found (set DSH_PYTHON)');
    return { rendered: false };
  }
  const args = [script, '--input', inputPath, '--routed', routedPath];
  if (png) args.push('--out', png);
  if (svg) args.push('--svg', svg);
  if (title) args.push('--title', title);
  const r = spawnSync(py, args, { encoding: 'utf8', timeout: 180000 });
  if (r.status !== 0) {
    console.error('render failed:', (r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' | '));
    return { rendered: false };
  }
  return { rendered: true, png: png || null, svg: svg || null };
}
function fail(msg, code = 1) {
  console.error('error: ' + msg);
  process.exit(code);
}
function printVerification(v, quiet) {
  if (quiet) return;
  const errs = v.errors || [], warns = v.warnings || [];
  console.log(`verify: ${v.ok ? 'OK' : 'FAILED'} — ${errs.length} error(s), ${warns.length} warning(s)`);
  for (const e of errs.slice(0, 20)) console.log(`  ERROR ${e.code}: ${e.msg}`);
  if (errs.length > 20) console.log(`  ... ${errs.length - 20} more error(s)`);
  for (const w of warns.slice(0, 10)) console.log(`  warn  ${w.code}: ${w.msg}`);
  if (warns.length > 10) console.log(`  ... ${warns.length - 10} more warning(s)`);
}

// ------------------------------------------------------------------ relation
function cmdRelation(args) {
  if (!args.input || !args.from || !args.to) fail('relation needs --input, --from, --to');
  const model = new Model(readJson(args.input));
  const a = model.endpoint(args.from);
  const b = model.endpoint(args.to);
  const rel = analyzeRelation(a, b, a.exit, b.exit);
  const out = {
    from: { id: a.id, x: r2(a.x), y: r2(a.y), exit: a.exit, layer: a.layer },
    to: { id: b.id, x: r2(b.x), y: r2(b.y), exit: b.exit, layer: b.layer },
    relation: rel,
    templates: rel.recommended,
  };
  console.log(JSON.stringify(out, null, 2));
}

// ------------------------------------------------------------------ verify
function cmdVerify(args) {
  if (!args.input || !args.routed) fail('verify needs --input and --routed');
  const model = new Model(readJson(args.input));
  const routed = readJson(args.routed);
  const plan = args.plan ? readJson(args.plan) : (routed.plan || null);
  const verification = verify(model, routed, { plan, strict: !!args.strict });
  const report = buildReport({
    model, plan: plan || routed.plan || null, routed, verification,
    title: routed.meta && routed.meta.title, style: routed.style || (plan && plan.style),
    inputPath: args.input, planPath: args.plan || null,
  });
  if (args.report) writeJson(args.report, report);
  if (args.json) console.log(JSON.stringify({ ok: verification.ok, summary: report.summary, verification }, null, 2));
  else {
    printVerification(verification, false);
    console.log(`verify: ${verification.ok ? 'OK' : 'FAILED'} | layers ${JSON.stringify(report.summary.byLayer)} | bends ${JSON.stringify(report.summary.bends)}`);
  }
  process.exit(verification.ok ? 0 : 1);
}

// ------------------------------------------------------------------ run
function cmdRun(args) {
  if (!args.input || !args.plan) fail('run needs --input and --plan');
  const inputPath = args.input, planPath = args.plan;
  const model = new Model(readJson(inputPath));
  const plan = readJson(planPath);
  const style = args.style || plan.style || 'chamfered';
  const chamfer = args.chamfer != null ? Number(args.chamfer) : (plan.chamfer != null ? Number(plan.chamfer) : undefined);
  const router = new Router(model, { style, chamfer });
  router.routePlan(plan);
  const routed = {
    tool: 'jlc-pcb-route',
    format: 'jlc-pcb-route/routed/1',
    generatedAt: new Date().toISOString(),
    style: router.style,
    meta: { name: model.name, title: args.title || plan.name || model.name, units: 'mil', board: model.board },
    plan: { name: plan.name || null, style: router.style, incompleteNets: plan.incompleteNets || [], routes: plan.routes || [] },
    tracks: router.tracks,
    vias: router.vias,
    routes: router.routes,
    failures: router.failures,
  };
  const verification = verify(model, routed, { plan, strict: !!args.strict });
  const report = buildReport({
    model, plan, routed, verification, title: args.title || plan.name || model.name,
    style: router.style, inputPath, planPath,
  });
  const outPath = args.out || null;
  if (outPath) {
    writeJson(outPath, routed);
    const reportPath = args.report || (outPath.endsWith('.json') ? outPath.replace(/\.json$/, '.report.json') : null);
    if (reportPath) writeJson(reportPath, report);
    if (!args['no-render']) {
      render({
        inputPath, routedPath: outPath,
        png: args.png === true || args.png === 'true' ? (args.pngPath || path.join(path.dirname(outPath), 'board.png')) : (typeof args.png === 'string' ? args.png : null),
        svg: args.svg === true || args.svg === 'true' ? (args.svgPath || path.join(path.dirname(outPath), 'board.svg')) : (typeof args.svg === 'string' ? args.svg : null),
        title: report.title,
      });
    }
  } else if (args.json) {
    console.log(JSON.stringify({ routed, report }, null, 2));
  }
  if (!args.quiet) {
    printVerification(verification, false);
    const s = report.summary;
    console.log(`routes ${s.routes} (failed ${s.failed}) | tracks ${s.tracks} | vias ${s.vias} | length ${s.length} mil | bends 90°=${s.bends[90]} 45°=${s.bends[45]} | classes ${JSON.stringify(s.byClass)}`);
    if (outPath) console.log(`wrote ${outPath}${report ? ' + report' : ''}`);
  }
  process.exit(verification.ok && router.failures.length === 0 ? 0 : 1);
}

// ------------------------------------------------------------------ pair
function cmdPair(args) {
  if (!args.input || !args.net || !args.from || !args.to) fail('pair needs --input, --net, --from, --to');
  const inputPath = args.input;
  const model = new Model(readJson(inputPath));
  const spec = {
    id: args.id || 'pair1', net: args.net, from: args.from, to: args.to,
  };
  if (args.layer != null) spec.layer = Number(args.layer);
  if (args.width != null) spec.width = Number(args.width);
  if (args['max-vias'] != null) spec.maxVias = Number(args['max-vias']);
  if (args.pattern) spec.pattern = args.pattern;
  if (args.exception) spec.exception = args.exception;
  const ef = parseEscape(args['escape-from']), et = parseEscape(args['escape-to']);
  if (ef || et) spec.escape = Object.assign({}, ef ? { from: ef } : {}, et ? { to: et } : {});
  if (args.chamfer != null) spec.chamfer = Number(args.chamfer);
  const plan = { name: `${args.net} pair`, style: args.style || 'chamfered', routes: [spec] };
  const router = new Router(model, { style: plan.style, chamfer: args.chamfer != null ? Number(args.chamfer) : undefined });
  router.routePlan(plan);
  const routed = {
    tool: 'jlc-pcb-route', format: 'jlc-pcb-route/routed/1', generatedAt: new Date().toISOString(),
    style: router.style, meta: { name: model.name, title: plan.name, units: 'mil', board: model.board },
    plan: { name: plan.name || null, style: router.style, incompleteNets: plan.incompleteNets || [], routes: plan.routes || [] },
    tracks: router.tracks, vias: router.vias, routes: router.routes, failures: router.failures,
  };
  // in pair mode only the routed net is in scope; other nets are not relevant
  const verification = verify(model, routed, {
    onlyNets: [args.net], plan: { incompleteNets: [args.net] }, strict: false,
  });
  const report = buildReport({
    model, plan, routed, verification, title: plan.name, style: router.style,
    inputPath, planPath: null,
  });
  if (args['out-dir']) {
    const dir = args['out-dir'];
    fs.mkdirSync(dir, { recursive: true });
    const inOut = path.join(dir, 'input.json');
    const routedOut = path.join(dir, 'routed.json');
    writeJson(inOut, JSON.parse(fs.readFileSync(inputPath, 'utf8')));
    writeJson(routedOut, routed);
    writeJson(path.join(dir, 'report.json'), report);
    if (args.png || args.svg) {
      render({
        inputPath: inOut, routedPath: routedOut,
        png: args.png ? path.join(dir, 'pair.png') : null,
        svg: args.svg ? path.join(dir, 'pair.svg') : null,
        title: plan.name,
      });
    }
    if (!args.quiet) {
      printVerification(verification, false);
      console.log(`wrote ${routedOut} + report.json${args.png || args.svg ? ' (+ render)' : ''}`);
    }
  } else {
    console.log(JSON.stringify({ routed, report }, null, 2));
  }
  process.exit(verification.ok && router.failures.length === 0 ? 0 : 1);
}

function usage() {
  console.log(`jlc-pcb-route — two-point PCB routing skill

Usage:
  node scripts/route.js relation --input <input.json> --from <pad|x,y> --to <pad|x,y>
  node scripts/route.js run --input <input.json> --plan <plan.json> --out <routed.json> [--report <report.json>] [--svg <board.svg>] [--png <board.png>] [--style chamfered|diagonal|vertical-first|shortest|strict-vertical-first] [--chamfer 25] [--strict]
  node scripts/route.js pair --input <input.json> --net <NET> --from <pad|x,y> --to <pad|x,y> [--layer 1|2] [--width N] [--max-vias N] [--pattern auto|straight-V|straight-H|C-VH|C-HV|C-VV|C-HH|L_HV|L_VH|V45|45H|H45|45V|V45H45V|H45V45H|V45H|H45V] [--escape-from E:20] [--escape-to W:20] [--style ...] [--chamfer 25] [--out-dir <dir>] [--png] [--svg]
  node scripts/route.js verify --input <input.json> --routed <routed.json> [--plan <plan.json>] [--report <report.json>] [--strict] [--json]
  node scripts/demo.js --out <dir>           # synthetic pair-case suite (relation/pattern/via cases)

Units: mil (EasyEDA Pro PCB data).  PCB y is up.
Docs: SKILL.md, references/routing-method.md, references/integration.md`);
}

const argv = process.argv.slice(2);
const cmd = argv[0] || 'help';
const args = parseArgs(argv.slice(1));
try {
  if (cmd === 'relation') cmdRelation(args);
  else if (cmd === 'run') cmdRun(args);
  else if (cmd === 'pair') cmdPair(args);
  else if (cmd === 'verify') cmdVerify(args);
  else if (cmd === 'help' || cmd === '--help' || cmd === '-h') usage();
  else { usage(); fail(`unknown command "${cmd}"`); }
} catch (e) {
  fail(String(e && e.stack || e));
}
