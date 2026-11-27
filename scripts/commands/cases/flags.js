import { fail } from '../../lib/cli/errors.js';

export function flagsOf(ctx, flags = {}, defaults = {}) {
  return { ...defaults, ...(flags ?? {}), ...(ctx.flags ?? {}) };
}

export function targetId(ctx, tokens = [], flags = {}) {
  const id = tokens[0] ?? flags.id;
  if (!id || typeof id !== 'string' || id.startsWith('-')) fail('E_USAGE', 'A case id is required');
  return id;
}
