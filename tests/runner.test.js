import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bb, tempDir, startFixture } from './helpers.js';
import { YAML, Database } from '../scripts/lib/deps.js';
import { assertValid } from '../scripts/lib/schema/registry.js';
import { hashTree, readJson } from '../scripts/lib/project/fsutil.js';

function makeProject(dir, fixture) {
  bb(['init', '--service', 'orders', '--base-url', fixture.url], { cwd: dir });
  const project = path.join(dir, 'blackbox-project');
  const yaml = YAML();
  fs.writeFileSync(path.join(project, 'catalog', 'entries.yaml'), yaml.stringify([
    { id: 'entry:api:orders:create', kind: 'api', transport: 'http', identity: 'POST /v1/orders', status: 'active' },
    { id: 'entry:api:orders:list', kind: 'api', transport: 'http', identity: 'GET /v1/orders', status: 'active' },
  ]));
  const cases = [
    {
      id: 'TC-API-0001', entry_id: 'entry:api:orders:create', version: 1, title: 'create order',
      source: 'manual', priority: 'P0', tags: ['p0'], status: 'active',
      request: {
        protocol: 'http', method: 'POST', path: '/v1/orders',
        headers: { authorization: 'Bearer ${BB_TOKEN_USER}' },
        body: { sku: 'SKU-{{run.short_id}}', qty: 2 },
      },
      oracle: [{ type: 'status', equals: 201 }, { type: 'jsonpath', path: '$.id' }],
    },
    {
      id: 'TC-API-0002', entry_id: 'entry:api:orders:create', version: 1, title: 'boundary qty -1 expects 422',
      source: 'manual', priority: 'P0', tags: ['p0'], status: 'active',
      request: { protocol: 'http', method: 'POST', path: '/v1/orders', headers: { authorization: 'Bearer ${BB_TOKEN_USER}' }, body: { sku: 'SKU-1', qty: -1 } },
      oracle: [{ type: 'status', equals: 422 }],
    },
    {
      id: 'TC-API-0003', entry_id: 'entry:api:orders:list', version: 1, title: 'list orders',
      source: 'manual', priority: 'P1', tags: ['portable'], status: 'active',
      request: { protocol: 'http', method: 'GET', path: '/v1/orders' },
      oracle: [{ type: 'status', equals: 200 }, { type: 'jsonpath', path: '$.items' }],
    },
    {
      id: 'TC-API-0004', entry_id: 'entry:api:orders:list', version: 1, title: 'ci only read',
      source: 'manual', priority: 'P2', tags: ['portable'], status: 'active', envs: ['ci'],
      request: { protocol: 'http', method: 'GET', path: '/v1/orders' },
      oracle: [{ type: 'status', equals: 200 }],
    },
  ];
  fs.writeFileSync(path.join(project, 'cases', 'api', 'cases.yaml'), yaml.stringify(cases));
  return project;
}

test('bb run produces schema-valid report, redacted failure artifacts and SQLite results', async t => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const project = makeProject(tempDir(), fixture);
  const env = { BB_BASE_URL: fixture.url, BB_TOKEN_USER: 's3cr3t-token' };

  const doctor = bb(['--json', '--project', project, 'env', 'doctor', '--env', 'local'], { env });
  assert.equal(doctor.data.ok, true);
  assert.ok(!JSON.stringify(doctor).includes('s3cr3t-token'));
  assert.ok(doctor.data.checks.some(c => c.name === 'health' && c.status === 'pass'));

  const failed = bb(['--json', '--project', project, 'run', '--env', 'local', '--format', 'json'], { env, expectFail: true });
  assert.equal(failed.status, 3, failed.stderr);
  const error = JSON.parse(failed.stderr);
  assert.equal(error.error.code, 'E_RUN');
  assert.deepEqual(error.error.details.report, { total: 3, passed: 2, failed: 1, skipped: 0, quarantined: 0, duration_ms: error.error.details.report.duration_ms });
  const runId = error.error.details.run_id;

  const reportFile = path.join(project, 'reports', runId, 'report.json');
  const report = readJson(reportFile);
  assertValid('report', report);
  assert.equal(report.status, 'fail');
  assert.equal(report.summary.failed, 1);
  assert.equal(report.summary.skipped, 0);
  assert.match(report.failures[0].message, /expected 422/);
  for (const file of ['junit.xml', 'summary.md', 'report.html', 'results.json']) {
    assert.ok(fs.existsSync(path.join(project, 'reports', runId, file)), `missing ${file}`);
  }

  const evidenceFile = path.join(project, 'reports', runId, 'artifacts', 'TC-API-0002', 'evidence.json');
  const evidence = readJson(evidenceFile);
  assert.equal(evidence.request.headers.authorization, '<redacted>');
  assert.ok(!fs.readFileSync(evidenceFile, 'utf8').includes('s3cr3t-token'));
  assert.equal(evidence.error.message.includes('expected'), true);

  const Db = Database();
  const db = new Db(path.join(project, 'state', 'blackbox.sqlite'));
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId);
  assert.equal(run.status, 'fail');
  assert.equal(run.env, 'local');
  const results = db.prepare('SELECT * FROM results WHERE run_id = ? ORDER BY case_id').all(runId);
  assert.equal(results.length, 3);
  assert.deepEqual(results.map(r => r.case_id), ['TC-API-0001', 'TC-API-0002', 'TC-API-0003']);
  assert.equal(results.find(r => r.case_id === 'TC-API-0002').verdict, 'assertion_failed');
  assert.ok(results.find(r => r.case_id === 'TC-API-0002').triage);
  db.close();
});

test('bb verify runs portable cases on rewritten service without touching case assets', async t => {
  const fixture = await startFixture({ rewritten: true });
  t.after(() => fixture.stop());
  const project = makeProject(tempDir(), fixture);
  const beforeCases = hashTree(path.join(project, 'cases'));
  const beforeCatalog = hashTree(path.join(project, 'catalog'));
  const result = bb(['--json', '--project', project, 'verify', '--env', 'ci', '--tag', 'portable'], {
    env: { BB_BASE_URL: fixture.url },
  });
  assert.equal(result.data.failed, 0, JSON.stringify(result));
  assert.equal(result.data.passed, 2);
  assert.equal(result.data.matrix.filter(item => item.status === 'skipped').length, 2);
  assert.ok(result.data.matrix.every(item => item.status !== 'incompatible'));
  assert.equal(hashTree(path.join(project, 'cases')), beforeCases);
  assert.equal(hashTree(path.join(project, 'catalog')), beforeCatalog);
  assert.ok(fs.existsSync(path.join(project, 'reports', result.data.run_id, 'report.json')));
});
