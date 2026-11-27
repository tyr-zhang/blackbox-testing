import path from 'node:path';
import { commandArgs } from '../../lib/catalog/args.js';
import { loadEntries } from '../../lib/project/config.js';
import { writeYaml } from '../../lib/project/fsutil.js';

const ENTRIES_FILE = 'catalog/entries.yaml';

function asList(value) {
  if (value === undefined || value === true) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

export const spec = {
  path: ['entries', 'review'],
  description: 'Approve or reject entries by id.',
  async run(ctx, args) {
    const project = ctx.requireProject();
    const { flags } = commandArgs(ctx, args);
    const approve = asList(flags.approve);
    const reject = asList(flags.reject);
    const entries = loadEntries(project);
    if (!approve.length && !reject.length) {
      return { count: entries.filter(e => e.status === 'review-needed').length, entries: entries.filter(e => e.status === 'review-needed') };
    }
    const reason = flags.reason ? String(flags.reason) : null;
    const counts = { approved: 0, rejected: 0, missing: 0 };
    const find = id => entries.find(e => e.id === id || e.identity === id);
    for (const id of approve) {
      const entry = find(id);
      if (!entry) { counts.missing += 1; continue; }
      entry.status = 'active';
      if (reason) (entry.unknowns ??= []).push({ kind: 'review-decision', decision: 'approve', reason, at: new Date().toISOString() });
      counts.approved += 1;
    }
    for (const id of reject) {
      const entry = find(id);
      if (!entry) { counts.missing += 1; continue; }
      entry.status = 'review-needed';
      if (reason) (entry.unknowns ??= []).push({ kind: 'review-decision', decision: 'reject', reason, at: new Date().toISOString() });
      counts.rejected += 1;
    }
    writeYaml(path.join(project, ENTRIES_FILE), entries);
    return { counts, approve, reject, reason };
  },
};
