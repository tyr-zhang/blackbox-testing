// GraphQL driver: operation + variables over HTTP POST (public API only).
import { joinUrl } from './sdk.js';
import { create as createHttp } from './http.js';

export function create(dc = {}) {
  const http = createHttp(dc);
  const target = dc.env?.target ?? {};

  function endpoint(request = {}) {
    return request.url ?? target.graphql_url ?? joinUrl(target.base_url ?? '', 'graphql');
  }

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const payload = { query: request.query ?? '' };
    if (request.variables !== undefined) payload.variables = request.variables;
    if (request.operationName ?? request.operation) payload.operationName = request.operationName ?? request.operation;
    const headers = { 'content-type': 'application/json', ...(request.headers ?? {}) };
    if (dc.run?.correlation_id && !Object.keys(headers).some(k => k.toLowerCase() === 'bb-correlation')) {
      headers['bb-correlation'] = String(dc.run.correlation_id);
    }
    return {
      protocol: 'graphql',
      method: 'POST',
      url: endpoint(request),
      headers,
      body: JSON.stringify(payload),
      timeout_ms: Number(request.timeout_ms ?? dc.run?.timeout_ms ?? 10000),
    };
  }

  async function send(prepared) {
    const response = await http.send(prepared);
    return {
      ...response,
      protocol: 'graphql',
      data: response.json?.data,
      errors: response.json?.errors ?? [],
    };
  }

  async function observe(spec = {}) {
    if (spec.query) {
      const prepared = http.prepare({ request: { url: endpoint(), method: 'POST', query: spec.query, variables: spec.variables, headers: spec.headers } });
      const response = await http.send(prepared);
      return { status: response.status, json: response.json, data: response.json?.data, errors: response.json?.errors ?? [] };
    }
    return http.observe(spec);
  }

  async function cleanup() { await http.cleanup(); }

  return { prepare, send, observe, cleanup };
}
