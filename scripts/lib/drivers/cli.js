// CLI driver: spawn a public executable with a timeout; capture exit code,
// stdout and stderr for exit-code / stdout / stderr oracles.
import { spawn } from 'node:child_process';
import { InfrastructureError } from './sdk.js';

export function create(dc = {}) {
  const timeout = Number(dc.run?.timeout_ms ?? 10000);

  function prepare(testCase = {}) {
    const request = testCase.request ?? testCase;
    return {
      protocol: 'cli',
      command: String(request.command ?? ''),
      args: (request.args ?? []).map(String),
      stdin: request.stdin,
      cwd: request.cwd ? String(request.cwd) : (dc.project ?? process.cwd()),
      env: { ...process.env, ...(request.env ?? {}), BB_CORRELATION_ID: String(dc.run?.correlation_id ?? '') },
      timeout_ms: Number(request.timeout_ms ?? timeout),
    };
  }

  async function send(prepared) {
    if (!prepared.command) throw new Error('CLI driver requires request.command');
    return new Promise((resolve, reject) => {
      const child = spawn(prepared.command, prepared.args, {
        cwd: prepared.cwd, env: prepared.env, stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGKILL');
        reject(new InfrastructureError(`CLI command timed out after ${prepared.timeout_ms}ms`, { kind: 'cli' }));
      }, prepared.timeout_ms);
      timer.unref?.();
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('error', err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const retryable = err.code === 'ENOENT' || err.code === 'EACCES';
        reject(retryable
          ? new InfrastructureError(`CLI command failed: ${err.message}`, { kind: 'cli' })
          : new Error(`CLI command failed: ${err.message}`));
      });
      child.on('close', code => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          protocol: 'cli', status: code === 0 ? 200 : 500,
          exit_code: code, code, stdout, stderr,
          text: stdout, json: (() => { try { return JSON.parse(stdout); } catch { return null; } })(),
        });
      });
      if (prepared.stdin !== undefined) child.stdin.end(String(prepared.stdin));
      else child.stdin.end();
    });
  }

  async function observe() { return { protocol: 'cli' }; }
  async function cleanup() { /* spawned processes are short-lived */ }

  return { prepare, send, observe, cleanup };
}
