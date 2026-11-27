import { commandArgs } from '../../lib/catalog/args.js';
import { loadSnapshot } from '../../lib/graph/adapter.js';
import { search as graphSearch } from '../../lib/graph/snapshot.js';

export const spec = {
  path: ['graph', 'search'],
  description: 'Search graph nodes by text (read-only).',
  async run(ctx, args) {
    const { flags, tokens } = commandArgs(ctx, args);
    const text = flags.text ?? tokens.join(' ');
    const topK = Number(flags.top ?? flags.k ?? flags.limit ?? 20) || 20;
    const nodes = graphSearch(loadSnapshot(ctx.requireProject()), text, topK);
    return { query: text, count: nodes.length, nodes };
  },
};
