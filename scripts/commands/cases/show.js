import { readCase } from '../../lib/cases/store.js';
import { flagsOf, targetId } from './flags.js';

export const spec = {
  path: ['cases', 'show'],
  description: 'Show one case asset by id.',
  async run(ctx, { tokens = [], flags } = {}) {
    const f = flagsOf(ctx, flags);
    const item = readCase(ctx.requireProject(), targetId(ctx, tokens, f));
    return { ...item.data, file: item.rel };
  },
};
