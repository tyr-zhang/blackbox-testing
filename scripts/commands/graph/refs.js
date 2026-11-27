import { commandArgs } from '../../lib/catalog/args.js';
import { loadSnapshot } from '../../lib/graph/adapter.js';
import { refs as graphRefs } from '../../lib/graph/snapshot.js';

export const spec = {
  path: ['graph', 'refs'],
  description: 'Find symbol references in the graph snapshot (read-only).',
  async run(ctx, args) {
    const { flags, tokens } = commandArgs(ctx, args);
    const symbol = flags.symbol ?? tokens[0];
    if (!symbol) return { symbol: null, refs: [], count: 0 };
    const refs = graphRefs(loadSnapshot(ctx.requireProject()), symbol);
    return { symbol, refs, count: refs.length };
  },
};
