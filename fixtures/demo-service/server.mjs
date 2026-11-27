import http from 'node:http';

export function createOrdersApp({ flavor = 'legacy' } = {}) {
  const orders = new Map();
  const messages = [];
  const dlq = [];
  let seq = 0;
  let lastRun = null;

  function publish(topic, body, headers = {}, key = '') {
    const record = { seq: ++seq, topic, key, body, headers: { ...headers } };
    messages.push(record);
    return record;
  }

  function json(res, status, payload, extra = {}) {
    const text = JSON.stringify(payload);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'x-bb-flavor': flavor, ...extra });
    res.end(text);
  }

  function readBody(req) {
    return new Promise(resolve => {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
        catch { resolve({}); }
      });
    });
  }

  async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;

    if (path === '/healthz') return json(res, 200, { status: 'UP', flavor });

    if (path === '/v1/orders' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.sku || String(body.sku).trim() === '') return json(res, 400, { code: 'INVALID_SKU' });
      if (!Number.isInteger(body.qty) || body.qty < 1 || body.qty > 999) return json(res, 400, { code: 'INVALID_QTY' });
      const id = `ord-${++seq}`;
      const order = { id, sku: body.sku, qty: body.qty, status: 'created' };
      orders.set(id, order);
      publish('order.created', { orderId: id, sku: body.sku, qty: body.qty }, { 'bb-correlation': req.headers['bb-correlation'] ?? '' }, id);
      return json(res, 201, order);
    }

    if (path === '/v1/orders' && req.method === 'GET') {
      return json(res, 200, { items: [...orders.values()], total: orders.size });
    }

    const orderMatch = path.match(/^\/v1\/orders\/([^/]+)$/);
    if (orderMatch && req.method === 'GET') {
      const order = orders.get(orderMatch[1]);
      return order ? json(res, 200, order) : json(res, 404, { code: 'NOT_FOUND' });
    }

    if (path === '/graphql' && req.method === 'POST') {
      const body = await readBody(req);
      if (String(body.query ?? '').includes('orders')) return json(res, 200, { data: { orders: [...orders.values()] } });
      return json(res, 200, { data: {}, errors: [{ message: 'Unknown query' }] });
    }

    if (path === '/v1/tasks/rebuild' && req.method === 'POST') {
      lastRun = new Date().toISOString();
      return json(res, 202, { queued: true, at: lastRun });
    }
    if (path === '/v1/tasks/last-run' && req.method === 'GET') {
      return json(res, 200, { at: lastRun, count: orders.size });
    }

    if (path === '/_bb/message/publish' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, { seq: publish(body.topic ?? 'unknown', body.body ?? {}, body.headers ?? {}, body.key ?? '').seq });
    }
    if (path === '/_bb/message/consume' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since') ?? 0);
      const topic = url.searchParams.get('topic');
      return json(res, 200, { messages: messages.filter(m => m.seq > since && (!topic || m.topic === topic)) });
    }
    if (path === '/_bb/message/dlq' && req.method === 'GET') {
      return json(res, 200, { messages: dlq });
    }
    if (path === '/_bb/message/fail' && req.method === 'POST') {
      const msg = messages.shift();
      if (msg) dlq.push(msg);
      return json(res, 200, { moved: Boolean(msg) });
    }

    return json(res, 404, { code: 'NOT_FOUND' });
  }

  return { handler, orders, messages, dlq, publish };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const app = createOrdersApp({ flavor: process.env.BB_FLAVOR ?? 'legacy' });
  const port = Number(process.env.PORT ?? 0);
  const server = http.createServer(app.handler);
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write(`${JSON.stringify({ port: server.address().port })}\n`);
  });
}
