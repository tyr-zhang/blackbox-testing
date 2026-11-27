import { transitionCase } from '../../lib/cases/state.js';
import { flagsOf, targetId } from './flags.js';

export const spec = {
  path: ['cases', 'deprecate'],
  description: 'Deprecate a case while keeping it on disk.',
  async run(ctx, { tokens = [], flags } = {}) {
    const f = flagsOf(ctx, flags);
    const id = targetId(ctx, tokens, f);
    const result = transitionCase(ctx.requireProject(), id, 'deprecated', f.reason ?? 'deprecated');
    return { id, from: result.before, to: result.after, file: result.file };
  },
};
