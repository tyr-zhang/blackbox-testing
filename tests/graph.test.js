import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bb, tempDir, ROOT, readYamlFile } from './helpers.js';

const DEMO = path.join(ROOT, 'fixtures', 'demo-service');
const GOLDEN = path.join(ROOT, 'fixtures', 'golden-repo');

function newProject() {
  const project = tempDir('bb-graph-project-');
  const result = bb(['init', project, '--json'], { cwd: ROOT });
  assert.equal(result.ok, true, JSON.stringify(result));
  return project;
}

function index(project, repo, extra = []) {
  return bb(['--project', project, 'graph', 'index', '--repo', repo, '--json', ...extra], { cwd: ROOT });
}

function snapshot(project) {
  return JSON.parse(fs.readFileSync(path.join(project, 'evidence', 'graph-snapshot.json'), 'utf8'));
}

test('graph index writes a graph snapshot with stable node/edge kinds', () => {
  const project = newProject();
  const result = index(project, DEMO);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.backend, 'builtin');
  assert.ok(result.data.files_scanned > 0);
  assert.ok(result.data.nodes > 0);
  assert.ok(result.data.edges > 0);
  assert.ok(result.data.confidence_distribution);

  const snap = snapshot(project);
  const kinds = new Set(snap.nodes.map(node => node.kind));
  for (const kind of ['EntryNode', 'HandlerNode', 'SchemaNode']) assert.ok(kinds.has(kind), `missing ${kind}`);
  const edgeTypes = new Set(snap.edges.map(edge => edge.type));
  for (const type of ['HANDLED_BY', 'DESCRIBES', 'USES_CONTRACT']) assert.ok(edgeTypes.has(type), `missing ${type}`);
  const entry = snap.nodes.find(node => node.kind === 'EntryNode' && node.identity === 'POST /v1/orders' && /OrderController\.java/.test(node.source?.file ?? ''));
  assert.match(entry.source.file, /OrderController\.java/);
  assert.match(entry.id, /^gn_[0-9a-f]{12}$/);
});

test('graph query/neighbors/refs/search/signature are read-only', () => {
  const project = newProject();
  index(project, DEMO);
  bb(['--project', project, 'scan', '--repo', DEMO, '--json'], { cwd: ROOT });
  const before = fs.statSync(path.join(project, 'evidence', 'graph-snapshot.json')).mtimeMs;

  const query = bb(['--project', project, 'graph', 'query', '--kind', 'EntryNode', '--label', 'orders', '--json'], { cwd: ROOT });
  assert.ok(query.data.count > 0, JSON.stringify(query));
  const node = query.data.nodes.find(n => n.identity === 'POST /v1/orders');
  assert.ok(node);

  const neighbors = bb(['--project', project, 'graph', 'neighbors', '--id', node.id, '--dir', 'out', '--json'], { cwd: ROOT });
  assert.ok(neighbors.data.edges.some(edge => edge.type === 'HANDLED_BY'));

  const refs = bb(['--project', project, 'graph', 'refs', '--symbol', 'create', '--json'], { cwd: ROOT });
  assert.ok(refs.data.count > 0);

  const search = bb(['--project', project, 'graph', 'search', 'orders', '--json'], { cwd: ROOT });
  assert.ok(search.data.count > 0);

  const catalog = readYamlFile(path.join(project, 'catalog', 'entries.yaml')) ?? [];
  const entry = catalog.find(e => e.identity === 'POST /v1/orders');
  const signature = bb(['--project', project, 'graph', 'signature', '--entry', entry.id, '--json'], { cwd: ROOT });
  assert.equal(signature.data.source, 'catalog');
  assert.equal(signature.data.signature, entry.signature);
  assert.equal(fs.statSync(path.join(project, 'evidence', 'graph-snapshot.json')).mtimeMs, before);
});

test('graph index caches by commit/config hash and --force rebuilds', () => {
  const project = newProject();
  const first = index(project, DEMO);
  const second = index(project, DEMO);
  assert.equal(first.data.cached, false);
  assert.equal(second.data.cached, true);
  const forced = index(project, DEMO, ['--force']);
  assert.equal(forced.data.cached, false);
});

test('graph explain reports backend chain and skip reasons', () => {
  const project = newProject();
  const result = bb(['--project', project, 'graph', 'explain', '--repo', DEMO, '--json'], { cwd: ROOT });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.backend, 'builtin');
  assert.ok(result.data.chain.length >= 2);
  assert.ok(result.data.chain.some(step => step.backend === 'codegraph-cli' && step.skip_reason));
  assert.ok(result.data.chain.some(step => step.backend === 'builtin' && step.available));

  const strict = bb(['--project', project, 'graph', 'explain', '--repo', DEMO, '--backend', 'builtin', '--no-fallback', '--json'], { cwd: ROOT });
  assert.equal(strict.data.chain.length, 1);
  const bad = bb(['--project', project, 'graph', 'explain', '--repo', DEMO, '--backend', 'bogus', '--json'], { cwd: ROOT, expectFail: true });
  assert.equal(bad.status, 4);
  assert.match(bad.stderr, /E_USAGE/);
});

test('built-in rules recall the golden repo across frameworks', () => {
  const project = newProject();
  const result = bb(['--project', project, 'scan', '--repo', GOLDEN, '--json'], { cwd: ROOT });
  assert.equal(result.ok, true, JSON.stringify(result));
  const identities = (readYamlFile(path.join(project, 'catalog', 'entries.yaml')) ?? []).map(entry => entry.identity);
  for (const expected of [
    'POST /api/orders', 'POST /v2/orders', 'POST /v3/orders', 'POST /v4/orders',
    'grpc:OrderService/CreateOrder', 'GRAPHQL Query.orders', 'GRAPHQL Mutation.createOrder',
    'kafka:order.created', 'schedule:reconcileOrders', 'CLI orders-rebuild',
  ]) {
    assert.ok(identities.includes(expected), `golden repo entry missing: ${expected}`);
  }
});
