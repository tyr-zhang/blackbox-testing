import { validate as schemaValidate } from '../schema/registry.js';
import { loadEntries } from '../project/config.js';
import { ORACLE_TYPES } from '../constants.js';
import { projectPath } from '../project/paths.js';
import { readYaml } from '../project/fsutil.js';
import { caseFiles } from './store.js';

const PLACEHOLDER_KEY = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+$/;
const SECRET_KEY = /^[A-Z_][A-Z0-9_]*(?::-[^}]*)?$/;

export function placeholderIssues(value, trail = '', found = []) {
  if (typeof value === 'string') {
    const opens = value.split('{{').length - 1;
    const closes = value.split('}}').length - 1;
    if (opens !== closes || /\{\{[^}]*$/.test(value)) {
      found.push(`Unbalanced {{...}} placeholder in ${trail || 'value'}`);
    }
    const envOpens = (value.match(/\$\{/g) ?? []).length;
    const envComplete = (value.match(/\$\{[^}]*\}/g) ?? []).length;
    if (envOpens !== envComplete) {
      found.push(`Unbalanced \${...} secret reference in ${trail || 'value'}`);
    }
    for (const match of value.matchAll(/\{\{([^{}]*)\}\}/g)) {
      if (!PLACEHOLDER_KEY.test(match[1].trim())) found.push(`Invalid placeholder {{${match[1]}}} in ${trail || 'value'}`);
    }
    for (const match of value.matchAll(/\$\{([^}]*)\}/g)) {
      if (!SECRET_KEY.test(match[1])) found.push(`Invalid secret reference \${${match[1]}} in ${trail || 'value'}`);
    }
    return found;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => placeholderIssues(item, `${trail}[${i}]`, found));
    return found;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) placeholderIssues(item, trail ? `${trail}.${key}` : key, found);
  }
  return found;
}

export function validateCaseObject(testCase, { entryIds = new Set() } = {}) {
  const violations = [];
  const schema = schemaValidate('case', testCase);
  if (!schema.ok) {
    violations.push({
      case_id: testCase?.id ?? null,
      rule: 'schema',
      message: schema.errors.map(e => `${e.instancePath} ${e.message}${e.params?.additionalProperty ? ` (${e.params.additionalProperty})` : ''}`).join('; '),
    });
  }
  if (testCase?.entry_id && !entryIds.has(testCase.entry_id)) {
    violations.push({ case_id: testCase.id, rule: 'entry-ref', message: `Unknown entry_id ${testCase.entry_id}` });
  }
  for (const issue of placeholderIssues(testCase)) {
    violations.push({ case_id: testCase?.id ?? null, rule: 'placeholder', message: issue });
  }
  for (const oracle of Array.isArray(testCase?.oracle) ? testCase.oracle : []) {
    if (!ORACLE_TYPES.includes(oracle?.type)) {
      violations.push({ case_id: testCase.id, rule: 'oracle-type', message: `Unknown oracle type ${oracle?.type}` });
    }
  }
  return violations;
}

export function validateCases(project, { file = null } = {}) {
  const entryIds = new Set(loadEntries(project).map(entry => entry.id));
  let cases;
  if (file) {
    const abs = projectPath(project, file);
    const data = readYaml(abs);
    if (!data) throw Object.assign(new Error(`Empty case file: ${file}`), { code: 'E_SCHEMA' });
    cases = [{ id: data.id ?? null, file: file, data }];
  } else {
    cases = caseFiles(project).map(item => ({ id: item.id, file: item.rel, data: item.data }));
  }

  const violations = [];
  const fingerprints = new Map();
  for (const item of cases) {
    for (const issue of validateCaseObject(item.data, { entryIds })) {
      violations.push({ ...issue, file: item.file });
    }
    if (item.data?.fingerprint) {
      const previous = fingerprints.get(item.data.fingerprint);
      if (previous && previous !== item.id) {
        violations.push({
          case_id: item.id, file: item.file, rule: 'duplicate-fingerprint',
          message: `Fingerprint ${item.data.fingerprint} is already used by ${previous}`,
        });
      } else {
        fingerprints.set(item.data.fingerprint, item.id);
      }
    }
  }
  return { checked: cases.length, violations, count: violations.length };
}
