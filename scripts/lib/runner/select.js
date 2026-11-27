// Case selection: active cases from cases/**/*.yaml, filtered by env, tags,
// entry and case id. Uses fsutil directly because loadCaseFiles() in the
// foundation currently calls an undefined fsUtil() helper.
import path from 'node:path';
import { listFiles, readYaml } from '../project/fsutil.js';
import { validate } from '../schema/registry.js';

export function loadCases(project, { warn = () => {} } = {}) {
  const root = path.join(project, 'cases');
  const out = [];
  for (const rel of listFiles(root, { extensions: ['.yaml', '.yml'] }).sort()) {
    if (path.basename(rel) === 'meta.yaml') continue;
    const file = path.join(root, rel);
    const data = readYaml(file, null);
    if (!data) continue;
    for (const item of (Array.isArray(data) ? data : [data])) {
      if (!item || typeof item !== 'object' || !item.id) continue;
      const result = validate('case', item);
      if (!result.ok) {
        warn(`skipping invalid case ${rel}: ${result.errors.map(e => `${e.instancePath} ${e.message}`).join('; ')}`);
        continue;
      }
      out.push({ ...item, file: rel });
    }
  }
  return out;
}

const PRIORITY = { P0: 0, P1: 1, P2: 2, P3: 3 };

export function selectCases({ project, envName, flags = {}, tag, warn = () => {}, cases } = {}) {
  const all = cases ?? loadCases(project, { warn });
  const requestedTags = tag ?? flags.tag ?? [];
  const tags = Array.isArray(requestedTags) ? requestedTags.map(String) : requestedTags ? [String(requestedTags)] : [];
  const selected = [];
  const skipped = [];
  for (const testCase of all) {
    if (testCase.status !== 'active') {
      skipped.push({ case_id: testCase.id, entry_id: testCase.entry_id, reason: `status ${testCase.status}` });
      continue;
    }
    const envs = testCase.envs ?? [];
    if (envs.length && !envs.includes(envName)) {
      skipped.push({ case_id: testCase.id, entry_id: testCase.entry_id, reason: `env mismatch (${envs.join(',')})` });
      continue;
    }
    if (tags.length && !tags.every(t => (testCase.tags ?? []).includes(t))) {
      skipped.push({ case_id: testCase.id, entry_id: testCase.entry_id, reason: `tag mismatch (${tags.join(',')})` });
      continue;
    }
    if (flags.entry && testCase.entry_id !== flags.entry) {
      skipped.push({ case_id: testCase.id, entry_id: testCase.entry_id, reason: `entry mismatch (${flags.entry})` });
      continue;
    }
    if (flags.case && testCase.id !== flags.case) {
      skipped.push({ case_id: testCase.id, entry_id: testCase.entry_id, reason: `case mismatch (${flags.case})` });
      continue;
    }
    selected.push(testCase);
  }
  selected.sort((a, b) => (PRIORITY[a.priority] ?? 9) - (PRIORITY[b.priority] ?? 9) || String(a.id).localeCompare(String(b.id)));
  return { selected, skipped, total: all.length };
}

export function isWriteCase(testCase = {}) {
  const request = testCase.request ?? {};
  if (request.action === 'publish' || request.action === 'fail') return true;
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(request.method ?? 'GET').toUpperCase());
}
