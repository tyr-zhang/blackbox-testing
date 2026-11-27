import { commandArgs } from '../../lib/catalog/args.js';
import { loadEntries } from '../../lib/project/config.js';
import { loadSnapshot } from '../../lib/graph/adapter.js';
import { signatureOf } from '../../lib/graph/snapshot.js';

export const spec = {
  path: ['graph', 'signature'],
  description: 'Read a catalog entry signature or a graph node signature (read-only).',
  async run(ctx, args) {
    const { flags, tokens } = commandArgs(ctx, args);
    const entryIdValue = flags.entry ?? flags.id ?? tokens[0];
    const project = ctx.requireProject();
    if (entryIdValue) {
      const entry = loadEntries(project).find(e => e.id === entryIdValue || e.identity === entryIdValue);
      if (entry) return { entry_id: entry.id, signature: entry.signature ?? null, source: 'catalog' };
    }
    const nodeIdValue = flags.node ?? entryIdValue;
    if (nodeIdValue) {
      const snapshot = loadSnapshot(project);
      const signature = signatureOf(snapshot, nodeIdValue);
      if (signature) return { node: nodeIdValue, signature, source: 'graph' };
    }
    return { entry_id: entryIdValue ?? null, signature: null, source: null };
  },
};
