// Run orchestration: provision, isolated cases, bounded concurrency, retries,
// artifacts, reports and SQLite results.
import path from 'node:path';
import { ensureDir, writeJson, writeText, gitCommit } from '../project/fsutil.js';
import { loadEntries } from '../project/config.js';
import { openDb } from '../db/open.js';
import { redact, scrub } from '../redact.js';
import { resolveVariables, loadDataFixtures, secretValues, resolveEnv } from '../env/config.js';
import { issueRunToken } from '../env/credential.js';
import { provision, createTeardown } from '../env/provision.js';
import { createDriver, withDeadline } from '../drivers/sdk.js';
import { evaluateOracles } from '../drivers/oracle.js';
import { captureFailure } from '../drivers/capture.js';
import { createRunContext, createCaseContext } from './isolation.js';
import { withRetries } from './retry.js';
import { isWriteCase } from './select.js';
import { buildReport } from '../report/build.js';
import { junitXml } from '../report/junit.js';
import { markdown } from '../report/markdown.js';
import { html } from '../report/html.js';
import { classifyFailure, ensureTriageColumn } from '../report/triage.js';

const FAILED = new Set(['assertion_failed', 'infrastructure_error', 'timeout', 'error', 'incompatible']);

function verdictFor(err) {
  if (err?.name === 'AssertionFailure') return 'assertion_failed';
  if (err?.kind === 'timeout' || /timed out/i.test(err?.message ?? '')) return 'timeout';
  if (err?.retryable === true || /ECONNREFUSED|ETIMEDOUT|503|broker/i.test(err?.message ?? '')) return 'infrastructure_error';
  return 'error';
}

export async function executeRun(ctx, { envName, env, cases, runId, flags = {}, tag, verify = false, noWrite = false, timeoutMs, compatibility = [] } = {}) {
  const project = ctx.requireProject();
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const reportRel = path.join('reports', runId);
  ensureDir(path.join(project, reportRel));

  const runContext = createRunContext(runId, { envName, flags, tag });
  const data = loadDataFixtures(project, env.fixtures?.seed ?? []);
  const resolved = resolveEnv(env, runContext ? { context: runContext, data } : { data });
  const { env: resolvedEnv, missing } = resolved;
  for (const name of missing) ctx.warn(`unresolved environment variable ${name} (value not printed)`);
  const secrets = secretValues(resolvedEnv);
  const token = issueRunToken(project, runId);
  const baseDc = {
    project, config: ctx.config ?? {}, env: resolvedEnv, run: runContext,
    warn: message => ctx.warn(message), secrets,
  };

  const provisionResult = await provision(project, resolvedEnv, { runId, context: runContext, warn: message => ctx.warn(message) });
  const teardown = createTeardown(project, resolvedEnv, { token, runId });
  const results = [];
  let teardownResult = null;

  async function executeCase(testCase) {
    const caseStart = Date.now();
    const caseContext = createCaseContext(runContext, testCase);
    const dc = { ...baseDc, run: caseContext };
    const logs = [];
    const warn = message => { logs.push(String(message)); ctx.warn(String(message)); };
    const snapshot = { correlation_id: caseContext.correlation_id, observed: null, baseline: null, messages: null, dlq: null };
    const driverCache = new Map();
    const resolvedCase = resolveVariables(testCase, { env: resolvedEnv, context: caseContext, data, processEnv: process.env });
    const request = resolvedCase.request ?? {};
    const oracleList = resolvedCase.oracle ?? [];
    const caseTimeout = Number(resolvedCase.timeout_ms ?? timeoutMs ?? resolvedEnv.timeout_ms ?? 10000);
    let prepared = null;
    let response = null;
    let error = null;
    let retries = 0;
    let verdict = 'pass';

    async function driverFor(protocol) {
      if (!driverCache.has(protocol)) driverCache.set(protocol, await createDriver(protocol, dc));
      return driverCache.get(protocol);
    }

    async function observeTarget(oracle) {
      const candidate = oracle.target
        ?? (typeof oracle.path === 'string' && !oracle.path.startsWith('$') ? oracle.path : null)
        ?? (typeof oracle.query === 'string' && !oracle.query.startsWith('$') ? oracle.query : null)
        ?? request.observe
        ?? (request.protocol === 'schedule' ? '/v1/tasks/last-run' : '/v1/orders');
      return String(candidate);
    }

    async function refresh(oracle) {
      if (['state', 'no-effect'].includes(oracle.type)) {
        try {
          const active = await driverFor(oracle.driver ?? 'observe');
          snapshot.observed = await active.observe({ path: await observeTarget(oracle), query: oracle.params, correlation_id: caseContext.correlation_id });
        } catch (err) {
          warn(`state observation failed: ${err?.message ?? err}`);
        }
      }
      if (['no-publish', 'dlq'].includes(oracle.type)) {
        try {
          const messageDriver = await driverFor('message');
          const spec = { topic: oracle.topic ?? request.topic, correlation_id: caseContext.correlation_id };
          snapshot.messages = await messageDriver.observe(spec);
          snapshot.dlq = await messageDriver.observe({ ...spec, dlq: true });
        } catch (err) {
          warn(`message observation failed: ${err?.message ?? err}`);
        }
      }
    }

    try {
      const driver = await driverFor(request.protocol ?? 'http');
      prepared = await driver.prepare(resolvedCase);
      if (oracleList.some(o => ['state', 'no-effect'].includes(o.type))) {
        await refresh({ type: 'no-effect', target: request.observe });
        snapshot.baseline = snapshot.observed;
      }
      const attempt = async () => {
        response = await withDeadline(driver.send(prepared), caseTimeout, `case ${testCase.id}`);
        await evaluateOracles(oracleList, { response, snapshot, dc, refresh });
      };
      const retried = await withRetries(attempt, {
        retries: Number(resolvedCase.retries ?? flags.retries ?? 2),
        onRetry: ({ attempt: number, error: err }) => warn(`retry ${number} after ${err?.message ?? err}`),
      });
      retries = retried.retries;
    } catch (err) {
      error = err;
      verdict = verdictFor(err);
    } finally {
      for (const driver of driverCache.values()) {
        try { await driver.cleanup(); } catch (err) { warn(`driver cleanup: ${err?.message ?? err}`); }
      }
    }

    let artifactsDir = null;
    if (FAILED.has(verdict) && !noWrite) {
      try {
        const captured = captureFailure({
          project, runId, testCase: resolvedCase, prepared, response, snapshot, error,
          logs, secrets,
        });
        artifactsDir = captured.dir;
      } catch (err) {
        warn(`artifact capture failed: ${err?.message ?? err}`);
      }
    }
    const message = String(error?.message ?? (verify ? '' : ''));
    return {
      case_id: testCase.id,
      entry_id: testCase.entry_id,
      verdict,
      duration_ms: Date.now() - caseStart,
      retries,
      artifacts_dir: artifactsDir,
      message,
      triage: FAILED.has(verdict) ? classifyFailure({ verdict, message, retries }) : null,
      tags: testCase.tags ?? [],
      prepared,
      response,
      snapshot,
      logs,
    };
  }

  try {
    const concurrency = Math.max(1, Number(flags.parallel ?? env.concurrency ?? 1));
    let cursor = 0;
    let serial = Promise.resolve();
    const worker = async () => {
      while (cursor < cases.length) {
        const testCase = cases[cursor++];
        const runOne = async () => { results.push(await executeCase(testCase)); };
        if (isWriteCase(testCase)) {
          serial = serial.then(runOne, runOne);
          await serial;
        } else {
          await runOne();
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, cases.length)) }, worker));
  } finally {
    try { teardownResult = await teardown(); } catch (err) { ctx.warn(`teardown: ${err?.message ?? err}`); }
  }

  const finishedAt = new Date().toISOString();
  const commit = gitCommit(project, true);
  const report = buildReport({
    runId, envName, commit, startedAt, finishedAt,
    results, entries: loadEntries(project), compatibility,
  });

  const safe = value => JSON.parse(scrub(JSON.stringify(redact(value)), secrets));
  writeJson(path.join(project, reportRel, 'report.json'), report);
  writeJson(path.join(project, reportRel, 'results.json'), safe(results));
  writeText(path.join(project, reportRel, 'junit.xml'), junitXml(report, safe(results)));
  writeText(path.join(project, reportRel, 'summary.md'), markdown(report, safe(results), ctx.locale));
  writeText(path.join(project, reportRel, 'report.html'), html(report, safe(results), ctx.locale));

  const db = openDb(project);
  try {
    ensureTriageColumn(db);
    db.prepare('INSERT OR REPLACE INTO runs (id, env, started_at, finished_at, status, "commit", summary_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(runId, envName, startedAt, finishedAt, report.status, commit, JSON.stringify(report.summary));
    const insert = db.prepare('INSERT OR REPLACE INTO results (id, run_id, case_id, verdict, duration_ms, retries, artifacts_dir, triage) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const result of results) {
      insert.run(`${runId}:${result.case_id}`, runId, result.case_id, result.verdict, result.duration_ms, result.retries, result.artifacts_dir ?? '', result.triage);
    }
  } finally {
    db.close();
  }

  return {
    run_id: runId,
    env: envName,
    status: report.status,
    summary: report.summary,
    report_path: path.join(reportRel, 'report.json'),
    report_dir: reportRel,
    run_token: token,
    teardown: teardownResult,
    provision: { start: provisionResult.start.status, health: provisionResult.health.ok, fixtures: provisionResult.fixtures.seeded },
    results: results.map(({ prepared, response, snapshot, logs, ...rest }) => rest),
  };
}
