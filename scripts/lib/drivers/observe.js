// Observe driver: public read-only HTTP APIs first. Direct DB reads are
// permitted only for an explicitly configured read-only view and SELECT.
import { InfrastructureError } from './sdk.js';
import { Database } from '../deps.js';
import { create as createHttp } from './http.js';

export function create(dc = {}) {
  const target = dc.env?.target ?? {};
  const http = createHttp(dc);
  const dbConfig = target.observe_db;

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const method = String(request.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') throw new Error(`observe driver is read-only, got ${method}`);
    return {
      protocol: 'observe',
      method,
      url: request.url ?? request.path ?? '/',
      query: request.query ?? {},
      headers: request.headers ?? {},
      timeout_ms: Number(request.timeout_ms ?? dc.run?.timeout_ms ?? 10000),
    };
  }

  async function send(prepared) {
    const response = await http.observe({ ...prepared, path: prepared.url });
    return { ...response, protocol: 'observe', text: response.text, json: response.json };
  }

  async function observe(spec = {}) {
    if (spec.view && dbConfig?.read_only === true) {
      const sql = dbConfig.queries?.[spec.view];
      if (typeof sql !== 'string' || !/^\s*SELECT\b/i.test(sql)) {
        throw new Error(`observe view ${spec.view} is not an configured read-only SELECT query`);
      }
      try {
        const db = new (Database())(String(dbConfig.file), { readonly: true, fileMustExist: true });
        const rows = db.prepare(sql).all(...(spec.params ?? []));
        db.close();
        return { rows, count: rows.length, json: rows };
      } catch (err) {
        throw new InfrastructureError(`Read-only observe view failed: ${err?.message}`, { kind: 'db' });
      }
    }
    if (spec.view && dbConfig?.read_only !== true) {
      throw new Error('Direct DB observation requires target.observe_db.read_only: true');
    }
    return http.observe({ ...spec, path: spec.url ?? spec.path ?? '/' });
  }

  async function cleanup() { await http.cleanup(); }

  return { prepare, send, observe, cleanup };
}
