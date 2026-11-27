import path from 'node:path';
import { fail } from '../../lib/cli/errors.js';
import { commandArgs } from '../../lib/catalog/args.js';
import { loadEntries } from '../../lib/project/config.js';
import { readYaml } from '../../lib/project/fsutil.js';
import { EVIDENCE_FILE } from '../../lib/catalog/evidence.js';

export const spec = {
  path: ['entries', 'show'],
  description: 'Show one catalog entry and its implementation evidence.',
  async run(ctx, args) {
    const project = ctx.requireProject();
    const { flags, tokens } = commandArgs(ctx, args);
    const id = flags.id ?? tokens[0];
    if (!id) fail('E_USAGE', 'entries show requires an entry id');
    const entries = loadEntries(project);
    const entry = entries.find(e => e.id === id || e.identity === id);
    if (!entry) fail('E_NOT_FOUND', `Entry not found: ${id}`);
    const evidence = readYaml(path.join(project, EVIDENCE_FILE), []) ?? [];
    const records = Array.isArray(evidence) ? evidence.filter(r => r.entry_id === entry.id) : [];
    return { entry, evidence: records };
  },
};
