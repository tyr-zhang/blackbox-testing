import { commandArgs } from '../../lib/catalog/args.js';
import { loadSnapshot } from '../../lib/graph/adapter.js';
import { neighbors as graphNeighbors } from '../../lib/graph/snapshot.js';

export const spec = {
  path: ['graph', 'neighbors'],
  description: 'List graph edges adjacent to a node (read-only).',
  async run(ctx, args) {
    const { flags, tokens } = commandArgs(ctx, args);
    const nodeId = flags.id ?? flags.node ?? tokens[0];
    if (!nodeId) return { error: 'missing node id', edges: [], nodes: [] };
    const snapshot = loadSnapshot(ctx.requireProject());
    const dir = String(flags.dir ?? 'out').toLowerCase() === 'in' ? 'in' : 'out';
    const depth = Math.max(1, Number(flags.depth ?? 1) || 1);
    const edges = graphNeighbors(snapshot, nodeId, dir, depth);
    const ids = new Set(edges.flatMap(edge => [edge.from, edge.to]));
    const nodes = snapshot.nodes.filter(node => ids.has(node.id));
    return { node: nodeId, direction: dir, depth, edges, nodes, count: edges.length };
  },
};
