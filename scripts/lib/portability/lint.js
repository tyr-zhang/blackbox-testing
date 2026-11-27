import path from 'node:path';
import { loadConfig, loadEntries } from '../project/config.js';
import { projectPath } from '../project/paths.js';
import { readYaml } from '../project/fsutil.js';
import { validate as schemaValidate } from '../schema/registry.js';
import { caseFiles } from '../cases/store.js';
import {
  RULES, violation, forbiddenFieldViolations, requestViolations,
  oracleViolations, contractViolations,
} from './rules.js';
import { lintDrivers, loadDriversManifest } from './drivers.js';

export function lintCase(testCase, { entries = [], config = {}, file = null, portable = true } = {}) {
  const found = [];
  const schema = schemaValidate('case', testCase);
  if (!schema.ok) {
    found.push(violation(testCase, file, RULES.schema,
      `case schema violation: ${schema.errors.map(e => `${e.instancePath} ${e.message}`).join('; ')}`));
  }
  found.push(...forbiddenFieldViolations(testCase, file));
  if (!portable) return found;

  const entry = entries.find(item => item.id === testCase?.entry_id);
  found.push(...requestViolations(testCase, file, entry, entries));
  found.push(...oracleViolations(testCase, file, entry, entries));
  found.push(...contractViolations(testCase, file, entry, config));
  return found;
}

export function lintProject(project, {
  file = null, driversManifest = null, portable = true, config = null,
} = {}) {
  const cfg = config ?? loadConfig(project);
  const entries = loadEntries(project);
  const manifest = loadDriversManifest(project, driversManifest);
  let cases;
  if (file) {
    const abs = projectPath(project, file);
    const data = readYaml(abs);
    if (!data) throw Object.assign(new Error(`Empty case file: ${file}`), { code: 'E_SCHEMA' });
    cases = [{ file: path.relative(project, abs), rel: path.relative(project, abs), data }];
  } else {
    cases = caseFiles(project);
  }

  const violations = cases.flatMap(item => lintCase(item.data, {
    entries, config: cfg, file: item.file ?? item.rel, portable,
  }));
  violations.push(...lintDrivers(project, manifest));
  return { violations, count: violations.length, checked: cases.length };
}
