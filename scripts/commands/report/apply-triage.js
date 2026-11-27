import path from 'node:path';
import { fail } from '../../lib/cli/errors.js';
import { readJson } from '../../lib/project/fsutil.js';
import { applyTriage } from '../../lib/report/triage.js';
import { effectiveFlags } from '../../lib/env/config.js';

export const spec = {
  path: ['report', 'apply-triage'],
  description: 'Apply a validated handoff triage to SQLite and report.json (case-only fixes).',
  async run(ctx, { tokens, flags: rawFlags }) {
    const flags = effectiveFlags(rawFlags);
    const project = ctx.requireProject();
    const file = flags.file ?? tokens[0];
    if (!file) fail('E_USAGE', 'report apply-triage requires --file <handoff.json>');
    const handoff = readJson(path.resolve(ctx.cwd, String(file)));
    if (!handoff) fail('E_NOT_FOUND', `Handoff file not found: ${file}`);
    return applyTriage({ project, handoff, applyFixes: flags['apply-fixes'] === true });
  },
};
