import { transitionCase } from '../../lib/cases/state.js';
import { flagsOf, targetId } from './flags.js';

export const spec = {
  path: ['cases', 'disable'],
  description: 'Park a case in quarantined without deleting its history.',
  async run(ctx, { tokens = [], flags } = {}) {
    const f = flagsOf(ctx, flags);
    const id = targetId(ctx, tokens, f);
    const result = transitionCase(ctx.requireProject(), id, 'quarantined', f.reason ?? 'disabled');
    return { id, from: result.before, to: result.after, file: result.file };
  },
};
