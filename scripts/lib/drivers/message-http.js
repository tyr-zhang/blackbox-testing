// Message HTTP bridge: publish/consume/DLQ over a service's public HTTP endpoints.
import { joinUrl, toHeaders, parseBody, timeoutSignal, InfrastructureError } from './sdk.js';
import { create as createHttp } from './http.js';

const DEFAULT_ENDPOINTS = {
  publish: '/_bb/message/publish',
  consume: '/_bb/message/consume',
  dlq: '/_bb/message/dlq',
  fail: '/_bb/message/fail',
};

export function create(dc = {}) {
  const http = createHttp(dc);
  const target = dc.env?.target ?? {};
  const broker = target.brokers?.['http-bridge'] ?? {};
  const base = String(broker.base_url ?? target.base_url ?? '').replace(/\/$/, '');
  const endpoints = { ...DEFAULT_ENDPOINTS, ...(broker.endpoints ?? {}) };
  const timeout = Number(dc.run?.timeout_ms ?? 10000);

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const headers = toHeaders(request.headers);
    if (dc.run?.correlation_id && !Object.keys(headers).some(k => k.toLowerCase() === 'bb-correlation')) {
      headers['bb-correlation'] = String(dc.run.correlation_id);
    }
    return {
      protocol: 'message', transport: 'http-bridge',
      action: request.action ?? 'publish',
      topic: request.topic ?? 'default',
      key: request.key ?? '',
      body: request.body ?? {},
      headers,
      query: request.query ?? {},
      timeout_ms: Number(request.timeout_ms ?? timeout),
    };
  }

  async function send(prepared) {
    try {
      if (prepared.action === 'publish') {
        const response = await fetch(joinUrl(base, endpoints.publish), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ topic: prepared.topic, key: prepared.key, body: prepared.body, headers: prepared.headers }),
          signal: timeoutSignal(prepared.timeout_ms),
        });
        const parsed = await parseBody(response);
        return { ...parsed, protocol: 'message', action: 'publish', published: response.ok };
      }
      if (prepared.action === 'fail') {
        const response = await fetch(joinUrl(base, endpoints.fail), { method: 'POST', signal: timeoutSignal(prepared.timeout_ms) });
        const parsed = await parseBody(response);
        return { ...parsed, protocol: 'message', action: 'fail' };
      }
      const observed = await observe({ topic: prepared.topic, key: prepared.key, query: prepared.query });
      return { status: 200, protocol: 'message', action: 'consume', ...observed };
    } catch (err) {
      if (err instanceof InfrastructureError) throw err;
      throw new InfrastructureError(`Message bridge failed: ${err?.code ?? err?.message}`, { kind: 'broker' });
    }
  }

  async function observe(spec = {}) {
    const which = spec.dlq ? 'dlq' : 'consume';
    const url = new URL(joinUrl(base, endpoints[which]));
    const topic = spec.topic ?? '';
    if (topic) url.searchParams.set('topic', topic);
    if (spec.since !== undefined && spec.since !== null) url.searchParams.set('since', String(spec.since));
    for (const [key, value] of Object.entries(spec.query ?? {})) url.searchParams.set(key, String(value));
    const response = await fetch(url.toString(), { signal: timeoutSignal(spec.timeout_ms ?? timeout) });
    const parsed = await parseBody(response);
    let messages = Array.isArray(parsed.json?.messages) ? parsed.json.messages : [];
    if (spec.correlation_id) {
      const wanted = String(spec.correlation_id);
      messages = messages.filter(m => String(m?.headers?.['bb-correlation'] ?? m?.headers?.correlation_id ?? '') === wanted);
    }
    if (spec.key) messages = messages.filter(m => String(m?.key ?? '') === String(spec.key));
    return { ...parsed, messages, count: messages.length, protocol: 'message' };
  }

  async function cleanup() { await http.cleanup(); }

  return { prepare, send, observe, cleanup };
}
