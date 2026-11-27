import { readText } from '../../lib/project/fsutil.js';
import { caseFiles } from '../../lib/cases/store.js';
import { fail } from '../../lib/cli/errors.js';
import { flagsOf } from './flags.js';

export const spec = {
  path: ['cases', 'grep'],
  description: 'Search case assets for a text fragment.',
  async run(ctx, { tokens = [], flags } = {}) {
    const f = flagsOf(ctx, flags);
    const needle = tokens.join(' ') || f.text || f.pattern;
    if (!needle) fail('E_USAGE', 'bb cases grep requires search text');
    const query = String(needle).toLowerCase();
    const project = ctx.requireProject();
    const matches = caseFiles(project).filter(item => {
      const haystack = `${readText(item.file, '') ?? ''}\n${item.id} ${item.data.title ?? ''}`.toLowerCase();
      return haystack.includes(query);
    }).map(item => ({ id: item.id, file: item.rel, title: item.data.title ?? null, status: item.data.status ?? null }));
    return { query: String(needle), matches, count: matches.length };
  },
};
