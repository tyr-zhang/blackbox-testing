import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { entryId } from '../scripts/lib/ids.js';
import { assertValid } from '../scripts/lib/schema/registry.js';
import { openDb } from '../scripts/lib/db/open.js';
import { YAML } from '../scripts/lib/deps.js';

const { tempDir, bb, readYamlFile, writeJson } = await import('./helpers.js');

const ENTRY_ID = entryId({ kind: 'api', identity: 'POST /v1/orders', transport: 'http' });

function scenario(key, qty, expected) {
  return {
    scenario_key: key,
    title: `Create order - ${key}`,
    priority: 'P0',
    tags: ['smoke'],
    envs: ['local'],
    timeout_ms: 5000,
    request: {
      protocol: 'http',
      method: 'POST',
      path: '/v1/orders',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer {{auth.user_token}}' },
      body: { sku: '{{data.sku}}', qty },
    },
    oracle: [
      { type: 'status', equals: expected },
      { type: 'jsonpath', path: '$.code', equals: expected === 201 ? 'CREATED' : 'INVALID_QTY' },
      { type: 'no-effect', target: 'order.created', within_ms: 1000, absent: true },
      { type: 'state', query: 'GET /v1/orders', expect: 'total == 0' },
    ],
    fixtures: ['seed-basic.sku.default'],
    cleanup: [{ type: 'delete-by-id', path: '/v1/orders/{{capture.orderId}}' }],
    origin: { rule: 'field-constraint-min' },
  };
}

function handoff(scenarios = [scenario('happy-path', 1, 201), scenario('negative-qty', -1, 400)]) {
  return {
    schema: 'bb.handoff.scenarios/v1',
    entry_id: ENTRY_ID,
    contract_version: 'v1',
    dimensions: [{ name: 'happy path', applicable: true }, { name: 'field boundary', applicable: true }],
    scenarios,
  };
}

function makeProject() {
  const root = tempDir();
  const project = path.join(root, 'project');
  bb(['init', project, '--json'], { cwd: root });
  const entry = {
    id: ENTRY_ID,
    kind: 'api',
    transport: 'http',
    identity: 'POST /v1/orders',
    contract_version: 'v1',
    status: 'active',
    route: { method: 'POST', path: '/v1/orders', consumes: 'application/json' },
    contract: {
      request: { fields: { sku: { type: 'string', required: true }, qty: { type: 'integer', required: true } } },
      response: { fields: { code: { type: 'string' } } },
    },
    effects: [{ type: 'publish', target: 'order.created', observable_via: 'public topic', topic: 'order.created' }],
  };
  assertValid('entry', entry);
  fs.writeFileSync(path.join(project, 'catalog', 'entries.yaml'), YAML().stringify([entry]));
  const scenarioFile = path.join(project, 'handoff', 'scenarios.json');
  writeJson(scenarioFile, handoff());
  return { project, scenarioFile };
}

function run(project, ...args) {
  return bb(['--project', project, ...args, '--json']);
}

function writeCaseFile(project, file, value) {
  const target = path.join(project, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, YAML().stringify(value));
  return target;
}

test('gen: deterministic ids, dry-run writes nothing, no duplicates on rerun', () => {
  const { project, scenarioFile } = makeProject();
  const preview = run(project, 'cases', 'gen', '--scenarios', scenarioFile, '--dry-run');
  assert.equal(preview.data.dry_run, true);
  assert.equal(preview.data.counts.preview, 2);
  assert.equal(fs.existsSync(path.join(project, 'cases', 'api', `${preview.data.preview[0].case.id}.yaml`)), false);

  const first = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  assert.equal(first.data.counts.generated, 2);
  assert.deepEqual(first.data.generated.map(item => item.id), preview.data.preview.map(item => item.case.id));
  for (const item of first.data.generated) {
    const file = path.join(project, item.file);
    assert.equal(fs.existsSync(file), true);
    const value = readYamlFile(file);
    assert.equal(value.id, item.id);
    assert.equal(value.source, 'generated');
    assert.equal(value.status, 'draft');
    assert.equal(value.depends_on_contract, 'v1');
    assert.equal(value.version, 1);
    assert.ok(value.fingerprint?.startsWith('sha256:'));
    assert.equal(value.changelog.length, 1);
  }

  const second = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  assert.equal(second.data.counts.generated, 0);
  assert.equal(second.data.counts.unchanged, 2);
  assert.equal(fs.readdirSync(path.join(project, 'cases', 'api')).filter(f => f.endsWith('.yaml')).length, 2);
  const validated = run(project, 'cases', 'validate');
  assert.equal(validated.data.checked, 2);
  assert.equal(validated.data.count, 0);
  assert.equal(run(project, 'cases', 'lint', '--portable').data.count, 0);
});

test('gen: manual/locked cases are never overwritten; changed case increments version', () => {
  const { project, scenarioFile } = makeProject();
  const one = handoff([scenario('negative-qty', -1, 400)]);
  writeJson(scenarioFile, one);
  const first = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  const id = first.data.generated[0].id;
  const file = path.join(project, first.data.generated[0].file);

  const locked = { ...readYamlFile(file), locked: true };
  writeCaseFile(project, first.data.generated[0].file, locked);
  one.scenarios[0].oracle[0].equals = 422;
  writeJson(scenarioFile, one);
  const lockedRun = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  assert.equal(lockedRun.data.counts.skipped, 1);
  assert.equal(readYamlFile(file).locked, true);
  assert.equal(readYamlFile(file).version, 1);
  assert.equal(readYamlFile(file).oracle[0].equals, 400);

  writeCaseFile(project, first.data.generated[0].file, { ...readYamlFile(file), locked: false, source: 'manual' });
  const manualRun = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  assert.equal(manualRun.data.counts.skipped, 1);
  assert.equal(readYamlFile(file).version, 1);

  writeCaseFile(project, first.data.generated[0].file, { ...readYamlFile(file), source: 'generated', locked: false });
  const updated = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  assert.equal(updated.data.counts.updated, 1);
  const after = readYamlFile(file);
  assert.equal(after.version, 2);
  assert.equal(after.oracle[0].equals, 422);
  assert.equal(after.changelog.length, 2);
  assert.notEqual(after.fingerprint, locked.fingerprint);
});

test('lifecycle: approve, tag, disable, deprecate; reindex rebuilds after DB deletion', () => {
  const { project, scenarioFile } = makeProject();
  const generated = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  const id = generated.data.generated[0].id;

  const approved = run(project, 'cases', 'approve', id);
  assert.equal(approved.data.count, 1);
  assert.equal(approved.data.approved[0].to, 'active');
  assert.equal(run(project, 'cases', 'show', id).data.status, 'active');

  const tagged = run(project, 'cases', 'tag', id, '+p0', '-smoke');
  assert.ok(tagged.data.tags.includes('p0'));
  assert.ok(!tagged.data.tags.includes('smoke'));
  const listed = run(project, 'cases', 'list', '--status', 'active', '--tag', 'p0');
  assert.equal(listed.data.count, 1);
  assert.equal(listed.data.cases[0].id, id);
  assert.equal(run(project, 'cases', 'grep', 'Create order').data.count, 2);

  assert.equal(run(project, 'cases', 'disable', id).data.to, 'quarantined');
  assert.equal(run(project, 'cases', 'deprecate', id).data.to, 'deprecated');

  for (const suffix of ['', '-wal', '-shm']) {
    const dbFile = path.join(project, 'state', `blackbox.sqlite${suffix}`);
    if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  }
  const reindexed = run(project, 'cases', 'reindex');
  assert.equal(reindexed.data.cases, 2);
  assert.equal(reindexed.data.entries, 1);
  const db = openDb(project);
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cases').get().n, 2);
    assert.equal(db.prepare('SELECT status FROM cases WHERE id = ?').get(id).status, 'deprecated');
  } finally {
    db.close();
  }
  assert.equal(run(project, 'cases', 'list', '--status', 'deprecated').data.count, 1);
  assert.equal(run(project, 'cases', 'diff').data.count, 0);
});

test('generate alias honors --entry and prune requires --yes', () => {
  const { project, scenarioFile } = makeProject();
  const generated = bb(['--project', project, 'cases', 'generate', '--scenarios', scenarioFile, '--entry', ENTRY_ID, '--json']);
  assert.equal(generated.data.counts.generated, 2);
  const id = generated.data.generated[0].id;
  run(project, 'cases', 'deprecate', id);

  const denied = bb(['--project', project, 'cases', 'prune', '--older-than', '0d', '--json'], { expectFail: true });
  assert.equal(JSON.parse(denied.stderr).error.code, 'E_UNSAFE');
  const pruned = run(project, 'cases', 'prune', '--older-than', '0d', '--yes');
  assert.equal(pruned.data.count, 1);
  assert.equal(pruned.data.reindexed, true);
  assert.equal(run(project, 'cases', 'list').data.count, 1);
});

test('cases edit locks the file and generation leaves it alone', () => {
  const { project, scenarioFile } = makeProject();
  const generated = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  const id = generated.data.generated[0].id;
  const edited = run(project, 'cases', 'edit', id);
  assert.equal(edited.data.locked, true);
  assert.equal(path.isAbsolute(edited.data.file), true);
  const again = run(project, 'cases', 'gen', '--scenarios', scenarioFile);
  assert.equal(again.data.counts.skipped, 1);
  assert.equal(again.data.counts.unchanged, 1);
});
