'use strict';

/**
 * Small bridge to the installed easyeda-eprj3 toolchain.
 * It only resolves geometry and forwards builds; all schematic rules live in
 * this package (sch.js) so the code that fixes the layout rules is local.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, parseJsonLoose } = require('./util');

function candidates(extra) {
  const out = [];
  if (extra) out.push(extra);
  for (const key of ['JLC_EPRJ3_SKILL', 'EASYEDA_EPRJ3_SKILL']) {
    if (process.env[key]) out.push(process.env[key]);
  }
  out.push(path.join(os.homedir(), '.dsh', 'skills', 'easyeda-eprj3'));
  out.push(path.join(os.homedir(), '.claude', 'skills', 'easyeda-eprj3'));
  return out;
}

function findEprj3Skill(opts = {}) {
  for (const candidate of candidates(opts.eprj3)) {
    const dir = path.resolve(candidate);
    if (fs.existsSync(path.join(dir, 'scripts', 'build.js'))) return dir;
  }
  const err = new Error(
    'easyeda-eprj3 skill not found. Install it, or pass --eprj3 <dir>, or set JLC_EPRJ3_SKILL.'
  );
  err.code = 'EPRJ3_NOT_FOUND';
  throw err;
}

function buildScript(opts = {}) {
  return path.join(findEprj3Skill(opts), 'scripts', 'build.js');
}

/**
 * Resolve symbol geometry without writing a project.
 * Schematic-only is the default: PCB commands are intentionally out of scope
 * for this polish pass.
 */
function geometry(designFile, opts = {}) {
  const build = buildScript(opts);
  const file = path.resolve(designFile);
  const args = [build, '--design', file, '--dir', opts.projectDir ? path.resolve(opts.projectDir) : path.dirname(file)];
  if (opts.schematicOnly !== false) args.push('--schematic-only');
  args.push('--geometry');
  const res = run(process.execPath, args, {
    cwd: path.dirname(build),
    timeoutMs: opts.timeoutMs || 180000
  });
  if (!res.ok) {
    const detail = (res.stderr || res.stdout || '').trim();
    const err = new Error(`eprj3 geometry failed (exit ${res.status}): ${detail}`);
    err.code = 'EPRJ3_GEOMETRY_FAILED';
    throw err;
  }
  const geo = parseJsonLoose(res.stdout);
  if (!geo) {
    const err = new Error(`eprj3 geometry returned no JSON: ${String(res.stdout).slice(0, 300)}`);
    err.code = 'EPRJ3_GEOMETRY_BAD_JSON';
    throw err;
  }
  return geo;
}

function runBuild(designFile, projectDir, opts = {}) {
  const build = buildScript(opts);
  const args = [build, '--design', path.resolve(designFile), '--dir', path.resolve(projectDir)];
  if (opts.force) args.push('--force');
  if (opts.schematicOnly) args.push('--schematic-only');
  if (opts.report) args.push('--report', path.resolve(opts.report));
  for (const flag of opts.extraArgs || []) args.push(flag);
  return run(process.execPath, args, {
    cwd: path.dirname(build),
    timeoutMs: opts.timeoutMs || 300000
  });
}

module.exports = {
  findEprj3Skill,
  buildScript,
  geometry,
  runBuild
};
