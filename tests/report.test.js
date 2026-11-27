import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bb, tempDir, writeJson } from './helpers.js';
import { YAML } from '../scripts/lib/deps.js';
import { openDb } from '../scripts/lib/db/open.js';
import { ensureTriageColumn } from '../scripts/lib/report/triage.js';
import { buildReport } from '../scripts/lib/report/build.js';
import { junitXml } from '../scripts/lib/report/junit.js';
import { markdown } from '../scripts/lib/report/markdown.js';
import { html } from '../scripts/lib/report/html.js';
import { readJson, writeYaml } from '../scripts/lib/project/fsutil.js';
import { assertValid } from '../scripts/lib/schema/registry.js';

function seedRun(project, runId) {
  const caseFile = path.join(project, 'cases', 'api', 'TC-API-0009.yaml');
  writeYaml(caseFile, {
    id: 'TC-API-0009', entry_id: 'entry:api:x', version: 1, title: 'original', source: 'manual',
    priority: 'P1', status: 'active', request: { protocol: 'http', method: 'GET', path: '/v1/orders' },
    oracle: [{ type: 'status', equals: 200 }],
  });
  const results = [
    { case_id: 'TC-API-0008', entry_id: 'entry:api:x', verdict: 'pass', duration_ms: 12, retries: 0, tags: ['smoke'] },
    { case_id: 'TC-API-0009', entry_id: 'entry:api:x', verdict: 'assertion_failed', duration_ms: 34, retries: 0, message: 'status expected 200, got 500 <script>alert(1)</script>', tags: ['smoke'], triage: 'needs-human' },
  ];
  const report = buildReport({
    runId, envName: 'local', commit: 'abc1234',
    startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z',
    results,
  });
  const dir = path.join(project, 'reports', runId);
  fs.mkdirSync(dir, { recursive: true });
  writeJson(path.join(dir, 'report.json'), report);
  writeJson(path.join(dir, 'results.json'), results);

  const db = openDb(project);
  ensureTriageColumn(db);
  db.prepare('INSERT OR REPLACE INTO runs (id, env, started_at, finished_at, status, "commit", summary_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(runId, 'local', report.started_at, report.finished_at, report.status, report.commit, JSON.stringify(report.summary));
  const insert = db.prepare('INSERT OR REPLACE INTO results (id, run_id, case_id, verdict, duration_ms, retries, artifacts_dir, triage) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const result of results) insert.run(`${runId}:${result.case_id}`, runId, result.case_id, result.verdict, result.duration_ms, result.retries, '', result.triage ?? null);
  db.close();
  return { report, results, caseFile };
}

test('JUnit, Markdown and HTML reports are generated and escaped', () => {
  const project = tempDir();
  bb(['init', '--service', 'orders'], { cwd: project });
  const root = path.join(project, 'blackbox-project');
  const runId = 'run_report_formats';
  const { report, results } = seedRun(root, runId);

  const junit = junitXml(report, results);
  assert.match(junit, /^<\?xml version="1.0"/);
  assert.match(junit, /<testsuites tests="2" failures="1"/);
  assert.match(junit, /<failure type="assertion_failed"/);
  assert.ok(!junit.includes('<script>'));

  const md = markdown(report, results);
  assert.match(md, /\| 2 \| 1 \| 1 \|/);
  assert.match(md, /TC-API-0009/);

  const page = html(report, results);
  assert.match(page, /<!doctype html>/);
  assert.match(page, /<style>/);
  assert.ok(!page.includes('<script>alert(1)</script>'));
  assert.ok(!/src="https?:/.test(page));
  assert.match(page, /&lt;script&gt;/);
});

test('report show exports formats and apply-triage updates DB and report only with safe fixes', () => {
  const project = tempDir();
  bb(['init', '--service', 'orders'], { cwd: project });
  const root = path.join(project, 'blackbox-project');
  const runId = 'run_triage_formats';
  const { caseFile } = seedRun(root, runId);

  const junit = bb(['--json', '--project', root, 'report', 'show', '--run', runId, '--format', 'junit']);
  assert.match(junit.data, /<testsuites/);
  const exported = path.join(project, 'exported.html');
  const saved = bb(['--json', '--project', root, 'report', 'show', '--run', runId, '--format', 'html', '--out', exported]);
  assert.equal(saved.data.written, exported);
  assert.match(fs.readFileSync(exported, 'utf8'), /<!doctype html>/);

  const handoffFile = path.join(project, 'handoff.json');
  writeJson(handoffFile, {
    schema: 'bb.handoff.triage/v1',
    run_id: runId,
    findings: [{
      case_id: 'TC-API-0009', category: 'case_defect', reason: 'expected status was wrong',
      suggested_fix: {
        path: 'cases/api/TC-API-0009.yaml', requires_human: false,
        patch: { title: 'corrected title' }, reason: 'fix case title',
      },
    }],
  });
  const applied = bb(['--json', '--project', root, 'report', 'apply-triage', '--file', handoffFile, '--apply-fixes']);
  assert.equal(applied.data.updated[0].category, 'case_defect');
  assert.equal(applied.data.report_updated, true);
  assert.equal(applied.data.applied_fixes[0].path, 'cases/api/TC-API-0009.yaml');
  assert.equal(applied.data.needs_human.length, 0);
  assert.equal(readJson(path.join(root, 'reports', runId, 'report.json')).failures[0].triage, 'case_defect');
  assert.equal(YAML().parse(fs.readFileSync(caseFile, 'utf8')).title, 'corrected title');
  assertValid('case', YAML().parse(fs.readFileSync(caseFile, 'utf8')));

  const db = openDb(root);
  assert.equal(db.prepare('SELECT triage FROM results WHERE run_id = ? AND case_id = ?').get(runId, 'TC-API-0009').triage, 'case_defect');
  db.close();

  writeJson(handoffFile, {
    schema: 'bb.handoff.triage/v1',
    run_id: runId,
    findings: [{
      case_id: 'TC-API-0009', category: 'case_defect', reason: 'attempt to edit business source',
      suggested_fix: { path: 'src/OrderController.java', requires_human: false, patch: { x: 1 } },
    }],
  });
  const unsafe = bb(['--json', '--project', root, 'report', 'apply-triage', '--file', handoffFile, '--apply-fixes'], { expectFail: true });
  assert.equal(unsafe.status, 2);
  assert.match(unsafe.stderr, /cases\/\*\.yaml/);
});
