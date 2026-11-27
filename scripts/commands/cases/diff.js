import { detectDrift } from '../../lib/cases/drift.js';
import { flagsOf } from './flags.js';

export const spec = {
  path: ['cases', 'diff'],
  description: 'Report entry and case drift since a git ref.',
  async run(ctx, { flags } = {}) {
    const f = flagsOf(ctx, flags);
    return detectDrift(ctx.requireProject(), { since: f.since });
  },
};
