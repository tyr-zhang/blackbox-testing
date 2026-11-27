import fs from 'node:fs';
import { caseFiles, removeCase } from '../../lib/cases/store.js';
import { reindex } from '../../lib/cases/state.js';
import { fail } from '../../lib/cli/errors.js';
import { flagsOf } from './flags.js';

function daysOld(item) {
  const stamps = (item.data.changelog ?? []).map(entry => Date.parse(entry.at)).filter(Number.isFinite);
  const stamp = stamps.length ? Math.max(...stamps) : fs.statSync(item.file).mtimeMs;
  return (Date.now() - stamp) / 86400000;
}

export const spec = {
  path: ['cases', 'prune'],
  description: 'Delete deprecated cases older than --older-than <Nd> after confirmation.',
  async run(ctx, { flags } = {}) {
    const f = flagsOf(ctx, flags);
    const project = ctx.requireProject();
    const raw = f['older-than'] ?? f['older_than'];
    const days = Number(String(raw ?? '').replace(/d$/i, ''));
    if (!Number.isFinite(days) || days < 0) fail('E_USAGE', 'bb cases prune requires --older-than <Nd>');
    if (f.yes !== true) fail('E_UNSAFE', 'bb cases prune requires --yes to confirm deletion', { older_than: days });

    const pruned = [];
    for (const item of caseFiles(project)) {
      if (item.data.status !== 'deprecated') continue;
      if (daysOld(item) < days) continue;
      removeCase(project, item.id);
      pruned.push({ id: item.id, file: item.rel });
    }
    if (pruned.length) reindex(project);
    return { older_than: days, pruned, count: pruned.length, reindexed: Boolean(pruned.length) };
  },
};
