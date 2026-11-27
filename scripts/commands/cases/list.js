import path from 'node:path';
import { readYaml } from '../../lib/project/fsutil.js';
import { queryCases } from '../../lib/cases/state.js';
import { flagsOf } from './flags.js';

const asList = value => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

export const spec = {
  path: ['cases', 'list'],
  description: 'List cases from the SQLite index with optional filters.',
  async run(ctx, { flags } = {}) {
    const f = flagsOf(ctx, flags);
    const rows = queryCases(ctx.requireProject(), { entry: f.entry, status: f.status });
    const tags = asList(f.tag).map(String).map(tag => tag.toLowerCase());
    const cases = rows.map(row => {
      const data = readYaml(path.join(ctx.project, row.file ?? '')) ?? {};
      return { ...row, tags: Array.isArray(data.tags) ? data.tags : [], title: data.title ?? null };
    }).filter(row => tags.every(tag => row.tags.some(item => String(item).toLowerCase() === tag)));
    return { cases, count: cases.length };
  },
};
