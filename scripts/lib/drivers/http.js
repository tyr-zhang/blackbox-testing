// HTTP driver (node fetch): headers, query, cookies, JSON/text bodies, status.
import { InfrastructureError, joinUrl, toHeaders, parseBody, responseError, timeoutSignal } from './sdk.js';

export function create(dc = {}) {
  const target = dc.env?.target ?? {};
  const timeout = Number(dc.run?.timeout_ms ?? 10000);

  function buildUrl(base, path, query) {
    const url = new URL(joinUrl(base, path ?? '/'));
    for (const [key, value] of Object.entries(query ?? {})) {
      if (Array.isArray(value)) value.forEach(v => url.searchParams.append(key, String(v)));
      else if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const headers = toHeaders(request.headers);
    if (dc.run?.correlation_id && !Object.keys(headers).some(k => k.toLowerCase() === 'bb-correlation')) {
      headers['bb-correlation'] = String(dc.run.correlation_id);
    }
    const cookies = request.cookies;
    if (cookies && Object.keys(cookies).length) {
      headers.cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    }
    let body = request.body;
    if (body !== undefined && body !== null && typeof body === 'object') {
      if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const url = buildUrl(request.url ? undefined : (target.base_url ?? ''), request.url ?? request.path ?? '/', request.query);
    return {
      protocol: 'http',
      method: String(request.method ?? 'GET').toUpperCase(),
      url, headers, body,
      timeout_ms: Number(request.timeout_ms ?? timeout),
      redirect: request.redirect ?? 'follow',
    };
  }

  async function send(prepared) {
    const result = { ...prepared };
    try {
      const response = await fetch(prepared.url, {
        method: prepared.method,
        headers: prepared.headers,
        body: ['GET', 'HEAD'].includes(prepared.method) ? undefined : prepared.body,
        redirect: prepared.redirect,
        signal: timeoutSignal(prepared.timeout_ms),
      });
      const parsed = await parseBody(response);
      Object.assign(result, parsed);
      const infra = responseError(response);
      if (infra) throw infra;
      return result;
    } catch (err) {
      if (err instanceof InfrastructureError) throw err;
      throw new InfrastructureError(`HTTP request failed: ${err?.code ?? err?.name ?? err?.message}`, { kind: 'http', cause: err?.message });
    }
  }

  async function observe(spec = {}) {
    const method = String(spec.method ?? 'GET').toUpperCase();
    const url = buildUrl(target.base_url ?? '', spec.url ?? spec.path ?? '/', spec.query);
    const response = await fetch(url, {
      method,
      headers: toHeaders(spec.headers),
      signal: timeoutSignal(spec.timeout_ms ?? timeout),
    });
    return parseBody(response);
  }

  async function cleanup() { /* no persistent HTTP state */ }

  return { prepare, send, observe, cleanup, buildUrl };
}
