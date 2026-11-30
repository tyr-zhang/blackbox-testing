import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { YAML } from '../scripts/lib/deps.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BB = path.join(ROOT, 'scripts', 'bb.js');

export function tempDir(prefix = 'bb-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function bb(args, { cwd = ROOT, env = {}, expectFail = false } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [BB, ...args], {
      cwd, env: { ...process.env, BB_LOCALE: process.env.BB_LOCALE ?? 'en', ...env }, encoding: 'utf8', timeout: 30000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (expectFail) throw new Error(`Expected bb to fail: ${args.join(' ')}`);
    try { return JSON.parse(stdout); } catch { return stdout.trim(); }
  } catch (err) {
    if (expectFail) return { status: err.status, stderr: String(err.stderr ?? ''), stdout: String(err.stdout ?? '') };
    throw new Error(`bb ${args.join(' ')} failed (${err.status}): ${err.stderr ?? err.message}`);
  }
}

export function startFixture({ rewritten = false } = {}) {
  const file = path.join(ROOT, 'fixtures', 'demo-service', rewritten ? 'rewritten-server.mjs' : 'server.mjs');
  const child = spawn(process.execPath, [file], { cwd: ROOT, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('fixture server did not start')); }, 5000);
    child.stdout.on('data', chunk => {
      for (const line of String(chunk).split('\n')) {
        if (!line.trim()) continue;
        try {
          const { port } = JSON.parse(line);
          clearTimeout(timer);
          resolve({
            url: `http://127.0.0.1:${port}`,
            port,
            child,
            stop() { return new Promise(done => { child.once('exit', done); child.kill(); }); },
          });
        } catch { /* wait for the port line */ }
      }
    });
    child.once('error', err => { clearTimeout(timer); reject(err); });
  });
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

export function readYamlFile(file) {
  return YAML().parse(fs.readFileSync(file, 'utf8'));
}
