// Message driver backed by an external CLI (configured in env.target.brokers).
// No broker SDK is required; commands receive placeholders and emit JSON lines.
import { spawnSync } from 'node:child_process';
import { InfrastructureError } from './sdk.js';

export function create(dc = {}) {
  const target = dc.env?.target ?? {};
  const brokers = target.brokers ?? {};
  const broker = brokers.command ?? brokers.cli ?? Object.values(brokers).find(b => b && typeof b === 'object' && b.publish_command) ?? {};
  const timeout = Number(dc.run?.timeout_ms ?? 10000);

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    return {
      protocol: 'message', transport: 'command',
      action: request.action ?? 'publish',
      topic: request.topic ?? 'default',
      key: request.key ?? '',
      body: request.body ?? {},
      headers: { ...(request.headers ?? {}), 'bb-correlation': String(dc.run?.correlation_id ?? '') },
    };
  }

  function commandFor(action) {
    if (action === 'consume') return broker.consume_command;
    if (action === 'dlq') return broker.dlq_command;
    return broker.publish_command;
  }

  function invoke(template, prepared, ms) {
    if (!template) throw new InfrastructureError(`No command configured for message action ${prepared.action}`, { kind: 'broker' });
    const command = String(template)
      .replaceAll('{{topic}}', JSON.stringify(prepared.topic))
      .replaceAll('{{key}}', JSON.stringify(prepared.key))
      .replaceAll('{{payload}}', JSON.stringify(prepared.body))
      .replaceAll('{{correlation_id}}', JSON.stringify(prepared.headers['bb-correlation']));
    const result = spawnSync('/bin/sh', ['-c', command], {
      cwd: dc.project ?? process.cwd(), encoding: 'utf8', timeout: ms,
      stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024,
    });
    if (result.error?.code === 'ENOENT' || result.timedOut) {
      throw new InfrastructureError(`Message command ${result.timedOut ? 'timed out' : 'not found'}`, { kind: 'broker' });
    }
    if (result.status !== 0) {
      throw new InfrastructureError(`Message command exited ${result.status}: ${String(result.stderr).slice(0, 200)}`, { kind: 'broker' });
    }
    const text = result.stdout ?? '';
    let json = null;
    try { json = JSON.parse(text); } catch {
      json = text.split('\n').filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return line; } });
    }
    return { status: 200, protocol: 'message', text, json, messages: Array.isArray(json) ? json : (json?.messages ?? []) };
  }

  async function send(prepared) {
    return invoke(commandFor(prepared.action), prepared, prepared.timeout_ms ?? timeout);
  }

  async function observe(spec = {}) {
    const observed = invoke(commandFor(spec.dlq ? 'dlq' : 'consume'), { ...spec, action: spec.dlq ? 'dlq' : 'consume' }, spec.timeout_ms ?? timeout);
    let messages = observed.messages;
    if (spec.correlation_id) {
      const wanted = String(spec.correlation_id);
      messages = messages.filter(m => String(m?.headers?.['bb-correlation'] ?? '') === wanted);
    }
    return { ...observed, messages, count: messages.length };
  }

  async function cleanup() { /* external CLI has no persistent connection */ }

  return { prepare, send, observe, cleanup };
}
