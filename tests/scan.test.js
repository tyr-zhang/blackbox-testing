import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bb, tempDir, ROOT, readYamlFile, writeJson } from './helpers.js';
import { computeConfidence } from '../scripts/lib/graph/confidence.js';

const DEMO = path.join(ROOT, 'fixtures', 'demo-service');

function newProject() {
  const project = tempDir('bb-scan-project-');
  const result = bb(['init', project, '--json'], { cwd: ROOT });
  assert.equal(result.ok, true, JSON.stringify(result));
  return project;
}

function newRepo() {
  const repo = tempDir('bb-scan-sut-');
  fs.cpSync(DEMO, repo, { recursive: true });
  return repo;
}

function scan(project, repo, extra = []) {
  return bb(['--project', project, 'scan', '--repo', repo, '--json', ...extra], { cwd: ROOT });
}

function entries(project) {
  return readYamlFile(path.join(project, 'catalog', 'entries.yaml')) ?? [];
}

function evidence(project) {
  return readYamlFile(path.join(project, 'evidence', 'entry-evidence.yaml')) ?? [];
}

function byIdentity(list, identity) {
  return list.find(item => item.identity === identity || item.route?.path === identity);
}

test('scan discovers HTTP + Kafka entries and isolates evidence from the catalog', () => {
  const project = newProject();
  const repo = newRepo();
  const result = scan(project, repo, ['--explain']);
  assert.equal(result.ok, true, JSON.stringify(result));
  const catalog = entries(project);
  const proof = evidence(project);

  assert.ok(byIdentity(catalog, 'POST /v1/orders'), 'POST /v1/orders missing');
  assert.ok(byIdentity(catalog, '/v1/orders/{id}'), 'GET /v1/orders/{id} missing');
  assert.ok(byIdentity(catalog, 'kafka:order.created'), 'kafka listener missing');
  assert.equal(byIdentity(catalog, 'kafka:order.created').route.broker, 'kafka');
  assert.equal(byIdentity(catalog, 'kafka:order.created').route.topic, 'order.created');

  const post = byIdentity(catalog, 'POST /v1/orders');
  assert.deepEqual(Object.keys(post.contract.request.fields).sort(), ['qty', 'sku']);
  assert.ok(post.contract.request.fields.qty.constraints.includes('min=1'));
  assert.ok(post.contract.response.success.includes(201));
  assert.ok(post.contract.response.errors.includes(400));
  assert.equal(post.status, 'active');

  const postEvidence = proof.find(record => record.entry_id === post.id);
  assert.match(postEvidence.source.file, /OrderController\.java/);
  assert.equal(typeof postEvidence.source.line, 'number');
  assert.ok(postEvidence.evidence.some(item => item.rule === 'spring-requestmapping'));
  assert.ok(postEvidence.evidence.some(item => item.rule === 'openapi-path-match'));

  for (const entry of catalog) {
    for (const forbidden of ['source', 'graph_node', 'commit', 'line', 'file', 'symbol']) {
      assert.equal(Object.hasOwn(entry, forbidden), false, `${forbidden} leaked into catalog`);
    }
  }
  assert.equal(result.data.explain.backend, 'builtin');
  assert.ok(result.data.explain.files_scanned > 0);
  assert.ok(result.data.explain.signal_breakdown.length >= 3);
});

test('confidence formula and thresholds are exact', () => {
  assert.equal(computeConfidence({ graph: 1, annotation: 1, contract: 1, runtime: 0 }), 0.9);
  assert.equal(computeConfidence({ graph: 1, annotation: 1 }), 0.7);
  assert.equal(computeConfidence({ graph: 1, contract: 1 }), 0.65);
  assert.equal(computeConfidence({ runtime: 1 }), 0.1);
  const project = newProject();
  const result = scan(project, newRepo());
  const kafka = byIdentity(entries(project), 'kafka:order.created');
  assert.equal(kafka.status, 'review-needed');
  assert.equal(result.data.confidence_histogram.review >= 1, true);
});

test('entry IDs remain stable across formatting and method reordering', () => {
  const project = newProject();
  const repo = newRepo();
  scan(project, repo);
  const before = entries(project).map(entry => entry.id).sort();

  const controller = path.join(repo, 'src', 'OrderController.java');
  const original = fs.readFileSync(controller, 'utf8');
  // Move the list handler above the get handler and reformat annotations/comments.
  const shuffled = original
    .replace(/@GetMapping\("\/\{id\}"\)[\s\S]*?\n    }\n/, '')
    + '\n    // formatting only\n    @GetMapping("/{id}")\n    public OrderDTO get(@PathVariable String id) { return orderService.find(id); }\n}\n';
  fs.writeFileSync(controller, shuffled.replace(/\n\n\n/g, '\n\n'));

  scan(project, repo, ['--incremental', '--force']);
  const after = entries(project).map(entry => entry.id).sort();
  assert.deepEqual(after, before);
});

test('incremental implementation-only change leaves case files untouched', () => {
  const project = newProject();
  const repo = newRepo();
  const first = scan(project, repo);
  const post = byIdentity(entries(project), 'POST /v1/orders');
  const caseFile = path.join(project, 'cases', 'api', 'TC-API-0001.yaml');
  fs.mkdirSync(path.dirname(caseFile), { recursive: true });
  fs.writeFileSync(caseFile, 'id: TC-API-0001\nentry_id: ' + post.id + '\ntitle: untouched\n');
  const before = fs.readFileSync(caseFile, 'utf8');

  const controller = path.join(repo, 'src', 'OrderController.java');
  fs.writeFileSync(controller, fs.readFileSync(controller, 'utf8').replace('public class OrderController', 'public class OrderController // implementation-only rename\n'));

  const second = scan(project, repo, ['--incremental', '--diff', '--force']);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.ok(second.data.implementation_only.includes(post.id));
  assert.ok(!second.data.contract_changed.includes(post.id));
  assert.equal(fs.readFileSync(caseFile, 'utf8'), before);
  assert.match(second.data.diff_text, /implementation-only/);
  assert.equal(first.data.added.length > 0, true);
});

test('scan --adopt accepts and rejects handoff candidates', () => {
  const project = newProject();
  const repo = newRepo();
  const handoff = path.join(tempDir('bb-handoff-'), 'candidates.json');
  writeJson(handoff, {
    schema: 'bb.handoff.entries/v1',
    repo,
    candidates: [
      {
        kind: 'api', identity: 'POST /v1/refunds', confidence: 0.92, decision: 'accept',
        entry: {
          kind: 'api', transport: 'http', identity: 'POST /v1/refunds', contract_version: 'v1',
          route: { method: 'POST', path: '/v1/refunds' }, status: 'draft',
          source: { file: 'vendor/SecretImpl.java', line: 9 }, graph_node: 'gn_secret',
        },
        evidence: [{ rule: 'ai-candidate', at: 'vendor/SecretImpl.java:9' }],
      },
      {
        kind: 'api', identity: 'POST /v1/rejected', confidence: 0.4, decision: 'reject',
        entry: { kind: 'api', transport: 'http', identity: 'POST /v1/rejected', contract_version: 'v1', route: { method: 'POST', path: '/v1/rejected' }, status: 'draft' },
        evidence: [],
      },
    ],
  });
  const result = scan(project, repo, ['--adopt', handoff]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.adopted.accept, 1);
  assert.equal(result.data.adopted.reject, 1);
  const catalog = entries(project);
  const adopted = byIdentity(catalog, 'POST /v1/refunds');
  assert.ok(adopted);
  assert.equal(adopted.status, 'active');
  assert.equal(Object.hasOwn(adopted, 'source'), false);
  assert.equal(Object.hasOwn(adopted, 'graph_node'), false);
  assert.equal(byIdentity(catalog, 'POST /v1/rejected'), undefined);
  const proof = evidence(project).find(record => record.entry_id === adopted.id);
  assert.equal(proof.evidence[0].rule, 'ai-candidate');
});

test('scan --diff reports added, removed and contract-changed entries', () => {
  const project = newProject();
  const repo = newRepo();
  const first = scan(project, repo);
  assert.ok(first.data.added.length > 0);
  const grpc = entries(project).find(entry => entry.kind === 'grpc');
  assert.ok(grpc);

  fs.rmSync(path.join(repo, 'orders.proto'));
  const openapiFile = path.join(repo, 'openapi.yaml');
  fs.writeFileSync(openapiFile, fs.readFileSync(openapiFile, 'utf8').replace('maximum: 999', 'maximum: 100'));
  const second = scan(project, repo, ['--diff']);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(second.data.added, []);
  assert.ok(second.data.removed.includes(grpc.id));
  assert.ok(second.data.contract_changed.some(id => id.startsWith('entry:api:post-v1-orders')));
  assert.match(second.data.diff_text, /contract changed/);
});

test('scan refuses a repo that overlaps the test project (SUT stays read-only)', () => {
  const project = newProject();
  const repo = newRepo();
  const before = fs.readdirSync(repo).sort();
  const inside = bb(['--project', project, 'scan', '--repo', project, '--json'], { cwd: ROOT, expectFail: true });
  assert.equal(inside.status, 2);
  assert.match(inside.stderr, /E_UNSAFE/);
  const nested = path.join(project, 'sut-copy');
  fs.cpSync(repo, nested, { recursive: true });
  const overlapping = bb(['--project', project, 'scan', '--repo', nested, '--json'], { cwd: ROOT, expectFail: true });
  assert.equal(overlapping.status, 2);
  assert.match(overlapping.stderr, /E_UNSAFE/);
  assert.deepEqual(fs.readdirSync(repo).sort(), before);
});
