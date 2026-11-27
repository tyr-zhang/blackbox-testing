// Report assembly: schema-valid report.json content and coverage summaries.
import { assertValid } from '../schema/registry.js';

const FAILED = new Set(['fail', 'assertion_failed', 'infrastructure_error', 'timeout', 'error', 'incompatible']);

export function buildReport({ runId, envName, commit = null, startedAt, finishedAt, results = [], entries = [], config = {}, compatibility = [] }) {
  const summary = {
    total: results.length,
    passed: results.filter(r => r.verdict === 'pass' || r.verdict === 'compatible').length,
    failed: results.filter(r => FAILED.has(r.verdict)).length,
    skipped: results.filter(r => r.verdict === 'skipped').length,
    quarantined: results.filter(r => r.verdict === 'quarantined').length,
    duration_ms: results.reduce((sum, r) => sum + Number(r.duration_ms ?? 0), 0),
  };
  const covered = [...new Set(results.filter(r => r.verdict !== 'skipped').map(r => r.entry_id).filter(Boolean))];
  const allEntries = [...new Set(entries.map(e => e.id).filter(Boolean))];
  const entryCoverage = {
    entries: allEntries.length,
    covered: covered.length,
    uncovered: allEntries.filter(id => !covered.includes(id)),
  };
  const dimensions = {};
  for (const result of results) {
    for (const tag of result.tags ?? []) {
      if (!dimensions[tag]) dimensions[tag] = { total: 0, passed: 0 };
      dimensions[tag].total++;
      if (result.verdict === 'pass') dimensions[tag].passed++;
    }
  }
  const dimensionCoverage = Object.fromEntries(
    Object.entries(dimensions).map(([key, value]) => [key, value.total ? Number((value.passed / value.total).toFixed(2)) : 0]),
  );
  const failures = results.filter(r => FAILED.has(r.verdict)).map(r => ({
    case_id: r.case_id,
    verdict: r.verdict,
    triage: r.triage ?? 'needs-human',
    message: String(r.message ?? '').slice(0, 2000),
    evidence: r.artifacts_dir ? { artifacts_dir: r.artifacts_dir } : {},
  }));
  const report = {
    run_id: runId,
    env: envName,
    commit,
    started_at: startedAt,
    finished_at: finishedAt,
    status: summary.failed ? 'fail' : 'pass',
    summary,
    entry_coverage: entryCoverage,
    dimension_coverage: dimensionCoverage,
    failures,
    ...(compatibility.length ? { compatibility } : {}),
    artifacts_dir: `reports/${runId}/`,
  };
  return assertValid('report', report);
}
