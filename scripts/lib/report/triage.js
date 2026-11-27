// Failure classification and handoff triage application. Fixes may only
// touch cases/*.yaml and only when explicitly marked as not needing a human.
import path from 'node:path';
import { readJson, writeJson, readYaml, writeYaml } from '../project/fsutil.js';
import { assertValid } from '../schema/registry.js';
import { fail } from '../cli/errors.js';
import { openDb } from '../db/open.js';

const ALLOWED_PATCH_FIELDS = new Set(['title', 'priority', 'tags', 'timeout_ms', 'status', 'oracle', 'request', 'depends_on', 'fingerprint']);

// Foundation db/schema.js has no triage column; add it idempotently at runtime.
export function ensureTriageColumn(db) {
  const columns = db.prepare('PRAGMA table_info(results)').all().map(c => c.name);
  if (!columns.includes('triage')) db.exec('ALTER TABLE results ADD COLUMN triage TEXT');
  return db;
}

export function classifyFailure(result = {}) {
  if (result.verdict === 'quarantined') return 'flaky';
  if (result.verdict === 'infrastructure_error' || result.verdict === 'timeout' || /ECONNREFUSED|503|broker|timed out/i.test(result.message ?? '')) return 'infrastructure';
  if (/placeholder|unresolved|template|fixture|unique|conflict/i.test(result.message ?? '')) return 'case_defect';
  if (result.verdict === 'assertion_failed' || result.verdict === 'incompatible') return 'product_bug_candidate';
  return 'needs-human';
}

function fixPaths(fix) {
  const paths = [];
  if (typeof fix?.path === 'string') paths.push(fix.path);
  if (typeof fix?.target === 'string') paths.push(fix.target);
  for (const file of fix?.files ?? []) if (typeof file?.path === 'string') paths.push(file.path);
  return [...new Set(paths)];
}

function assertSafeFix(fix) {
  const paths = fixPaths(fix);
  if (!paths.length) fail('E_UNSAFE', 'suggested_fix must declare a cases/ path');
  for (const raw of paths) {
    const normalized = path.posix.normalize(String(raw).replace(/\\/g, '/'));
    if (normalized.startsWith('/') || normalized.includes('..') || !normalized.startsWith('cases/') || !/\.ya?ml$/.test(normalized)) {
      fail('E_UNSAFE', `Auto-fix is limited to cases/*.yaml: ${raw}`);
    }
  }
  return paths;
}

function applyOneFix(project, fix) {
  const paths = assertSafeFix(fix);
  if (fix.requires_human !== false) return { needs_human: true, reason: 'suggested_fix requires_human is not false', paths };
  const patch = fix.patch ?? fix.changes ?? null;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { needs_human: true, reason: 'suggested_fix has no object patch', paths };
  const unknown = Object.keys(patch).filter(key => !ALLOWED_PATCH_FIELDS.has(key));
  if (unknown.length) fail('E_UNSAFE', `Auto-fix fields outside cases are not allowed: ${unknown.join(',')}`);
  const file = path.resolve(project, paths[0]);
  const original = readYaml(file, null);
  if (!original || typeof original !== 'object') return { needs_human: true, reason: 'case file missing or invalid', paths };
  const updated = { ...original, ...patch };
  try { assertValid('case', updated); } catch (err) {
    return { needs_human: true, reason: `patched case would be invalid: ${err.message}`, paths };
  }
  writeYaml(file, updated);
  return { applied: true, path: paths[0], fields: Object.keys(patch), reason: fix.reason ?? '' };
}

export function applyTriage({ project, handoff, applyFixes = false }) {
  assertValid('handoff.triage', handoff);
  const runId = handoff.run_id;
  const db = openDb(project);
  try {
    ensureTriageColumn(db);
    const run = db.prepare('SELECT id FROM runs WHERE id = ?').get(runId);
    if (!run) fail('E_NOT_FOUND', `Run not found: ${runId}`);
    const update = db.prepare('UPDATE results SET triage = ? WHERE run_id = ? AND case_id = ?');
    const updated = [];
    for (const finding of handoff.findings) {
      const info = update.run(finding.category, runId, finding.case_id);
      updated.push({ case_id: finding.case_id, category: finding.category, rows: info.changes });
    }
    const reportPath = path.join(project, 'reports', runId, 'report.json');
    let reportUpdated = false;
    if (readJson(reportPath)) {
      const report = readJson(reportPath);
      for (const failure of report.failures ?? []) {
        const finding = handoff.findings.find(f => f.case_id === failure.case_id);
        if (finding) failure.triage = finding.category;
      }
      writeJson(reportPath, report);
      reportUpdated = true;
    }
    const needs_human = [];
    const fixes = [];
    for (const finding of handoff.findings) {
      if (!finding.suggested_fix) continue;
      if (!applyFixes) {
        needs_human.push({ case_id: finding.case_id, reason: 'pass --apply-fixes to apply suggested patches' });
        continue;
      }
      const result = applyOneFix(project, finding.suggested_fix);
      if (result.needs_human) needs_human.push({ case_id: finding.case_id, reason: result.reason });
      else fixes.push({ case_id: finding.case_id, ...result });
    }
    return { run_id: runId, updated, report_updated: reportUpdated, needs_human, applied_fixes: fixes };
  } finally {
    db.close();
  }
}
