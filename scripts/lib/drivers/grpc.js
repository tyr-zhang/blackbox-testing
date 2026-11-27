// gRPC driver: dynamic proto loading with grpc-js, unary and server-stream.
import path from 'node:path';
import { req, PLUGIN_ROOT } from '../deps.js';
import { InfrastructureError } from './sdk.js';

const RETRYABLE_CODES = new Set([14, 4]); // UNAVAILABLE, DEADLINE_EXCEEDED

function serviceFrom(packageObject, name) {
  if (!name) {
    const found = Object.values(packageObject).find(v => typeof v === 'function' && v.service);
    if (found) return found;
    throw new Error('gRPC service name is required');
  }
  let current = packageObject;
  for (const part of String(name).split('.')) current = current?.[part];
  if (typeof current !== 'function' || !current.service) throw new Error(`gRPC service not found: ${name}`);
  return current;
}

export function create(dc = {}) {
  const target = dc.env?.target ?? {};
  let client = null;
  let loaded = null;

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const protoFile = request.proto ?? dc.env?.target?.proto ?? path.join('fixtures', 'demo-service', 'orders.proto');
    const protoPath = path.isAbsolute(protoFile) ? protoFile : path.resolve(dc.project ?? PLUGIN_ROOT, protoFile);
    return {
      protocol: 'grpc',
      address: request.address ?? target.grpc ?? '127.0.0.1:9090',
      protoPath,
      includeDirs: request.include_dirs ?? [path.dirname(protoPath)],
      service: request.service ?? 'orders.Orders',
      rpc: request.rpc ?? '',
      payload: request.body ?? request.data ?? {},
      metadata: request.metadata ?? {},
      stream: Boolean(request.stream),
      timeout_ms: Number(request.timeout_ms ?? dc.run?.timeout_ms ?? 10000),
    };
  }

  function connect(prepared) {
    if (client && client.$address === prepared.address && client.$rpc === prepared.rpc) return client;
    const grpc = req('@grpc/grpc-js');
    const loader = req('@grpc/proto-loader');
    const definition = loader.loadSync(prepared.protoPath, {
      keepCase: true, longs: String, enums: String, defaults: true, oneofs: true,
      includeDirs: prepared.includeDirs,
    });
    loaded = grpc.loadPackageDefinition(definition);
    const Service = serviceFrom(loaded, prepared.service);
    client = new Service(prepared.address, grpc.credentials.createInsecure());
    client.$address = prepared.address;
    client.$rpc = prepared.rpc;
    return client;
  }

  async function send(prepared) {
    const grpc = req('@grpc/grpc-js');
    const active = connect(prepared);
    const method = prepared.rpc;
    if (typeof active[method] !== 'function') throw new Error(`gRPC method not found: ${method}`);
    const metadata = new grpc.Metadata();
    for (const [k, v] of Object.entries(prepared.metadata ?? {})) metadata.set(k, String(v));
    if (dc.run?.correlation_id) metadata.set('bb-correlation', String(dc.run.correlation_id));
    const deadline = new Date(Date.now() + prepared.timeout_ms);
    const options = { deadline };

    if (prepared.stream) {
      return new Promise((resolve, reject) => {
        const messages = [];
        const stream = active[method](prepared.payload, metadata, options);
        let done = false;
        const finish = (code, name, message) => {
          if (done) return;
          done = true;
          resolve({ protocol: 'grpc', code, code_name: name, error_message: message, messages, frames: messages, json: messages.at(-1) ?? null, text: JSON.stringify(messages) });
        };
        stream.on('data', item => messages.push(item));
        stream.on('error', err => {
          if (RETRYABLE_CODES.has(err.code)) reject(new InfrastructureError(`gRPC ${method} failed: ${err.message}`, { kind: 'grpc', grpc_code: err.code }));
          else finish(err.code, grpc.status[err.code] ?? String(err.code), err.message);
        });
        stream.on('end', () => finish(0, 'OK', null));
      });
    }

    return new Promise((resolve, reject) => {
      active[method](prepared.payload, metadata, options, (err, message) => {
        if (err) {
          if (RETRYABLE_CODES.has(err.code)) reject(new InfrastructureError(`gRPC ${method} failed: ${err.message}`, { kind: 'grpc', grpc_code: err.code }));
          else resolve({ protocol: 'grpc', code: err.code, code_name: grpc.status[err.code] ?? String(err.code), error_message: err.message, json: null, text: err.message });
          return;
        }
        resolve({ protocol: 'grpc', code: 0, code_name: 'OK', json: message ?? null, text: JSON.stringify(message ?? {}) });
      });
    });
  }

  async function observe() { return { protocol: 'grpc' }; }

  async function cleanup() {
    if (client) { client.close(); client = null; }
    loaded = null;
  }

  return { prepare, send, observe, cleanup };
}
