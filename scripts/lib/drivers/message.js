// Message driver dispatcher: HTTP bridge / external CLI, with optional native
// Kafka/AMQP clients loaded by dynamic import only when the env configures them.
import { InfrastructureError } from './sdk.js';
import { create as createHttpBridge } from './message-http.js';
import { create as createCommandBridge } from './message-command.js';

export function create(dc = {}) {
  const target = dc.env?.target ?? {};
  const brokers = target.brokers ?? {};
  let impl = null;
  let native = null;

  async function implementation(request) {
    const name = request.broker ?? Object.keys(brokers)[0] ?? 'http-bridge';
    const broker = brokers[name] ?? {};
    if (request.driver === 'command' || broker.command || broker.publish_command) {
      impl ??= createCommandBridge(dc);
      return impl;
    }
    if (broker.native === 'kafkajs' || broker.native === 'amqplib') {
      if (!native) native = await loadNative(broker);
      if (native) return native;
    }
    impl ??= createHttpBridge(dc);
    return impl;
  }

  async function loadNative(broker) {
    try {
      const moduleName = broker.native;
      const mod = await import(moduleName);
      const Kafka = mod.Kafka ?? mod.default?.Kafka;
      if (Kafka && broker.bootstrap) {
        const client = new Kafka({ clientId: broker.client_id ?? 'bb-blackbox', brokers: String(broker.bootstrap).split(',') });
        return nativeAdapter({ broker, producer: await client.producer({}).connect?.(), client });
      }
      const amqp = mod.connect ?? mod.default?.connect;
      if (amqp && broker.url) return nativeAdapter({ broker, connection: await amqp(broker.url) });
    } catch (err) {
      throw new InfrastructureError(`Configured native broker client "${broker.native}" is unavailable: ${err?.message}`, { kind: 'broker' });
    }
    return null;
  }

  // Native clients are optional; the adapter is intentionally small and only
  // supports publish + JSON message observation used by the oracle layer.
  function nativeAdapter({ broker, producer, connection }) {
    const buffered = [];
    return {
      async prepare(testCase = {}) {
        const request = testCase.request ?? testCase;
        return { protocol: 'message', transport: broker.native, action: request.action ?? 'publish', topic: request.topic ?? 'default', key: request.key ?? '', body: request.body ?? {}, headers: { ...(request.headers ?? {}), 'bb-correlation': String(dc.run?.correlation_id ?? '') } };
      },
      async send(prepared) {
        if (broker.native === 'kafkajs' && producer) {
          await producer.send({ topic: prepared.topic, messages: [{ key: prepared.key, value: JSON.stringify(prepared.body), headers: prepared.headers }] });
        } else if (connection?.createChannel) {
          const channel = await connection.createChannel();
          await channel.assertQueue(prepared.topic, { durable: false });
          channel.sendToQueue(prepared.topic, Buffer.from(JSON.stringify(prepared.body)));
        }
        return { status: 200, protocol: 'message', action: prepared.action, published: true };
      },
      async observe(spec = {}) {
        const messages = buffered.filter(m => !spec.correlation_id || String(m.headers?.['bb-correlation'] ?? '') === String(spec.correlation_id));
        return { status: 200, messages, count: messages.length };
      },
      async cleanup() {
        try { await producer?.disconnect?.(); await connection?.close?.(); } catch { /* ignore */ }
      },
    };
  }

  async function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const active = await implementation(request);
    return active.prepare(testCase);
  }

  async function send(prepared) {
    const active = await implementation(prepared);
    return active.send(prepared);
  }

  async function observe(spec = {}) {
    const active = await implementation(spec);
    return active.observe(spec);
  }

  async function cleanup() {
    if (impl) await impl.cleanup();
    if (native) await native.cleanup();
    impl = null;
    native = null;
  }

  return { prepare, send, observe, cleanup };
}
