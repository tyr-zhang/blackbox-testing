import path from 'node:path';
import { runId } from '../lib/ids.js';
import { fail } from '../lib/cli/errors.js';
import { readJson, ensureDir, writeJson } from '../lib/project/fsutil.js';
import { loadEnv, enforceProductionPolicy, effectiveFlags } from '../lib/env/config.js';
import { selectCases } from '../lib/runner/select.js';
import { executeRun } from '../lib/runner/execute.js';

export const spec = {
  path: ['run'],
  description: 'Execute selected black-box cases against an environment and write a report.',
  async run(ctx, { tokens, flags: rawFlags }) {
    const flags = effectiveFlags(rawFlags);
    const project = ctx.requireProject();
    const envName = flags.env ?? ctx.config?.default_env ?? 'local';
    const env = loadEnv(project, envName);
    enforceProductionPolicy(env, flags, { command: 'run', config: ctx.config ?? {} });

    const { selected, skipped } = selectCases({ project, envName, flags, warn: message => ctx.warn(message) });
    const id = runId();
    if (!selected.length) {
      return {
        run_id: id, env: envName, status: 'pass',
        summary: { total: 0, passed: 0, failed: 0, skipped: skipped.length, quarantined: 0, duration_ms: 0 },
        skipped, report_path: null,
      };
    }

    const outcome = await executeRun(ctx, {
      envName, env, cases: selected, runId: id, flags,
      timeoutMs: flags['timeout-ms'] ? Number(flags['timeout-ms']) : undefined,
    });

    if (flags.out) {
      const out = path.resolve(ctx.cwd, String(flags.out));
      ensureDir(out);
      writeJson(path.join(out, 'report.json'), readJson(path.join(project, outcome.report_path)));
      outcome.report_path = path.join(out, 'report.json');
    }

    if (outcome.status === 'fail') {
      fail('E_RUN', `run ${id}: ${outcome.summary.failed} case(s) failed`, {
        run_id: id,
        report: outcome.summary,
        report_path: outcome.report_path,
      });
    }
    if (flags.format === 'text') {
      return ctx.t('cli.run.textSummary', {
        id,
        passed: outcome.summary.passed,
        total: outcome.summary.total,
        failed: outcome.summary.failed,
        report_path: outcome.report_path,
      });
    }
    return {
      run_id: id,
      env: envName,
      status: 'pass',
      summary: outcome.summary,
      report_path: outcome.report_path,
      report_dir: outcome.report_dir,
      run_token: outcome.run_token,
      teardown: outcome.teardown,
    };
  },
};
