'use strict';

/**
 * Shared, dependency-free helpers for jlc-product-engineer.
 * Keep this module small and stable: every command and test relies on it.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const SCHEMA_PRODUCT = 'jlc-product/1';
const SCHEMA_CHANGE = 'jlc-change/1';
const SCHEMA_REVISION = 'jlc-revision/1';
const SCHEMA_SNAPSHOT = 'jlc-eprj3-snapshot/1';

function nowIso() {
  return new Date().toISOString();
}

function slashes(p) {
  return String(p == null ? '' : p).replace(/\\/g, '/');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson(file, fallback) {
  try {
    let text = fs.readFileSync(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return JSON.parse(text);
  } catch (err) {
    if (fallback !== undefined) return fallback;
    const wrapped = new Error(`cannot read JSON ${file}: ${err.message}`);
    wrapped.cause = err;
    throw wrapped;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return file;
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

function statSafe(p) {
  try { return fs.statSync(p); } catch { return null; }
}

function listFilesRecursive(dir) {
  const out = [];
  if (!exists(dir)) return out;
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) out.push(full);
    }
  };
  walk(dir);
  return out;
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function sha256File(file) {
  return sha256(fs.readFileSync(file));
}

function hashObject(value) {
  return sha256(JSON.stringify(value));
}

function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function run(cmd, args, options = {}) {
  const started = Date.now();
  const res = spawnSync(cmd, args || [], {
    cwd: options.cwd,
    env: options.env || process.env,
    input: options.input,
    encoding: options.encoding === undefined ? 'utf8' : options.encoding,
    timeout: options.timeoutMs || 120000,
    windowsHide: true,
    maxBuffer: options.maxBuffer || 64 * 1024 * 1024
  });
  return {
    ok: !res.error && res.status === 0,
    status: res.status,
    signal: res.signal || null,
    stdout: res.stdout == null ? '' : String(res.stdout),
    stderr: res.stderr == null ? '' : String(res.stderr),
    error: res.error || null,
    durationMs: Date.now() - started
  };
}

/** Parse JSON from a CLI or script that may print leading/trailing log lines. */
function parseJsonLoose(text) {
  const raw = String(text || '').trim();
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { /* continue */ }
  const first = Math.min(...['{', '['].map((c) => {
    const i = raw.indexOf(c);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  }));
  if (!Number.isFinite(first) || first === Number.MAX_SAFE_INTEGER) return undefined;
  const open = raw[first];
  const close = open === '{' ? '}' : ']';
  const last = raw.lastIndexOf(close);
  if (last <= first) return undefined;
  try { return JSON.parse(raw.slice(first, last + 1)); } catch { return undefined; }
}

function copyDir(src, dst, options = {}) {
  if (!exists(src)) return false;
  const skip = new Set((options.exclude || []).map((p) => slashes(p).replace(/\/+$/, '')));
  const walk = (from, to, rel) => {
    ensureDir(to);
    for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
      const relChild = rel ? `${rel}/${ent.name}` : ent.name;
      if (skip.has(relChild)) continue;
      const a = path.join(from, ent.name);
      const b = path.join(to, ent.name);
      if (ent.isDirectory()) walk(a, b, relChild);
      else if (ent.isFile()) fs.copyFileSync(a, b);
    }
  };
  walk(src, dst, '');
  return true;
}

function removeDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function relPath(fromDir, toPath) {
  return slashes(path.relative(fromDir, toPath));
}

function resolveInside(baseDir, rel) {
  if (path.isAbsolute(rel)) return path.normalize(rel);
  return path.resolve(baseDir, rel);
}

function findProjectFile(dir) {
  const d = path.resolve(dir);
  const st = statSafe(d);
  if (!st) return { projectDir: d, projectFile: null, explicitFile: false };
  if (st.isFile()) {
    if (d.endsWith('.eprj3')) return { projectDir: path.dirname(d), projectFile: d, explicitFile: true };
    return { projectDir: path.dirname(d), projectFile: null, explicitFile: false };
  }
  const entries = fs.readdirSync(d, { withFileTypes: true })
    .filter((e) => e.name.endsWith('.eprj3'))
    .map((e) => path.join(d, e.name));
  // A folder-form .eprj3 is itself a directory whose name ends with .eprj3.
  if (path.basename(d).endsWith('.eprj3')) return { projectDir: path.dirname(d), projectFile: d, explicitFile: true };
  if (entries.length === 1) return { projectDir: d, projectFile: entries[0], explicitFile: false };
  if (entries.length > 1) {
    // Prefer the project file matching a product.json project.eprj3 or the directory name.
    const preferred = entries.find((e) => path.basename(e, '.eprj3') === path.basename(d));
    if (preferred) return { projectDir: d, projectFile: preferred, explicitFile: false };
  }
  return { projectDir: d, projectFile: entries[0] || null, explicitFile: false };
}

function resolveProjectTarget(productDir, product) {
  const root = path.resolve(productDir);
  const rel = product && product.project && product.project.eprj3;
  if (rel) {
    const target = resolveInside(root, rel);
    return findProjectFile(target);
  }
  return findProjectFile(root);
}

function commandExists(cmd) {
  const probe = process.platform === 'win32' ? ['where', [cmd]] : ['which', [cmd]];
  const r = run(probe[0], probe[1], { timeoutMs: 10000 });
  return r.ok && r.stdout.trim().split(/\r?\n/)[0];
}

function parseArgs(argv, spec) {
  // spec: [{name, alias, hasValue, repeatable}]
  const out = { _: [] };
  const byName = new Map();
  for (const s of spec) {
    byName.set(`--${s.name}`, s);
    if (s.alias) for (const a of [].concat(s.alias)) byName.set(a.startsWith('-') ? a : `--${a}`, s);
  }
  const args = argv.slice();
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') { out._.push(...args.slice(i + 1)); break; }
    if (!a.startsWith('-')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    const key = eq >= 0 ? a.slice(0, eq) : a;
    const s = byName.get(key);
    if (!s) throw new Error(`unknown option: ${key}`);
    const name = s.name;
    if (s.hasValue) {
      let v;
      if (eq >= 0) v = a.slice(eq + 1);
      else {
        i += 1;
        if (i >= args.length) throw new Error(`option --${name} needs a value`);
        v = args[i];
      }
      if (s.repeatable) { if (!Array.isArray(out[name])) out[name] = []; out[name].push(v); }
      else out[name] = v;
    } else {
      if (eq >= 0) throw new Error(`option --${name} takes no value`);
      out[name] = true;
    }
  }
  return out;
}

function printHelp(title, lines) {
  process.stdout.write(`${title}\n\n${lines.join('\n')}\n`);
}

function timestampLabel(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function naturalCompare(a, b) {
  return String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
}

function uniqueBy(arr, keyFn) {
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    const k = keyFn(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

function formatTable(rows, columns) {
  if (!rows.length) return '';
  const widths = columns.map((c) => Math.max(c.label.length, ...rows.map((r) => String(c.get(r) ?? '').length)));
  const line = (vals) => vals.map((v, i) => String(v ?? '').padEnd(widths[i])).join('  ').trimEnd();
  const out = [line(columns.map((c) => c.label)), line(widths.map((w) => '-'.repeat(w)))];
  for (const r of rows) out.push(line(columns.map((c) => c.get(r))));
  return out.join('\n');
}

function toPosix(p) { return slashes(p); }

function jsonStable(value) {
  if (Array.isArray(value)) return value.map(jsonStable);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = jsonStable(value[k]);
    return out;
  }
  return value;
}

function relLabel(root, p) {
  return slashes(path.relative(root, p));
}

function nowStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function normalizeRefPin(v) {
  const s = String(v || '').trim();
  const m = /^(.+?)[.:]([^.]+)$/.exec(s);
  if (!m) return { ref: s, pin: '' };
  return { ref: m[1], pin: m[2] };
}

function hostInfo() {
  return {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    cpus: os.cpus().length,
    hostname: os.hostname()
  };
}

module.exports = {
  SCHEMA_PRODUCT,
  SCHEMA_CHANGE,
  SCHEMA_REVISION,
  SCHEMA_SNAPSHOT,
  nowIso,
  nowStamp,
  slashes,
  ensureDir,
  readJson,
  writeJson,
  exists,
  statSafe,
  listFilesRecursive,
  sha256,
  sha256File,
  hashObject,
  deepClone,
  run,
  parseJsonLoose,
  copyDir,
  removeDir,
  relPath,
  relLabel,
  resolveInside,
  findProjectFile,
  resolveProjectTarget,
  commandExists,
  parseArgs,
  printHelp,
  timestampLabel,
  naturalCompare,
  uniqueBy,
  formatTable,
  jsonStable,
  normalizeRefPin,
  hostInfo
};
