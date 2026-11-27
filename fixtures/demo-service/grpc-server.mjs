// Minimal gRPC fixture used by the P6 driver tests.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { req } from '../../scripts/lib/deps.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const grpc = req('@grpc/grpc-js');
const protoLoader = req('@grpc/proto-loader');

const definition = protoLoader.loadSync(path.join(dir, 'orders.proto'), {
  keepCase: true, longs: String, enums: String, defaults: true, oneofs: true,
});
const proto = grpc.loadPackageDefinition(definition);
const orders = [];
let seq = 0;

function createOrder(call, callback) {
  const { sku, qty } = call.request ?? {};
  if (!sku || !String(sku).trim()) return callback({ code: grpc.status.INVALID_ARGUMENT, details: 'INVALID_SKU' });
  if (!Number.isInteger(Number(qty)) || Number(qty) < 1 || Number(qty) > 999) {
    return callback({ code: grpc.status.INVALID_ARGUMENT, details: 'INVALID_QTY' });
  }
  const order = {
    id: `ord-${++seq}`, sku: String(sku), qty: Number(qty), status: 'created',
    correlation: String(call.metadata.get('bb-correlation')?.[0] ?? ''),
  };
  orders.push(order);
  callback(null, order);
}

function streamOrders(call) {
  for (const order of orders) call.write(order);
  call.end();
}

const server = new grpc.Server();
server.addService(proto.orders.Orders.service, { createOrder, streamOrders });
server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, port) => {
  if (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  server.start();
  process.stdout.write(`${JSON.stringify({ port })}\n`);
});
