// Common driver interface: prepare -> send -> observe -> cleanup.
// Drivers never read business source; all targets come from the environment.
export class InfrastructureError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'InfrastructureError';
    this.retryable = true;
    Object.assign(this, detail);
  }
}

export class AssertionFailure extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'AssertionFailure';
    this.retryable = false;
    Object.assign(this, detail);
  }
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ENOTFOUND', 'EHOSTUNREACH',
  'ENETUNREACH', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET', 'AbortError', 'TimeoutError', 'E_BROKER_TIMEOUT',
]);

export function isInfrastructureError(err) {
  if (!err) return false;
  if (err instanceof InfrastructureError || err.retryable === true) return true;
  if (err.retryable === false) return false;
  if (NETWORK_CODES.has(err.code) || NETWORK_CODES.has(err.name)) return true;
  if (/fetch failed|network|socket hang up|ECONNREFUSED|ETIMEDOUT|broker timeout/i.test(err.message ?? '')) return true;
  if (err.status === 502 || err.status === 503 || err.status === 504) return true;
  return false;
}

export async function withDeadline(promise, timeoutMs, label = 'operation') {
  const ms = Math.max(1, Number(timeoutMs) || 30000);
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new InfrastructureError(`${label} timed out after ${ms}ms`, { kind: 'timeout' })), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function timeoutSignal(timeoutMs) {
  try { return AbortSignal.timeout(Math.max(1, Number(timeoutMs) || 30000)); } catch { return undefined; }
}

export function joinUrl(base, pathOrUrl) {
  const target = String(pathOrUrl ?? '').trim();
  if (/^https?:\/\//i.test(target)) return target;
  const root = String(base ?? '').replace(/\/$/, '');
  return `${root}${target.startsWith('/') ? '' : '/'}${target}`;
}

export function toHeaders(value = {}) {
  return Object.fromEntries(Object.entries(value ?? {}).map(([k, v]) => [String(k), String(v)]));
}

export async function parseBody(response) {
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
  return { status: response.status, headers: Object.fromEntries(response.headers), text, json };
}

export function responseError(response) {
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return new InfrastructureError(`HTTP ${response.status} from target`, { kind: 'http', status: response.status });
  }
  return null;
}

const MODULES = {
  http: './http.js', grpc: './grpc.js', graphql: './graphql.js',
  websocket: './websocket.js', message: './message.js', observe: './observe.js',
  schedule: './schedule.js', cli: './cli.js',
};

export async function createDriver(protocol, dc) {
  const key = String(protocol ?? 'http');
  const module = MODULES[key];
  if (!module) throw new Error(`Unknown driver protocol: ${key}`);
  const loaded = await import(module);
  const driver = loaded.create(dc);
  return { protocol: key, ...driver };
}
