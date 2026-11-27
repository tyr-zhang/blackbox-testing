// Contract-compatible alternative implementation used by the rewrite acceptance test.
// Same public contract as server.mjs, deliberately different internals and response construction.
import http from 'node:http';

export function createRewrittenApp() {
  const store = [];            // array instead of Map
  const bus = [];
  const dead = [];
  let next = 0;

  const send = (res, code, obj) => {
    const payload = JSON.stringify(obj);
    res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), 'x-bb-flavor': 'rewritten' });
    res.end(payload);
  };

  return async function handler(req, res) {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    const raw = await new Promise(done => {
      const parts = [];
      req.on('data', c => parts.push(c));
      req.on('end', () => { try { done(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch { done({}); } });
    });

    if (p === '/healthz') return send(res, 200, { status: 'UP', flavor: 'rewritten' });

    if (p === '/v1/orders' && req.method === 'POST') {
      if (!Number.isInteger(raw.qty) || raw.qty < 1 || raw.qty > 999) return send(res, 400, { code: 'INVALID_QTY' });
      if (!raw.sku || !String(raw.sku).trim()) return send(res, 400, { code: 'INVALID_SKU' });
      const record = Object.assign({}, { id: `ord-${++next}`, sku: raw.sku, qty: raw.qty, status: 'created' });
      store.push(record);
      bus.push({ seq: next, topic: 'order.created', key: record.id, body: { orderId: record.id, sku: record.sku, qty: record.qty }, headers: { 'bb-correlation': req.headers['bb-correlation'] ?? '' } });
      return send(res, 201, record);
    }

    if (p === '/v1/orders' && req.method === 'GET') return send(res, 200, { total: store.length, items: store.slice() });

    const found = p.match(/^\/v1\/orders\/(.+)$/);
    if (found && req.method === 'GET') {
      const hit = store.find(o => o.id === found[1]);
      return hit ? send(res, 200, hit) : send(res, 404, { code: 'NOT_FOUND' });
    }

    if (p === '/graphql' && req.method === 'POST') {
      return send(res, 200, String(raw.query ?? '').includes('orders') ? { data: { orders: store } } : { data: {}, errors: [{ message: 'Unknown query' }] });
    }
    if (p === '/v1/tasks/rebuild' && req.method === 'POST') return send(res, 202, { queued: true, at: new Date().toISOString() });
    if (p === '/v1/tasks/last-run' && req.method === 'GET') return send(res, 200, { at: null, count: store.length });

    if (p === '/_bb/message/publish' && req.method === 'POST') {
      bus.push({ seq: ++next, topic: raw.topic ?? 'unknown', key: raw.key ?? '', body: raw.body ?? {}, headers: raw.headers ?? {} });
      return send(res, 200, { seq: next });
    }
    if (p === '/_bb/message/consume' && req.method === 'GET') {
      const since = Number(u.searchParams.get('since') ?? 0);
      const topic = u.searchParams.get('topic');
      return send(res, 200, { messages: bus.filter(m => m.seq > since && (!topic || m.topic === topic)) });
    }
    if (p === '/_bb/message/dlq' && req.method === 'GET') return send(res, 200, { messages: dead });
    if (p === '/_bb/message/fail' && req.method === 'POST') {
      const msg = bus.shift();
      if (msg) dead.push(msg);
      return send(res, 200, { moved: Boolean(msg) });
    }
    return send(res, 404, { code: 'NOT_FOUND' });
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const handler = createRewrittenApp();
  const server = http.createServer(handler);
  server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
    process.stdout.write(`${JSON.stringify({ port: server.address().port })}\n`);
  });
}
