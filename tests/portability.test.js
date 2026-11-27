import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { entryId } from '../scripts/lib/ids.js';
import { assertValid } from '../scripts/lib/schema/registry.js';
import { YAML } from '../scripts/lib/deps.js';

const { tempDir, bb, readYamlFile, writeJson } = await import('./helpers.js');

const ENTRY_ID = entryId({ kind: 'api', identity: 'POST /v1/orders', transport: 'http' });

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
    route: { method: 'POST', path: '/v1/orders' },
    contract: { request: { fields: { sku: { type: 'string' }, qty: { type: 'integer' } } }, response: { fields: { code: { type: 'string' } } } },
    effects: [{ type: 'publish', target: 'order.created', topic: 'order.created' }],
  };
  fs.writeFileSync(path.join(project, 'catalog', 'entries.yaml'), YAML().stringify([entry]));
  const handoff = {
    schema: 'bb.handoff.scenarios/v1',
    entry_id: ENTRY_ID,
    contract_version: 'v1',
    scenarios: [{
      scenario_key: 'happy-path',
      title: 'Create order - happy path',
      request: {
        protocol: 'http', method: 'POST', path: '/v1/orders',
        headers: { Authorization: 'Bearer {{auth.user_token}}' },
        body: { sku: '{{data.sku}}', qty: 1 },
      },
      oracle: [
        { type: 'status', equals: 201 },
        { type: 'no-effect', target: 'order.created', absent: true, within_ms: 1000 },
        { type: 'state', query: 'GET /v1/orders', expect: 'total == 0' },
      ],
      cleanup: [{ type: 'delete-by-id', path: '/v1/orders/{{capture.orderId}}' }],
    }],
  };
  const scenarioFile = path.join(project, 'handoff', 'scenarios.json');
  writeJson(scenarioFile, handoff);
  const generated = bb(['--project', project, 'cases', 'gen', '--scenarios', scenarioFile, '--json']);
  assert.equal(generated.data.counts.generated, 1);
  return { project, id: generated.data.generated[0].id, file: generated.data.generated[0].file };
}

function cli(project, ...args) {
  return bb(['--project', project, ...args, '--json']);
}

function violationDetails(project, ...args) {
  const result = bb(['--project', project, ...args, '--json'], { expectFail: true });
  assert.notEqual(result.status, 0);
  const payload = JSON.parse(result.stderr);
  assert.equal(payload.ok, false);
  return payload.error.details;
}

function put(project, rel, value) {
  const file = path.join(project, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML().stringify(value));
  return rel;
}

test('case schema rejects implementation fields', () => {
  const { project, id, file } = makeProject();
  const valid = readYamlFile(path.join(project, file));
  const bad = { ...valid, id: 'TC-API-INJECT', graph_node: 'gn-42' };
  assert.throws(() => assertValid('case', bad), err => err.code === 'E_SCHEMA');

  put(project, 'cases/api/TC-API-INJECT.yaml', bad);
  const details = violationDetails(project, 'cases', 'validate', '--file', 'cases/api/TC-API-INJECT.yaml');
  assert.ok(details.violations.some(v => v.rule === 'schema' && /graph_node/.test(v.message)));
  assert.equal(id.startsWith('TC-API-'), true);
});

test('lint --portable catches forbidden fields, unresolved paths, oracle targets and missing contract', () => {
  const { project, id, file } = makeProject();
  assert.equal(cli(project, 'cases', 'lint', '--portable').data.count, 0);
  const base = readYamlFile(path.join(project, file));

  const injected = {
    ...base, id: 'TC-API-INJECT',
    graph_node: 'gn-42',
    request: { ...base.request, body: { ...base.request.body, source: { file: 'src/OrderController.java' } } },
  };
  put(project, 'cases/api/TC-API-INJECT.yaml', injected);
  let details = violationDetails(project, 'cases', 'lint', '--portable', '--file', 'cases/api/TC-API-INJECT.yaml');
  assert.ok(details.violations.some(v => v.rule === 'forbidden-field' && /graph_node/.test(v.message)));
  assert.ok(details.violations.some(v => v.rule === 'forbidden-field' && /request.body.source/.test(v.message)));

  const unresolved = {
    ...base, id: 'TC-API-PATH',
    request: { ...base.request, path: '/v1/not-a-route' },
  };
  put(project, 'cases/api/TC-API-PATH.yaml', unresolved);
  details = violationDetails(project, 'cases', 'lint', '--portable', '--file', 'cases/api/TC-API-PATH.yaml');
  assert.ok(details.violations.some(v => v.rule === 'request-path'));

  const missingContract = { ...base, id: 'TC-API-CONTRACT' };
  delete missingContract.depends_on_contract;
  delete missingContract.origin.depends_on_contract;
  put(project, 'cases/api/TC-API-CONTRACT.yaml', missingContract);
  details = violationDetails(project, 'cases', 'lint', '--portable', '--file', 'cases/api/TC-API-CONTRACT.yaml');
  assert.ok(details.violations.some(v => v.rule === 'contract-version'));

  const privateTarget = {
    ...base, id: 'TC-API-TARGET',
    oracle: [{ type: 'no-effect', target: 'orders_internal_table', within_ms: 1000 }],
  };
  put(project, 'cases/api/TC-API-TARGET.yaml', privateTarget);
  details = violationDetails(project, 'cases', 'lint', '--portable', '--file', 'cases/api/TC-API-TARGET.yaml');
  assert.ok(details.violations.some(v => v.rule === 'oracle-target'));
  assert.equal(id.startsWith('TC-'), true);
});

test('custom drivers may only import builtins, drivers/ or the protocol SDK', () => {
  const { project } = makeProject();
  const manifestFile = path.join(project, 'handoff', 'drivers.json');
  writeJson(manifestFile, {
    schema: 'bb.handoff.drivers/v1',
    drivers: [{ path: 'drivers/custom.mjs', protocol: 'http', reason: 'custom auth handshake' }],
  });
  fs.writeFileSync(path.join(project, 'drivers', 'custom.mjs'), "import { OrderController } from '../../../demo/src/OrderController.java';\nexport const name = OrderController;\n");

  let details = violationDetails(project, 'cases', 'lint', '--portable', '--drivers-manifest', 'handoff/drivers.json');
  assert.ok(details.violations.some(v => v.rule === 'driver-import' && /OrderController/.test(v.message)));
  assert.equal(details.count >= 1, true);

  fs.writeFileSync(path.join(project, 'drivers', 'custom.mjs'), "import fs from 'node:fs';\nexport const name = fs;\n");
  assert.equal(cli(project, 'cases', 'lint', '--portable', '--drivers-manifest', 'handoff/drivers.json').data.count, 0);
});

test('validator checks placeholder balance and does not resolve secrets at generation time', async () => {
  const { project, file } = makeProject();
  const { resolvePlaceholders } = await import('../scripts/lib/data/resolver.js');
  const resolved = resolvePlaceholders({ auth: '${BB_TOKEN_USER}', id: '{{run.short_id}}', sku: '{{data.sku}}' }, {
    run: { short_id: 'abc123' }, data: { sku: 'SKU-1' },
  });
  assert.equal(resolved.auth, '${BB_TOKEN_USER}');
  assert.equal(resolved.id, 'abc123');
  assert.equal(resolved.sku, 'SKU-1');

  const base = readYamlFile(path.join(project, file));
  const broken = { ...base, id: 'TC-API-PLACEHOLDER', title: 'broken {{auth.token' };
  put(project, 'cases/api/TC-API-PLACEHOLDER.yaml', broken);
  const details = violationDetails(project, 'cases', 'validate', '--file', 'cases/api/TC-API-PLACEHOLDER.yaml');
  assert.ok(details.violations.some(v => v.rule === 'placeholder'));
});
