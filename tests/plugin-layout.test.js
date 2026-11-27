import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlugin, formatReport } from '../scripts/check-plugin.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function write(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (mode !== undefined) fs.chmodSync(file, mode);
}

function badCopy(t, mutations = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-plugin-layout-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  write(path.join(dir, '.claude-plugin', 'plugin.json'), mutations.manifest
    ?? '{"name":"bad-copy","version":"0.1.0","description":"test copy"}');
  write(path.join(dir, 'bin', 'bb'), '#!/usr/bin/env node\n', 0o755);
  write(path.join(dir, 'hooks', 'hooks.json'), JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"' }] }],
    },
  }));
  write(path.join(dir, 'hooks', 'guard.mjs'), 'export {};\n', 0o755);
  write(path.join(dir, 'schemas', 'simple.schema.json'), '{"type":"object"}\n');
  write(path.join(dir, 'skills', 'ok', 'SKILL.md'), '---\ndescription: A valid skill.\n---\n\n# ok\n');
  write(path.join(dir, 'agents', 'bad.md'), [
    '---',
    'name: bad-agent',
    'description: Has an ignored frontmatter key.',
    'permissionMode: bypassPermissions',
    'tools: Read',
    '---',
    '',
    '# bad agent',
  ].join('\n'));
  return dir;
}

test('offline validator passes on the real plugin', () => {
  const result = checkPlugin(ROOT);
  assert.equal(result.ok, true, formatReport(result));
});

test('offline validator rejects an ignored agent frontmatter key', t => {
  const result = checkPlugin(badCopy(t));
  assert.equal(result.ok, false);
  assert.ok(result.failed.some(check => check.errors.some(error => /permissionMode/.test(error))), formatReport(result));
});

test('offline validator rejects undocumented plugin.json keys and dangling refs', t => {
  const dir = badCopy(t, { manifest: '{"name":"bad-copy","bogus":true}' });
  write(path.join(dir, 'schemas', 'dangling.schema.json'), '{"$ref":"./missing.schema.json"}\n');
  const result = checkPlugin(dir);
  assert.equal(result.ok, false);
  const errors = result.failed.flatMap(check => check.errors).join('\n');
  assert.match(errors, /undocumented plugin.json key: bogus/);
  assert.match(errors, /unresolved \$ref/);
});
