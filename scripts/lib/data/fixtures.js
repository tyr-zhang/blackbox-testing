import path from 'node:path';
import { YAML } from '../deps.js';
import { listFiles, readText } from '../project/fsutil.js';
import { projectPath } from '../project/paths.js';
import { applyGenerators, lookup, newContext, resolvePlaceholders } from './resolver.js';

// data/*.yaml hold protocol-visible JSON/text fixtures only.
export function loadFixtures(project) {
  const root = projectPath(project, 'data');
  const fixtures = {};
  for (const rel of listFiles(root, { extensions: ['.yaml', '.yml'] })) {
    const parsed = YAML().parse(readText(path.join(root, rel), '') ?? '');
    if (!parsed || typeof parsed !== 'object') continue;
    const name = path.basename(rel, path.extname(rel));
    fixtures[name] = parsed;
  }
  return fixtures;
}

export function fixtureValue(fixtures, reference) {
  if (fixtures[reference] !== undefined) return fixtures[reference];
  // Named fixture first ("seed-basic.sku.default"), then merged namespace data.
  const [file, ...rest] = String(reference).split('.');
  if (fixtures[file] && rest.length) {
    const nested = lookup(fixtures[file], rest.join('.'));
    if (nested !== undefined) return nested;
  }
  return lookup(fixtures, String(reference));
}

export function resolveFixture(project, reference, context = newContext()) {
  const fixtures = loadFixtures(project);
  const raw = fixtureValue(fixtures, reference);
  if (raw === undefined) return { value: undefined, found: false, unresolved: [] };
  const counters = new Map();
  const generated = applyGenerators(raw, { context, counters });
  const state = { unresolved: [] };
  const value = resolvePlaceholders(generated, context, state);
  return { value, found: true, unresolved: state.unresolved };
}

export function resolveFixtures(project, references, context = newContext()) {
  return Object.fromEntries((references ?? []).map(ref => [ref, resolveFixture(project, ref, context)]));
}
