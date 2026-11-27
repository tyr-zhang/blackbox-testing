// Schedule driver: trigger a configured public URL or command, then observe
// the public last-run/status endpoint.
import { joinUrl, timeoutSignal, parseBody } from './sdk.js';
import { runCommand } from '../env/provision.js';

export function create(dc = {}) {
  const target = dc.env?.target ?? {};
  const schedules = target.schedules ?? {};
  const timeout = Number(dc.run?.timeout_ms ?? 10000);

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const name = request.schedule;
    const configured = name ? schedules[name] ?? {} : {};
    return {
      protocol: 'schedule',
      name,
      kind: configured.command ? 'command' : 'http',
      url: request.url ?? configured.url ?? (configured.path ? joinUrl(target.base_url ?? '', configured.path) : joinUrl(target.base_url ?? '', request.path ?? '/')),
      command: configured.command ?? request.command,
      method: String(request.method ?? 'POST').toUpperCase(),
      body: request.body ?? configured.body ?? {},
      wait_ms: Number(request.wait_ms ?? configured.wait_ms ?? 0),
      observe_path: request.observe ?? configured.observe ?? '/v1/tasks/last-run',
      timeout_ms: Number(request.timeout_ms ?? timeout),
    };
  }

  async function send(prepared) {
    if (prepared.kind === 'command') {
      const result = runCommand(prepared.command, { cwd: dc.project, timeoutMs: prepared.timeout_ms });
      if (!result.ok) throw Object.assign(new Error(`Schedule command failed (code ${result.code})`), { code: 'E_INFRA', retryable: true });
      if (prepared.wait_ms) await new Promise(resolve => setTimeout(resolve, prepared.wait_ms));
      return { protocol: 'schedule', status: result.ok ? 202 : result.code, text: result.stdout, json: { code: result.code } };
    }
    const response = await fetch(prepared.url, {
      method: prepared.method,
      headers: { 'content-type': 'application/json', 'bb-correlation': String(dc.run?.correlation_id ?? '') },
      body: JSON.stringify(prepared.body),
      signal: timeoutSignal(prepared.timeout_ms),
    });
    const parsed = await parseBody(response);
    if (prepared.wait_ms) await new Promise(resolve => setTimeout(resolve, prepared.wait_ms));
    return { ...parsed, protocol: 'schedule' };
  }

  async function observe(spec = {}) {
    const url = joinUrl(target.base_url ?? '', spec.path ?? spec.url ?? '/v1/tasks/last-run');
    const response = await fetch(url, { signal: timeoutSignal(spec.timeout_ms ?? timeout) });
    return parseBody(response);
  }

  async function cleanup() { /* no persistent schedule state */ }

  return { prepare, send, observe, cleanup };
}
