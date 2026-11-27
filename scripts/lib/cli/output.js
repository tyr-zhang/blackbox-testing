import { EXIT_CODES, ERROR_CODES } from '../constants.js';

export function output(ctx, data, meta = {}) {
  if (ctx.json) {
    process.stdout.write(`${JSON.stringify({ ok: true, command: ctx.command, data, warnings: ctx.warnings, ...meta }, null, 2)}\n`);
    return;
  }
  if (data === undefined || data === null) {
    if (ctx.warnings.length) process.stderr.write(`${ctx.warnings.join('\n')}\n`);
    return;
  }
  process.stdout.write(`${typeof data === 'string' ? data : JSON.stringify(data, null, 2)}\n`);
  if (ctx.warnings.length) process.stderr.write(`${ctx.warnings.join('\n')}\n`);
}

export function outputError(command, err, json = false) {
  const code = err?.code && ERROR_CODES[err.code] !== undefined ? err.code : 'E_RUN';
  const exit = ERROR_CODES[code] ?? EXIT_CODES.run;
  if (json) {
    process.stderr.write(`${JSON.stringify({ ok: false, command, error: { code, message: err?.message ?? String(err), details: err?.details ?? {} } }, null, 2)}\n`);
  } else {
    process.stderr.write(`bb: ${code}: ${err?.message ?? String(err)}\n`);
  }
  return exit;
}
