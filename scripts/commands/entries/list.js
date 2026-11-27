import { commandArgs } from '../../lib/catalog/args.js';
import { loadEntries } from '../../lib/project/config.js';

export const spec = {
  path: ['entries', 'list'],
  description: 'List normalized entries from the catalog.',
  async run(ctx, args) {
    const { flags } = commandArgs(ctx, args);
    const entries = loadEntries(ctx.requireProject());
    const status = flags.status;
    const kind = flags.kind;
    const tag = flags.tag;
    const filtered = entries.filter(entry =>
      (!status || entry.status === status)
      && (!kind || entry.kind === kind)
      && (!tag || (entry.tags ?? []).includes(tag))
    );
    return { count: filtered.length, entries: filtered };
  },
};
