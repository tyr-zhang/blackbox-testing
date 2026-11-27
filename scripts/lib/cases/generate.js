import path from 'node:path';
import { assertValid } from '../schema/registry.js';
import { fail } from '../cli/errors.js';
import { exists, gitCommit, readText, readYaml } from '../project/fsutil.js';
import { projectPath } from '../project/paths.js';
import { loadEntries } from '../project/config.js';
import { stripImplementation } from '../normalize.js';
import { caseId, caseFingerprint } from '../cases/id.js';
import { writeCase, findCase } from '../cases/store.js';
import { indexCases } from '../cases/state.js';
import { lintCase } from '../portability/lint.js';

export function readHandoff(ctx, source) {
  if (!source) fail('E_USAGE', 'bb cases gen requires --scenarios <handoff.json>');
  let text = source;
  if (!String(source).trimStart().startsWith('{')) {
    let file = path.isAbsolute(source) ? source : path.resolve(ctx.cwd, source);
    if (!exists(file)) file = projectPath(ctx.requireProject(), source);
    text = readText(file);
    if (text === null) fail('E_NOT_FOUND', `Scenario handoff not found: ${source}`);
  }
  let data;
  try { data = JSON.parse(text); } catch (err) {
    throw Object.assign(new Error(`Invalid scenario handoff JSON: ${err.message}`), { code: 'E_SCHEMA' });
  }
  assertValid('scenario', data);
  return data;
}

export function buildCase(handoff, scenario, config, { now = new Date().toISOString(), version = 1, changelog } = {}) {
  const scenarioKey = scenario.scenario_key;
  const testCase = {
    id: caseId({ entry_id: handoff.entry_id, scenario_key: scenarioKey, param_digest: '' }),
    entry_id: handoff.entry_id,
    version,
    title: scenario.title,
    source: 'generated',
    origin: {
      rule: scenario.origin?.rule ?? 'handoff-scenario',
      depends_on_contract: handoff.contract_version,
      scenario_key: scenarioKey,
    },
    depends_on_contract: handoff.contract_version,
    priority: scenario.priority ?? 'P1',
    tags: Array.isArray(scenario.tags) ? [...scenario.tags] : [],
    envs: Array.isArray(scenario.envs) ? [...scenario.envs] : [],
    timeout_ms: scenario.timeout_ms ?? 5000,
    status: config?.generation?.auto_approve === true ? 'active' : 'draft',
    request: stripImplementation(scenario.request),
    oracle: stripImplementation(scenario.oracle),
    cleanup: stripImplementation(scenario.cleanup ?? []),
    preconditions: (scenario.fixtures ?? []).map(fixture => ({ fixture })),
    depends_on: Array.isArray(scenario.depends_on) ? [...scenario.depends_on] : [],
    fingerprint: '',
    changelog: changelog ?? [{ at: now, reason: `generated from scenario ${scenarioKey}` }],
  };
  testCase.fingerprint = caseFingerprint(testCase);
  return testCase;
}

export function runGenerate(ctx, flags = {}) {
  const project = ctx.requireProject();
  const config = ctx.config ?? {};
  const handoff = readHandoff(ctx, flags.scenarios);
  const entries = loadEntries(project);
  let scenarios = handoff.scenarios;
  if (flags.entry) {
    if (handoff.entry_id !== flags.entry) {
      fail('E_NOT_FOUND', `Handoff entry ${handoff.entry_id} does not match --entry ${flags.entry}`);
    }
  }
  if (flags['scenario-key']) {
    scenarios = scenarios.filter(item => item.scenario_key === flags['scenario-key']);
    if (!scenarios.length) fail('E_NOT_FOUND', `No scenario named ${flags['scenario-key']}`);
  }

  const dryRun = Boolean(flags['dry-run']);
  const force = Boolean(flags.force);
  const now = new Date().toISOString();
  const commit = gitCommit(project);
  const staged = [];
  const result = {
    entry_id: handoff.entry_id,
    contract_version: handoff.contract_version,
    dry_run: dryRun,
    generated: [], updated: [], skipped: [], unchanged: [], preview: [],
  };

  for (const scenario of scenarios) {
    const id = caseId({ entry_id: handoff.entry_id, scenario_key: scenario.scenario_key, param_digest: '' });
    const existing = findCase(project, id);
    if (existing && (existing.data.source === 'manual' || existing.data.locked === true)) {
      result.skipped.push({
        id: existing.id,
        reason: existing.data.source === 'manual' ? 'manual case is never overwritten' : 'locked case is never overwritten',
      });
      continue;
    }
    const provisional = buildCase(handoff, scenario, config, { now });
    if (existing && provisional.fingerprint === existing.data.fingerprint && !force) {
      result.unchanged.push({ id, reason: 'fingerprint unchanged' });
      continue;
    }
    let testCase = provisional;
    let action = 'generated';
    if (existing) {
      const previous = existing.data;
      const changelog = [
        ...(Array.isArray(previous.changelog) ? previous.changelog : []),
        { at: now, ...(commit ? { commit } : {}), reason: `regenerated from scenario ${scenario.scenario_key}` },
      ];
      testCase = buildCase(handoff, scenario, config, { now, version: (previous.version ?? 1) + 1, changelog });
      action = 'updated';
    }

    assertValid('case', testCase);
    const violations = lintCase(testCase, { entries, config, file: `cases/${testCase.id}.yaml` });
    if (violations.length) {
      fail('E_VALIDATION', `Generated case ${testCase.id} is not portable: ${violations.map(v => v.message).join('; ')}`, { violations });
    }

    if (dryRun) {
      result.preview.push({ action, case: testCase });
      continue;
    }
    const file = writeCase(project, testCase, { force: true });
    staged.push({ data: testCase, rel: path.relative(project, file) });
    result[action].push({ id: testCase.id, file: path.relative(project, file), version: testCase.version, status: testCase.status, fingerprint: testCase.fingerprint });
  }

  if (dryRun) {
    result.preview = result.preview.map(item => ({ ...item, case: { ...item.case, changelog: item.case.changelog } }));
  } else if (staged.length) {
    indexCases(project, staged);
  }
  result.counts = {
    generated: result.generated.length,
    updated: result.updated.length,
    skipped: result.skipped.length,
    unchanged: result.unchanged.length,
    preview: result.preview.length,
  };
  return result;
}

// Kept for callers that want to inspect the exact file contents before writing.
export function previewCase(project, id) {
  const item = findCase(project, id);
  return item ? readYaml(item.file) : null;
}
