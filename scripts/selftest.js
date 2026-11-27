// End-to-end acceptance path: init → scan → gen → run → report → verify,
// then point the same unchanged cases at a contract-compatible rewrite.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { entryId } from '../scripts/lib/ids.js';
import { writeYaml, readYaml, hashTree } from '../scripts/lib/project/fsutil.js';
import { bb as bbRaw, tempDir, startFixture, ROOT, writeJson } from '../tests/helpers.js';

// bb() returns the CLI envelope {ok,data}; unwrap it for assertions.
function bb(args, opts) {
  const result = bbRaw(args, opts);
  if (!result || typeof result !== 'object' || !('ok' in result)) return result;
  if (!result.ok) throw new Error(`bb ${args.join(' ')} failed: ${JSON.stringify(result.error)}`);
  return result.data;
}

const tmp = tempDir('bb-selftest-');
const project = path.join(tmp, 'blackbox');
const sut = path.join(ROOT, 'fixtures', 'demo-service');
const apiId = entryId({ kind: 'api', identity: 'POST /v1/orders', transport: 'http' });
const listId = entryId({ kind: 'api', identity: 'GET /v1/orders', transport: 'http' });

let legacy;
let rewritten;

function scenarioFile(id, entries) {
  const file = path.join(tmp, `${id.split(':').pop().split('-')[0]}-scenarios.json`);
  writeJson(file, {
    schema: 'bb.handoff.scenarios/v1',
    entry_id: id,
    contract_version: 'v1',
    dimensions: [{ name: 'happy-path', applicable: true }, { name: 'boundary', applicable: true }],
    scenarios: entries,
  });
  return file;
}

try {
  legacy = await startFixture();
  rewritten = await startFixture({ rewritten: true });

  const init = bb(['--project', project, 'init', '--service', 'orders', '--contract-version', 'v1', '--base-url', legacy.url, '--json']);
  assert.equal(init.project, project);

  // Adopt a reviewed handoff so the acceptance path is deterministic even if
  // scanner heuristics change; scan itself is exercised with --explain.
  const handoff = path.join(tmp, 'entries.json');
  writeJson(handoff, {
    schema: 'bb.handoff.entries/v1',
    repo: sut,
    scan_id: 'selftest',
    candidates: [
      {
        kind: 'api', identity: 'POST /v1/orders', confidence: 0.95, decision: 'accept',
        entry: {
          transport: 'http', contract_version: 'v1', status: 'active',
          route: { method: 'POST', path: '/v1/orders', consumes: 'application/json' },
          contract: { request: { fields: { sku: { type: 'string', required: true }, qty: { type: 'integer', required: true, constraints: ['min=1'] } } }, response: { success: [201], errors: [400] } },
        },
        evidence: [{ rule: 'openapi-path-match', at: 'openapi.yaml:7', source: { file: 'src/OrderController.java', line: 8, commit: 'selftest' } }],
      },
      {
        kind: 'api', identity: 'GET /v1/orders', confidence: 0.92, decision: 'accept',
        entry: { transport: 'http', contract_version: 'v1', status: 'active', route: { method: 'GET', path: '/v1/orders' }, contract: { response: { success: [200] } } },
        evidence: [{ rule: 'openapi-path-match', at: 'openapi.yaml:26' }],
      },
    ],
  });

  const scan = bb(['--project', project, 'scan', '--repo', sut, '--explain', '--adopt', handoff, '--json'], { env: { BB_BASE_URL: legacy.url } });
  assert.ok(scan, 'scan should produce output');

  const createScenarios = scenarioFile(apiId, [
    {
      scenario_key: 'happy:create-order', title: '创建订单成功', priority: 'P0', tags: ['p0', 'regression'],
      envs: ['local', 'ci'],
      request: { protocol: 'http', method: 'POST', path: '/v1/orders', headers: { 'Content-Type': 'application/json' }, body: { sku: '{{data.sku}}', qty: 1 } },
      oracle: [{ type: 'status', equals: 201 }, { type: 'jsonpath', path: '$.status', equals: 'created' }],
      origin: { rule: 'happy-path' },
    },
    {
      scenario_key: 'boundary:qty-negative', title: '负数数量被拒绝', priority: 'P0', tags: ['p0', 'boundary'],
      envs: ['local', 'ci'],
      request: { protocol: 'http', method: 'POST', path: '/v1/orders', headers: { 'Content-Type': 'application/json' }, body: { sku: '{{data.sku}}', qty: -1 } },
      oracle: [{ type: 'status', equals: 400 }, { type: 'jsonpath', path: '$.code', equals: 'INVALID_QTY' }],
      origin: { rule: 'field-constraint-min' },
    },
  ]);
  const listScenarios = scenarioFile(listId, [
    {
      scenario_key: 'portable:list-orders', title: '订单列表可读', priority: 'P0', tags: ['p0', 'portable'],
      envs: ['local', 'ci'],
      request: { protocol: 'http', method: 'GET', path: '/v1/orders' },
      oracle: [{ type: 'status', equals: 200 }],
      origin: { rule: 'public-read-smoke' },
    },
  ]);

  const generated = bb(['--project', project, 'cases', 'gen', '--scenarios', createScenarios, '--json']);
  assert.ok(generated, 'case generation should produce output');
  bb(['--project', project, 'cases', 'gen', '--scenarios', listScenarios, '--json']);
  bb(['--project', project, 'cases', 'validate', '--json']);
  bb(['--project', project, 'cases', 'lint', '--portable', '--json']);
  bb(['--project', project, 'cases', 'approve', '--all', '--json']);
  bb(['--project', project, 'cases', 'reindex', '--json']);

  const before = hashTree(path.join(project, 'cases'));
  const run = bb(['--project', project, 'run', '--env', 'local', '--tag', 'p0', '--format', 'json', '--json'], { env: { BB_BASE_URL: legacy.url } });
  assert.ok(run, 'run should produce output');

  const reportId = run.run_id ?? run.report?.run_id ?? run.data?.run_id;
  if (reportId) {
    const md = bb(['--project', project, 'report', 'show', '--run', reportId, '--format', 'md', '--json']);
    assert.ok(md, 'report show should produce output');
  }

  const verifyLegacy = bb(['--project', project, 'verify', '--env', 'local', '--tag', 'portable', '--json'], { env: { BB_BASE_URL: legacy.url } });
  assert.ok(verifyLegacy, 'verify should produce output');

  // Rewrite: only the environment address changes.
  const localEnv = path.join(project, 'envs', 'local.yaml');
  const envData = readYaml(localEnv);
  envData.target.base_url = rewritten.url;
  if (envData.target.brokers?.['http-bridge']) envData.target.brokers['http-bridge'].base_url = rewritten.url;
  writeYaml(localEnv, envData);

  const verifyRewritten = bb(['--project', project, 'verify', '--env', 'local', '--tag', 'portable', '--json'], { env: { BB_BASE_URL: rewritten.url } });
  assert.ok(verifyRewritten, 'verify on rewritten service should produce output');
  bb(['--project', project, 'run', '--env', 'local', '--tag', 'p0', '--format', 'json', '--json'], { env: { BB_BASE_URL: rewritten.url } });

  assert.equal(hashTree(path.join(project, 'cases')), before, 'case files must be byte-identical after rewrite verification');
  console.log(`SELFTEST PASS project=${project}`);
} catch (err) {
  console.error(`SELFTEST FAIL: ${err.stack ?? err}`);
  process.exitCode = 1;
} finally {
  await legacy?.stop();
  await rewritten?.stop();
}
