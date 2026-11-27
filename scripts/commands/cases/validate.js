import { validateCases } from '../../lib/cases/validate.js';
import { fail } from '../../lib/cli/errors.js';
import { flagsOf } from './flags.js';

export const spec = {
  path: ['cases', 'validate'],
  description: 'Validate case schemas, references, placeholders and fingerprints.',
  async run(ctx, { flags } = {}) {
    const f = flagsOf(ctx, flags);
    const result = validateCases(ctx.requireProject(), { file: f.file });
    if (result.count) {
      fail('E_VALIDATION', `Case validation failed with ${result.count} violation(s)`, result);
    }
    return { ...result, ok: true };
  },
};
