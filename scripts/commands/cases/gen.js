import { runGenerate } from '../../lib/cases/generate.js';
import { flagsOf } from './flags.js';

export const spec = {
  path: ['cases', 'gen'],
  description: 'Generate portable case YAML from a scenario handoff.',
  async run(ctx, { flags } = {}) {
    return runGenerate(ctx, flagsOf(ctx, flags));
  },
};
