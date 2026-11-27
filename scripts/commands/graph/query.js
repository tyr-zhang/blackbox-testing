import { commandArgs } from '../../lib/catalog/args.js';
import { loadSnapshot } from '../../lib/graph/adapter.js';
import { queryNodes } from '../../lib/graph/snapshot.js';

export const spec = {
  path: ['graph', 'query'],
  description: 'Query graph nodes from the stored snapshot (read-only).',
  async run(ctx, args) {
    const { flags, tokens } = commandArgs(ctx, args);
    const snapshot = loadSnapshot(ctx.requireProject());
    const q = {
      kind: flags.kind ?? flags['node-kind'],
      label: flags.label ?? flags.name ?? tokens[0],
      file: flags.file,
      transport: flags.transport,
      id: flags.id,
    };
    const nodes = queryNodes(snapshot, q);
    return { query: q, count: nodes.length, nodes };
  },
};
