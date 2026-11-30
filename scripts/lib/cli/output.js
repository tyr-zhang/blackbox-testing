import { EXIT_CODES, ERROR_CODES } from '../constants.js';
import { translateMessage } from '../i18n/index.js';

export function output(ctx, data, meta = {}) {
  const warnings = ctx.warnings.map(message => translateMessage(message, ctx.locale));
  if (ctx.json) {
    process.stdout.write(`${JSON.stringify({ ok: true, command: ctx.command, data, warnings, ...meta }, null, 2)}\n`);
    return;
  }
  if (data === undefined || data === null) {
    if (warnings.length) process.stderr.write(`${warnings.join('\n')}\n`);
    return;
  }
  process.stdout.write(`${typeof data === 'string' ? data : JSON.stringify(data, null, 2)}\n`);
  if (warnings.length) process.stderr.write(`${warnings.join('\n')}\n`);
}

export function outputError(command, err, json = false, locale = 'en') {
  const code = err?.code && ERROR_CODES[err.code] !== undefined ? err.code : 'E_RUN';
  const exit = ERROR_CODES[code] ?? EXIT_CODES.run;
  const message = translateMessage(err?.message ?? String(err), locale);
  if (json) {
    process.stderr.write(`${JSON.stringify({ ok: false, command, error: { code, message, details: err?.details ?? {} } }, null, 2)}\n`);
  } else {
    process.stderr.write(`bb: ${code}: ${message}\n`);
  }
  return exit;
}
