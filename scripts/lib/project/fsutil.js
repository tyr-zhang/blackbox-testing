import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { YAML } from '../deps.js';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'state', 'reports', '.handoff', 'dist', 'build']);

export const exists = (p) => fs.existsSync(p);

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function atomic(p, content) {
  ensureDir(path.dirname(p));
  const tmp = `${p}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, p);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
}

export function readText(p, fallback = null) {
  if (!fs.existsSync(p)) return fallback;
  return fs.readFileSync(p, 'utf8');
}

export function writeText(p, content) {
  atomic(p, String(content));
  return p;
}

export function readJson(p, fallback = null) {
  const text = readText(p);
  return text === null ? fallback : JSON.parse(text);
}

export function writeJson(p, value) {
  return atomic(p, `${JSON.stringify(value, null, 2)}\n`);
}

export function readYaml(p, fallback = null) {
  const text = readText(p);
  return text === null ? fallback : (YAML().parse(text) ?? fallback);
}

export function writeYaml(p, value) {
  return atomic(p, YAML().stringify(value, { lineWidth: 0, noRefs: true }));
}

export function listFiles(dir, { extensions, recursive = true, relative = true } = {}) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKIP_DIRS.has(entry.name) && entry.isDirectory()) continue;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (recursive) walk(abs);
      } else if (!extensions || extensions.includes(path.extname(entry.name).toLowerCase())) {
        out.push(relative ? path.relative(dir, abs) : abs);
      }
    }
  }
  walk(dir);
  return out;
}

export function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

export function gitCommit(dir, short = true) {
  try {
    return execFileSync('git', ['rev-parse', ...(short ? ['--short'] : []), 'HEAD'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export function copyDir(src, dest) {
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else if (!fs.existsSync(to)) fs.copyFileSync(from, to);
  }
}

export function hashTree(dir) {
  const hash = crypto.createHash('sha256');
  for (const rel of listFiles(dir).sort()) {
    hash.update(rel);
    hash.update(sha256File(path.join(dir, rel)));
  }
  return hash.digest('hex');
}
