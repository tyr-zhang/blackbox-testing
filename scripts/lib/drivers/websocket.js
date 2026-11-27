// WebSocket driver: handshake + frame sequence capture using the ws library.
import { InfrastructureError, timeoutSignal } from './sdk.js';
import { req } from '../deps.js';

function parseFrame(frame) {
  if (typeof frame === 'string') return { send: frame };
  if (frame && typeof frame === 'object') return frame;
  return { send: String(frame ?? '') };
}

export function create(dc = {}) {
  const target = dc.env?.target ?? {};
  const WebSocket = req('ws');
  let socket = null;

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    const url = request.url ?? target.ws_url ?? String(target.base_url ?? '').replace(/^http/, 'ws') + '/ws';
    return {
      protocol: 'websocket',
      url,
      headers: request.headers ?? {},
      frames: (request.frames ?? []).map(parseFrame),
      wait_ms: Number(request.wait_ms ?? 800),
      timeout_ms: Number(request.timeout_ms ?? dc.run?.timeout_ms ?? 10000),
    };
  }

  async function send(prepared) {
    const frames = [];
    try {
      socket = new WebSocket(prepared.url, { headers: prepared.headers, signal: timeoutSignal(prepared.timeout_ms) });
      await new Promise((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
      });
      socket.on('message', data => frames.push(typeof data === 'string' ? data : data.toString('utf8')));
      for (const frame of prepared.frames) {
        if (frame.send !== undefined) socket.send(typeof frame.send === 'string' ? frame.send : JSON.stringify(frame.send));
        if (frame.wait_ms) await new Promise(resolve => setTimeout(resolve, Number(frame.wait_ms)));
      }
      const quiet = prepared.frames.length ? Math.min(400, prepared.wait_ms) : prepared.wait_ms;
      await new Promise(resolve => setTimeout(resolve, quiet));
      return {
        protocol: 'websocket', status: 101, frames,
        text: frames.join('\n'),
        json: frames.length === 1 ? (() => { try { return JSON.parse(frames[0]); } catch { return null; } })() : null,
      };
    } catch (err) {
      throw new InfrastructureError(`WebSocket failed: ${err?.code ?? err?.message}`, { kind: 'websocket', cause: err?.message });
    }
  }

  async function observe(spec = {}) {
    const observed = [];
    const url = spec.url ?? target.ws_url ?? String(target.base_url ?? '').replace(/^http/, 'ws') + '/ws';
    const ws = new WebSocket(url, { headers: spec.headers ?? {}, signal: timeoutSignal(spec.timeout_ms ?? 3000) });
    try {
      await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
      ws.on('message', data => observed.push(data.toString()));
      await new Promise(resolve => setTimeout(resolve, Number(spec.wait_ms ?? 300)));
      return { frames: observed, text: observed.join('\n') };
    } catch (err) {
      throw new InfrastructureError(`WebSocket observe failed: ${err?.message}`, { kind: 'websocket' });
    } finally {
      ws.close();
    }
  }

  async function cleanup() {
    if (socket && socket.readyState === WebSocket.OPEN) socket.close();
    socket = null;
  }

  return { prepare, send, observe, cleanup };
}
