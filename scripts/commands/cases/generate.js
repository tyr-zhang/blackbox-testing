import { runGenerate } from '../../lib/cases/generate.js';
import { flagsOf } from './flags.js';

export const spec = {
  path: ['cases', 'generate'],
  description: 'Alias for bb cases gen.',
  async run(ctx, { flags } = {}) {
    return runGenerate(ctx, flagsOf(ctx, flags));
  },
};
