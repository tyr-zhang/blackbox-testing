import path from 'node:path';
import { fail } from '../../lib/cli/errors.js';
import { commandArgs } from '../../lib/catalog/args.js';
import { loadEntries } from '../../lib/project/config.js';
import { readJson, readYaml, writeYaml } from '../../lib/project/fsutil.js';
import { assertValid } from '../../lib/schema/registry.js';
import { sanitizeEntry } from '../../lib/catalog/entry.js';

const ENTRIES_FILE = 'catalog/entries.yaml';

function mergeSides(current = {}, incoming = {}) {
  const result = { ...current };
  for (const key of ['type', 'schema_ref']) if (incoming[key] !== undefined) result[key] = incoming[key];
  if (incoming.fields && typeof incoming.fields === 'object') {
    result.fields = { ...(result.fields ?? {}), ...incoming.fields };
  }
  for (const key of ['success', 'errors']) if (Array.isArray(incoming[key])) result[key] = incoming[key];
  return result;
}

export const spec = {
  path: ['entries', 'apply-contract'],
  description: 'Apply an observed public contract to a catalog entry.',
  async run(ctx, args) {
    const project = ctx.requireProject();
    const { flags, tokens } = commandArgs(ctx, args);
    if (!flags.file) fail('E_USAGE', 'entries apply-contract requires --file <handoff.json>');
    const file = path.resolve(ctx.cwd, String(flags.file));
    const handoff = readJson(file, null) ?? readYaml(file, null);
    if (!handoff) fail('E_NOT_FOUND', `Contract handoff not found: ${file}`);
    assertValid('handoff.contract', handoff);

    const conflicts = Array.isArray(handoff.conflicts) ? handoff.conflicts : [];
    const unresolved = conflicts.filter(conflict =>
      !conflict || typeof conflict.resolution !== 'string' || !conflict.resolution.startsWith('human-decided:')
    );
    if (unresolved.length) {
      fail('E_CONFLICT', 'Contract conflicts require resolution: human-decided:<id>', { unresolved, entry_id: handoff.entry_id });
    }

    const entries = loadEntries(project);
    const entryId = String(flags.entry ?? flags.id ?? handoff.entry_id ?? tokens[0] ?? '');
    if (flags.confirm && String(flags.confirm) !== entryId) {
      fail('E_CONFLICT', `--confirm ${flags.confirm} does not match entry ${entryId}`);
    }
    const index = entries.findIndex(e => e.id === entryId || e.identity === entryId);
    if (index < 0) fail('E_NOT_FOUND', `Entry not found: ${entryId}`);
    const current = entries[index];
    const observed = handoff.observed ?? {};
    const merged = {
      ...current,
      contract_version: String(handoff.contract_version ?? current.contract_version),
    };
    if (observed.contract && typeof observed.contract === 'object') {
      merged.contract = { ...(current.contract ?? {}) };
      for (const side of ['request', 'response']) {
        if (observed.contract[side]) merged.contract[side] = mergeSides(merged.contract[side], observed.contract[side]);
      }
    }
    if (observed.auth && typeof observed.auth === 'object') merged.auth = { ...(current.auth ?? {}), ...observed.auth };
    if (Array.isArray(observed.effects)) merged.effects = observed.effects;
    if (observed.delivery && typeof observed.delivery === 'object') merged.delivery = { ...(current.delivery ?? {}), ...observed.delivery };
    if (Array.isArray(observed.unknowns) || Array.isArray(handoff.unknowns)) {
      const additions = [...(observed.unknowns ?? []), ...(handoff.unknowns ?? [])];
      const known = new Set((current.unknowns ?? []).map(u => JSON.stringify(u)));
      merged.unknowns = [...(current.unknowns ?? [])];
      for (const item of additions) {
        const key = JSON.stringify(item);
        if (!known.has(key)) { merged.unknowns.push(item); known.add(key); }
      }
    }
    if (conflicts.length) merged.conflicts = [...(current.conflicts ?? []), ...conflicts];
    if (handoff.contract_ref) merged.contract ??= {};

    const entry = sanitizeEntry(merged, { contract_version: merged.contract_version });
    entries[index] = entry;
    writeYaml(path.join(project, ENTRIES_FILE), entries);
    return {
      entry_id: entry.id,
      contract_version: entry.contract_version,
      signature: entry.signature,
      applied: Object.keys(observed).filter(Boolean),
      conflicts: conflicts.length,
      unknowns: (entry.unknowns ?? []).length,
      entry,
    };
  },
};
