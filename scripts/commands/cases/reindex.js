import { reindex } from '../../lib/cases/state.js';

export const spec = {
  path: ['cases', 'reindex'],
  description: 'Rebuild the SQLite case and entry index from YAML assets.',
  async run(ctx) {
    return { project: ctx.requireProject(), ...reindex(ctx.project) };
  },
};
