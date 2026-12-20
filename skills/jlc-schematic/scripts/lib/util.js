'use strict';

/** 与标准原理图绘制相关的最小共享工具，不包含产品/团队等其它流程。 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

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
    const wrapped = new Error(`无法读取 JSON ${file}: ${err.message}`);
    wrapped.cause = err;
    throw wrapped;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return file;
}

function listFilesRecursive(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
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

/** 从可能带日志的脚本输出中提取 JSON。 */
function parseJsonLoose(text) {
  const raw = String(text || '').trim();
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { /* 继续尝试截取 */ }
  const starts = ['{', '['].map((c) => {
    const i = raw.indexOf(c);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  });
  const first = Math.min(...starts);
  if (!Number.isFinite(first) || first === Number.MAX_SAFE_INTEGER) return undefined;
  const open = raw[first];
  const close = open === '{' ? '}' : ']';
  const last = raw.lastIndexOf(close);
  if (last <= first) return undefined;
  try { return JSON.parse(raw.slice(first, last + 1)); } catch { return undefined; }
}

function parseArgs(argv, spec) {
  const out = { _: [] };
  const byName = new Map();
  for (const s of spec) {
    byName.set(`--${s.name}`, s);
    if (s.alias) {
      for (const a of [].concat(s.alias)) byName.set(a.startsWith('-') ? a : `--${a}`, s);
    }
  }
  const args = argv.slice();
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') { out._.push(...args.slice(i + 1)); break; }
    if (!a.startsWith('-')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    const key = eq >= 0 ? a.slice(0, eq) : a;
    const s = byName.get(key);
    if (!s) throw new Error(`未知选项：${key}`);
    if (s.hasValue) {
      let v;
      if (eq >= 0) v = a.slice(eq + 1);
      else {
        i += 1;
        if (i >= args.length) throw new Error(`选项 --${s.name} 需要一个值`);
        v = args[i];
      }
      out[s.name] = v;
    } else {
      if (eq >= 0) throw new Error(`选项 --${s.name} 不接受值`);
      out[s.name] = true;
    }
  }
  return out;
}

function printHelp(title, lines) {
  process.stdout.write(`${title}\n\n${lines.join('\n')}\n`);
}

module.exports = {
  readJson,
  writeJson,
  listFilesRecursive,
  deepClone,
  run,
  parseJsonLoose,
  parseArgs,
  printHelp
};
