// Credential handling and short-lived run tokens for destructive commands.
// Secrets are never returned in command output; only presence/validity is.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ensureDir } from '../project/fsutil.js';
import { sha256Hex } from '../ids.js';
import { fail } from '../cli/errors.js';

function tokenDir(project) {
  return path.join(project, 'state', 'run-tokens');
}

export function issueRunToken(project, runId) {
  const token = `bbtok_${crypto.randomBytes(18).toString('hex')}`;
  const dir = tokenDir(project);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, `${String(runId).replace(/[^A-Za-z0-9_.-]/g, '')}.token`), `${token}\n`, { mode: 0o600 });
  return token;
}

export function verifyRunToken(project, token, { consume = false } = {}) {
  if (!token || typeof token !== 'string') return false;
  const dir = tokenDir(project);
  if (!fs.existsSync(dir)) return false;
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.token'))) {
    const expected = fs.readFileSync(path.join(dir, file), 'utf8').trim();
    if (expected !== token) continue;
    if (consume) fs.unlinkSync(path.join(dir, file));
    return true;
  }
  return false;
}

export function requireRunToken(project, token, { command = 'command', destructive = true } = {}) {
  if (destructive && !verifyRunToken(project, token, { consume: true })) {
    fail('E_UNSAFE', `${command} is destructive and requires a current --token issued by bb run`);
  }
}

// Optional credential proxy: variables.provider = credential-proxy with a
// configured command. The value stays in memory and is never logged.
export function resolveCredential(name, config = {}) {
  const settings = config?.variables ?? {};
  if (settings.provider !== 'credential-proxy') return undefined;
  const command = settings.credential_command ?? settings['credential-command'];
  if (!command) throw Object.assign(new Error('credential-proxy requires variables.credential_command'), { code: 'E_USAGE' });
  const value = execFileSync('/bin/sh', ['-c', command, name], {
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, BB_CREDENTIAL_NAME: String(name) },
  }).trim();
  if (!value) throw Object.assign(new Error(`Credential provider returned no value for ${name}`), { code: 'E_INFRA' });
  return value;
}

export function credentialFingerprint(value) {
  return value ? `sha256:${sha256Hex(value).slice(0, 8)}` : '<absent>';
}

export function tokenFingerprint(project, token) {
  if (!token) return '<absent>';
  return `sha256:${sha256Hex(token).slice(0, 8)}`;
}
