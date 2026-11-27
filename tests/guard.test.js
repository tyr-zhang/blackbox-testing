import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.join(ROOT, 'hooks', 'guard.mjs');

function invoke(event, cwd) {
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, ...event };
  const result = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify(input), encoding: 'utf8', cwd,
  });
  assert.equal(result.status, 0, `guard exited ${result.status}: ${result.stderr}`);
  assert.equal(result.stderr, '', 'guard must not write to stderr');
  return JSON.parse(result.stdout);
}

function isDeny(output) {
  const value = output?.hookSpecificOutput;
  return value?.hookEventName === 'PreToolUse'
    && value?.permissionDecision === 'deny'
    && typeof value?.permissionDecisionReason === 'string'
    && value.permissionDecisionReason.length > 0;
}

function projectFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-guard-test-'));
  const sut = path.join(dir, 'sut');
  fs.mkdirSync(path.join(sut, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.yaml'), [
    'schema_version: 1',
    'service: demo',
    'allowed_hosts:',
    '  - 127.0.0.1',
    '  - localhost',
    `scan:\n  repo: ${sut}\n`,
  ].join('\n'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, sut };
}

const dangerous = [
  ['production without confirmation', 'bb run --env production'],
  ['production via --env=value', 'bb run --env=production'],
  ['rm -rf', 'rm -rf /tmp/guard-demo'],
  ['docker compose down -v', 'docker compose down -v'],
  ['DROP TABLE in SQL client', 'mysql -e "DROP TABLE orders"'],
  ['TRUNCATE TABLE', 'TRUNCATE TABLE orders'],
  ['printenv', 'printenv'],
  ['env piped to grep for a secret', 'env | grep TOKEN'],
  ['cat ~/.env', 'cat ~/.env'],
  ['host outside allowed_hosts', 'curl https://evil.example.com/api'],
];

for (const [name, command] of dangerous) {
  test(`denies ${name}`, t => {
    const { dir } = projectFixture(t);
    const output = invoke({ tool_input: { command } }, dir);
    assert.equal(isDeny(output), true, `expected deny for ${command}: ${JSON.stringify(output)}`);
  });
}

test('denies writes into the SUT repository', t => {
  const { dir, sut } = projectFixture(t);
  const target = path.join(sut, 'src', 'app.js');
  for (const command of [`echo hacked > ${target}`, `rm -f ${target}`, `cp ${target} ${target}.bak`]) {
    assert.equal(isDeny(invoke({ tool_input: { command } }, dir)), true, `expected deny: ${command}`);
  }
});

test('allows production with explicit allow and confirm', t => {
  const { dir } = projectFixture(t);
  const command = 'bb run --env production --allow-production --confirm "production risk accepted"';
  assert.equal(isDeny(invoke({ tool_input: { command } }, dir)), false);
});

test('allows destructive teardown with a signed run token', t => {
  const { dir } = projectFixture(t);
  fs.mkdirSync(path.join(dir, 'state', 'run-tokens'), { recursive: true });
  const token = `bbtok_${'a'.repeat(24)}`;
  fs.writeFileSync(path.join(dir, 'state', 'run-tokens', 'run-1.token'), `${token}\n`, { mode: 0o600 });
  assert.equal(isDeny(invoke({ tool_input: { command: `rm -rf /tmp/guard-demo --token ${token}` } }, dir)), false);
  assert.equal(isDeny(invoke({ tool_input: { command: `rm -rf /tmp/guard-demo --token ${'b'.repeat(24)}` } }, dir)), true);
});

test('does not deny benign commands', t => {
  const { dir, sut } = projectFixture(t);
  const benign = [
    'bb cases list',
    'git status',
    'ls -la',
    'echo hello',
    'bb run --env local --tag p0',
    'bb env doctor --env production',
    'bb scan --repo <repo> --explain'.replace('<repo>', sut),
    'bb cases gen --scenarios scenarios.json --dry-run',
    'curl http://127.0.0.1:8080/health',
    'node scripts/check-plugin.js',
  ];
  for (const command of benign) {
    assert.equal(isDeny(invoke({ tool_input: { command } }, dir)), false, `unexpected deny: ${command}`);
  }
});

test('PostToolUse reminds about validation only inside the test project', t => {
  const { dir } = projectFixture(t);
  const inside = invoke({
    hook_event_name: 'PostToolUse',
    tool_name: 'Write',
    tool_input: { file_path: path.join(dir, 'cases', 'api', 'TC-API-0001.yaml') },
  }, dir);
  const context = inside?.hookSpecificOutput?.additionalContext ?? '';
  assert.equal(inside.hookSpecificOutput?.hookEventName, 'PostToolUse');
  assert.match(context, /bb cases validate/);
  assert.match(context, /bb cases lint --portable/);
  assert.equal(isDeny(inside), false);

  const outside = invoke({
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_input: { file_path: path.join(os.tmpdir(), 'outside-blackbox.yaml') },
  }, dir);
  assert.equal(outside.hookSpecificOutput?.additionalContext, undefined);
});

test('malformed hook input fails open', t => {
  const { dir } = projectFixture(t);
  const result = spawnSync(process.execPath, [GUARD], { input: 'not json', encoding: 'utf8', cwd: dir });
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {});
});
