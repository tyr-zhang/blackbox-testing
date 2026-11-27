import { readCase } from '../../lib/cases/store.js';
import { indexCases } from '../../lib/cases/state.js';
import { writeYaml } from '../../lib/project/fsutil.js';
import { flagsOf, targetId } from './flags.js';

export const spec = {
  path: ['cases', 'edit'],
  description: 'Print the case file path and lock it against regeneration.',
  async run(ctx, { tokens = [], flags } = {}) {
    const f = flagsOf(ctx, flags);
    const project = ctx.requireProject();
    const item = readCase(project, targetId(ctx, tokens, f));
    const updated = { ...item.data, locked: true };
    writeYaml(item.file, updated);
    indexCases(project, [{ data: updated, rel: item.rel }]);
    return { id: item.id, file: item.file, path: item.file, locked: true };
  },
};
