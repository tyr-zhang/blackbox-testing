import { lintProject } from '../../lib/portability/lint.js';
import { fail } from '../../lib/cli/errors.js';
import { flagsOf } from './flags.js';

export const spec = {
  path: ['cases', 'lint'],
  description: 'Check case assets for implementation coupling and contract portability.',
  async run(ctx, { flags } = {}) {
    const f = flagsOf(ctx, flags);
    const result = lintProject(ctx.requireProject(), {
      file: f.file,
      driversManifest: f['drivers-manifest'],
      portable: f.portable !== false,
      config: ctx.config,
    });
    if (result.count) {
      fail('E_VALIDATION', `Portability check failed with ${result.count} violation(s)`, {
        violations: result.violations, count: result.count, checked: result.checked,
      });
    }
    return { ...result, portable: f.portable !== false, ok: true };
  },
};
