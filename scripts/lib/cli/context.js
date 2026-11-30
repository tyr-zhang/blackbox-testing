import path from 'node:path';
import { output } from './output.js';
import { fail } from './errors.js';
import { t, getLocale } from '../i18n/index.js';

export function makeContext({ global = {}, flags = {}, tokens = [], cwd = process.cwd(), command = '', locale = getLocale() } = {}) {
  const warnings = [];
  const ctx = {
    cwd,
    flags,
    tokens,
    global,
    command,
    locale,
    t(key, params) { return t(key, params, locale); },
    json: Boolean(global.json),
    verbose: Boolean(global.verbose),
    warnings,
    project: null,
    config: null,
    warn(message) { warnings.push(message); },
    out(data, meta) { output(ctx, data, meta); },
    requireProject() {
      if (!ctx.project) fail('E_USAGE', 'No test project: pass --project <dir> or set BB_PROJECT');
      return ctx.project;
    },
    rel(...parts) {
      return path.join(ctx.requireProject(), ...parts);
    },
  };
  return ctx;
}
