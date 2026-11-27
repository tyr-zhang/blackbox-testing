import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { req } from '../scripts/lib/deps.js';
import { startFixture, tempDir } from './helpers.js';
import { createDriver, InfrastructureError } from '../scripts/lib/drivers/sdk.js';
import { evaluateOracles } from '../scripts/lib/drivers/oracle.js';
import { createRunContext, createCaseContext } from '../scripts/lib/runner/isolation.js';
import { withRetries } from '../scripts/lib/runner/retry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function dcFor(fixture, extra = {}) {
  const run = { ...createRunContext('run-p6'), ...createCaseContext(createRunContext('run-p6'), { id: 'TC-P6' }) };
  return {
    project: ROOT, config: {}, run, secrets: [], warn() {},
    env: {
      target: {
        base_url: fixture.url,
        ...extra,
      },
    },
  };
}

async function startGrpcFixture(t) {
  const child = spawn(process.execPath, [path.join(ROOT, 'fixtures', 'demo-service', 'grpc-server.mjs')], {
    cwd: ROOT, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('grpc fixture did not start')), 5000);
    child.stdout.on('data', chunk => {
      for (const line of String(chunk).split('\n')) {
        try { clearTimeout(timer); resolve(JSON.parse(line).port); } catch { /* wait */ }
      }
    });
    child.once('error', reject);
  });
  return `127.0.0.1:${port}`;
}

test('HTTP and GraphQL drivers with status, header, jsonpath and graphql-errors oracles', async t => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const dc = dcFor(fixture);
  const http = await createDriver('http', dc);
  t.after(() => http.cleanup());
  const prepared = http.prepare({ request: { protocol: 'http', method: 'POST', path: '/v1/orders', body: { sku: 'SKU-P6', qty: 3 }, headers: { 'x-test': 'yes' } } });
  const response = await http.send(prepared);
  const checks = await evaluateOracles([
    { type: 'status', equals: 201 },
    { type: 'header', path: 'content-type', contains: 'application/json' },
    { type: 'jsonpath', path: '$.id', contains: 'ord-' },
    { type: 'body-contains', contains: 'created' },
  ], { response, dc });
  assert.equal(checks.checks.length, 4);

  const gql = await createDriver('graphql', dc);
  t.after(() => gql.cleanup());
  const gqlPrepared = gql.prepare({ request: { protocol: 'graphql', query: '{ orders { id } }', variables: {} } });
  const gqlResponse = await gql.send(gqlPrepared);
  assert.equal(gqlResponse.status, 200);
  await evaluateOracles([{ type: 'graphql-errors', absent: true }, { type: 'jsonpath', path: '$.data.orders' }], { response: gqlResponse, dc });
  await assert.rejects(
    evaluateOracles([{ type: 'graphql-errors', absent: true }], { response: { errors: [{ message: 'bad' }] }, dc }),
    /graphql-errors expected absent, got 1/,
  );
});

test('WebSocket frame sequence driver', async t => {
  const { WebSocketServer } = req('ws');
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => wss.close());
  await new Promise(resolve => wss.once('listening', resolve));
  wss.on('connection', socket => socket.on('message', data => socket.send(`echo:${data}`)));
  const port = wss.address().port;
  const dc = dcFor({ url: 'http://127.0.0.1:1' }, { ws_url: `ws://127.0.0.1:${port}` });
  const driver = await createDriver('websocket', dc);
  const prepared = driver.prepare({ request: { protocol: 'websocket', frames: [{ send: 'one' }, { send: 'two' }] } });
  const response = await driver.send(prepared);
  assert.ok(response.frames.includes('echo:one'));
  assert.ok(response.frames.includes('echo:two'));
  await evaluateOracles([{ type: 'frames', contains: 'echo:two' }], { response, dc });
  await driver.cleanup();
});

test('gRPC unary, stream and error-code driver', async t => {
  const address = await startGrpcFixture(t);
  const dc = dcFor({ url: 'http://127.0.0.1:1' }, { grpc: address });
  const driver = await createDriver('grpc', dc);
  t.after(() => driver.cleanup());

  const unary = driver.prepare({ request: { protocol: 'grpc', service: 'orders.Orders', rpc: 'CreateOrder', body: { sku: 'SKU-GRPC', qty: 4 } } });
  assert.equal(unary.protoPath.endsWith('orders.proto'), true);
  const created = await driver.send(unary);
  assert.equal(created.code, 0);
  await evaluateOracles([{ type: 'grpc-code', equals: 'OK' }, { type: 'jsonpath', path: '$.id' }], { response: created, dc });

  const invalid = driver.prepare({ request: { protocol: 'grpc', service: 'orders.Orders', rpc: 'CreateOrder', body: { sku: 'SKU-GRPC', qty: -1 } } });
  const rejected = await driver.send(invalid);
  assert.equal(rejected.code, 3);
  await evaluateOracles([{ type: 'grpc-code', equals: 3 }], { response: rejected, dc });

  const stream = driver.prepare({ request: { protocol: 'grpc', service: 'orders.Orders', rpc: 'StreamOrders', stream: true, body: {} } });
  const streamed = await driver.send(stream);
  assert.ok(streamed.messages.length >= 1);
});

test('message bridge publish, consume, no-publish and dlq oracles', async t => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const dc = dcFor(fixture, { brokers: { 'http-bridge': { base_url: fixture.url } } });
  const driver = await createDriver('message', dc);
  t.after(() => driver.cleanup());
  const prepared = await driver.prepare({ request: { protocol: 'message', action: 'publish', topic: 'p6-topic', body: { value: 1 } } });
  const published = await driver.send(prepared);
  assert.equal(published.published, true);

  const observed = await driver.observe({ topic: 'p6-topic', correlation_id: dc.run.correlation_id });
  assert.equal(observed.count, 1);
  await evaluateOracles([{ type: 'no-publish', within_ms: 100, interval_ms: 20 }], {
    response: {}, dc,
    snapshot: { messages: { count: 0, messages: [] } },
    refresh() {
      return Promise.resolve();
    },
  });
  await assert.rejects(evaluateOracles([{ type: 'no-publish', within_ms: 80, interval_ms: 20 }], {
    response: {}, dc, snapshot: { messages: observed }, refresh() { return Promise.resolve(); },
  }), /no-publish/);

  await driver.send(await driver.prepare({ request: { protocol: 'message', action: 'fail' } }));
  const dlq = await driver.observe({ dlq: true });
  assert.equal(dlq.count, 1);
  await evaluateOracles([{ type: 'dlq', equals: 1 }], { response: {}, dc, snapshot: { dlq } });
});

test('schedule trigger and CLI driver oracles', async t => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const dc = dcFor(fixture, { schedules: { rebuild: { path: '/v1/tasks/rebuild', observe: '/v1/tasks/last-run' } } });
  const schedule = await createDriver('schedule', dc);
  const triggered = await schedule.send(schedule.prepare({ request: { protocol: 'schedule', schedule: 'rebuild' } }));
  assert.equal(triggered.status, 202);
  const state = await schedule.observe({ path: '/v1/tasks/last-run' });
  assert.ok(state.json.at);
  await evaluateOracles([{ type: 'status', equals: 202 }], { response: triggered, dc });
  await schedule.cleanup();

  const cli = await createDriver('cli', dc);
  const response = await cli.send(cli.prepare({
    request: { protocol: 'cli', command: process.execPath, args: ['-e', "process.stdout.write('hello-cli\\n')"] },
  }));
  await evaluateOracles([
    { type: 'exit-code', equals: 0 },
    { type: 'stdout', contains: 'hello-cli' },
    { type: 'stderr', absent: true },
  ], { response, dc });
  await cli.cleanup();
  void tempDir;
});

test('retries are limited to infrastructure errors', async () => {
  let infraCalls = 0;
  await assert.rejects(withRetries(() => { infraCalls++; throw new InfrastructureError('down'); }, { retries: 2, baseDelayMs: 1 }));
  assert.equal(infraCalls, 3);
  let assertCalls = 0;
  await assert.rejects(withRetries(() => { assertCalls++; throw new Error('assertion failed'); }, { retries: 2, baseDelayMs: 1 }));
  assert.equal(assertCalls, 1);
});
