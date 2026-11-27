import { readCase } from '../../lib/cases/store.js';
import { indexCases } from '../../lib/cases/state.js';
import { writeYaml } from '../../lib/project/fsutil.js';
import { fail } from '../../lib/cli/errors.js';
import { flagsOf, targetId } from './flags.js';

const RESERVED_FLAGS = new Set(['id', 'all', 'dry-run', 'force', 'file', 'entry', 'status', 'scenarios', 'text', 'pattern', 'reason', 'yes', 'since']);
const clean = tag => tag.replace(/^[+-]/, '').trim().toLowerCase();

export const spec = {
  path: ['cases', 'tag'],
  description: 'Add or remove case tags, e.g. bb cases tag <id> +p0 -smoke.',
  async run(ctx, { tokens = [], flags } = {}) {
    const f = flagsOf(ctx, flags);
    const project = ctx.requireProject();
    const id = targetId(ctx, tokens, f);
    const rest = tokens.slice(1).map(String);
    const add = rest.filter(tag => tag.startsWith('+')).map(clean)
      .concat((Array.isArray(f.add) ? f.add : f.add ? [f.add] : []).map(clean));
    // parseArgv turns a bare "-smoke" into flags.smoke = true.
    const remove = rest.filter(tag => tag.startsWith('-')).map(clean)
      .concat((Array.isArray(f.remove) ? f.remove : f.remove ? [f.remove] : []).map(clean))
      .concat(Object.entries(ctx.flags ?? {}).filter(([key, value]) => value === true && !RESERVED_FLAGS.has(key)).map(([key]) => clean(key)));
    if (!add.length && !remove.length) fail('E_USAGE', 'Provide at least one +tag or -tag');

    const item = readCase(project, id);
    const tags = Array.isArray(item.data.tags) ? item.data.tags.map(String) : [];
    const updated = {
      ...item.data,
      tags: [...new Set([...tags.filter(tag => !remove.includes(tag.toLowerCase())), ...add])],
    };
    writeYaml(item.file, updated);
    indexCases(project, [{ data: updated, rel: item.rel }]);
    return { id, tags: updated.tags, added: add, removed: remove, file: item.file };
  },
};
