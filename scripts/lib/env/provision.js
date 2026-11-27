// Environment provisioning: startup commands, healthcheck polling, seed data,
// and always-on teardown. Destructive teardown needs a run token.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readYaml } from '../project/fsutil.js';
import { fail } from '../cli/errors.js';
import { resolveEnv } from './config.js';
import { requireRunToken } from './credential.js';

const DESTRUCTIVE = /(^|\s)(down|delete|destroy|prune|drop|truncate|rm(\s+-rf)?|kill)(\s|$)|--volumes|-v(?=\s|$)/i;

export function isDestructive(command = '') {
  return DESTRUCTIVE.test(String(command));
}

export function runCommand(command, { cwd, timeoutMs = 30000, env: extraEnv = {} } = {}) {
  const started = Date.now();
  const result = spawnSync('/bin/sh', ['-c', String(command)], {
    cwd: cwd ?? process.cwd(),
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    timeout: Math.max(1, Number(timeoutMs)),
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1024 * 1024,
  });
  return {
    ok: result.status === 0 && !result.error && !result.timedOut,
    code: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    timedOut: Boolean(result.timedOut),
    error: result.error?.code ?? null,
    duration_ms: Date.now() - started,
  };
}

async function fetchJson(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON health responses are fine */ }
  return { status: response.status, headers: Object.fromEntries(response.headers), text, json };
}

export async function healthcheck(spec = {}, { timeoutMs = 1500 } = {}) {
  try {
    if (spec.command) {
      const result = runCommand(spec.command, { timeoutMs });
      return { ok: result.ok, message: result.ok ? 'command succeeded' : `command exited ${result.code}` };
    }
    if (!spec.url) return { ok: true, message: 'no healthcheck configured' };
    const response = await fetchJson(spec.url, timeoutMs);
    const expect = spec.expect ?? {};
    if (expect.status !== undefined && Number(response.status) !== Number(expect.status)) {
      return { ok: false, message: `status ${response.status}, expected ${expect.status}` };
    }
    if (expect.jsonpath) {
      const value = simpleGet(response.json, String(expect.jsonpath));
      const wanted = expect.equals;
      if (wanted !== undefined && JSON.stringify(value) !== JSON.stringify(wanted)) {
        return { ok: false, message: `health ${expect.jsonpath} mismatch` };
      }
      if (value === undefined) return { ok: false, message: `health ${expect.jsonpath} missing` };
    }
    return { ok: true, message: `status ${response.status}` };
  } catch (err) {
    return { ok: false, message: `${err?.code ?? err?.name ?? 'error'}: ${err?.message ?? String(err)}` };
  }
}

export function simpleGet(value, path) {
  const parts = String(path).replace(/^\$/, '').split('.').filter(Boolean);
  let current = value;
  for (const part of parts) {
    const match = part.match(/^([^[\]]+)((?:\[\d+\])*)$/);
    if (!match) return undefined;
    current = current?.[match[1]];
    for (const index of match[2].matchAll(/\[(\d+)\]/g)) current = current?.[Number(index[1])];
    if (current === undefined) return undefined;
  }
  return current;
}

export async function waitForHealth(spec, { timeoutMs = 30000, intervalMs = 250 } = {}) {
  if (!spec?.url && !spec?.command) return { ok: true, message: 'no healthcheck configured' };
  const deadline = Date.now() + timeoutMs;
  let last = { ok: false, message: 'not checked' };
  while (Date.now() <= deadline) {
    last = await healthcheck(spec, { timeoutMs: Math.min(2000, Math.max(50, deadline - Date.now())) });
    if (last.ok) return { ok: true, message: last.message };
    await new Promise(resolve => setTimeout(resolve, Math.min(intervalMs, Math.max(0, deadline - Date.now()))));
  }
  return { ok: false, message: last.message };
}

export async function startEnv(project, env, { explicit = false, timeoutMs = 60000 } = {}) {
  const startup = env.startup ?? { type: 'remote' };
  if (startup.type === 'remote') return { status: 'noop', reason: 'remote environment is reused' };
  if (env.class === 'production') fail('E_UNSAFE', 'Production environments cannot be started automatically');
  if (!explicit && env.allow_auto_start !== true) return { status: 'skipped', reason: 'auto start is disabled' };
  if (!startup.command) return { status: 'noop', reason: `no ${startup.type} start command configured` };
  const result = runCommand(startup.command, { cwd: startup.cwd ? path.resolve(project, startup.cwd) : project, timeoutMs });
  if (!result.ok) fail('E_INFRA', `Environment startup failed (code ${result.code})`, { stderr: result.stderr?.slice(0, 1000) });
  return { status: 'started', type: startup.type, duration_ms: result.duration_ms };
}

export async function stopEnv(project, env, { token, force = false } = {}) {
  const startup = env.startup ?? { type: 'remote' };
  if (startup.type === 'remote') return { status: 'noop', reason: 'remote environment is reused' };
  const command = startup.stop_command ?? env.teardown?.command;
  if (!command) return { status: 'noop', reason: 'no stop command configured' };
  const destructive = isDestructive(command);
  if (destructive && !force) requireRunToken(project, token, { command: 'env stop', destructive: true });
  const result = runCommand(command, { cwd: startup.cwd ? path.resolve(project, startup.cwd) : project, timeoutMs: 60000 });
  if (!result.ok) fail('E_INFRA', `Environment stop failed (code ${result.code})`, { stderr: result.stderr?.slice(0, 1000) });
  return { status: 'stopped', destructive };
}

export function createTeardown(project, env, { token, runId } = {}) {
  let done = false;
  return async function teardown() {
    if (done) return { status: 'already-done' };
    done = true;
    const command = env.teardown?.command;
    if (env.teardown?.always === false) return { status: 'skipped', reason: 'teardown.always is false' };
    if (!command) return { status: 'noop', reason: 'no teardown command configured' };
    const result = runCommand(command, { cwd: project, timeoutMs: 60000, env: { BB_RUN_ID: runId } });
    if (!result.ok && isDestructive(command) && !token) {
      return { status: 'failed', reason: 'destructive teardown requires a run token' };
    }
    if (!result.ok) fail('E_INFRA', `Teardown failed (code ${result.code})`, { stderr: result.stderr?.slice(0, 1000) });
    return { status: 'done', duration_ms: result.duration_ms };
  };
}

export async function seedFixtures(project, env, { context = {}, warn = () => {} } = {}) {
  const files = env.fixtures?.seed ?? [];
  const base = String(env.target?.base_url ?? '').replace(/\/$/, '');
  let seeded = 0;
  for (const rel of files) {
    const file = path.resolve(project, String(rel));
    if (!file.startsWith(path.resolve(project))) fail('E_UNSAFE', `Fixture outside project: ${rel}`);
    const doc = readYaml(file, null);
    if (!doc || typeof doc !== 'object') continue;
    const { env: resolvedEnv } = resolveEnv(env, { context });
    const endpoint = doc.endpoint ?? doc.url;
    const items = doc.items ?? doc.records ?? doc.data;
    if (!endpoint || !base || !Array.isArray(items)) continue;
    const url = `${base}${String(endpoint).startsWith('/') ? '' : '/'}${endpoint}`;
    for (const item of items) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(doc.headers ?? {}) },
          body: JSON.stringify(resolveEnv(item, { context })),
          signal: AbortSignal.timeout(3000),
        });
        if (response.ok) seeded++;
        else warn(`fixture seed ${rel} returned ${response.status}`);
      } catch (err) {
        warn(`fixture seed ${rel} failed: ${err?.code ?? err?.message}`);
      }
    }
    void resolvedEnv;
  }
  return { files: files.length, seeded };
}

export async function provision(project, env, { runId, context = {}, warn = () => {}, explicit = false } = {}) {
  const startup = env.startup ?? { type: 'remote' };
  const health = startup.healthcheck ?? (env.target?.base_url
    ? { url: `${String(env.target.base_url).replace(/\/$/, '')}/healthz`, expect: { status: 200 } }
    : null);
  const start = await startEnv(project, env, { explicit });
  let ready = { ok: true, message: 'no healthcheck configured' };
  if (health && start.status !== 'noop' && env.startup?.type !== 'remote') {
    ready = await waitForHealth(health, { timeoutMs: Number(health.timeout_s ?? 30) * 1000 });
  } else if (health && env.startup?.type === 'remote') {
    ready = await waitForHealth(health, { timeoutMs: Math.min(5000, Number(health.timeout_s ?? 5) * 1000) });
  }
  if (!ready.ok) warn(`environment healthcheck: ${ready.message}`);
  const fixtures = await seedFixtures(project, env, { context, warn });
  return { start, health: ready, fixtures };
}
