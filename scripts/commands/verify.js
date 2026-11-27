import { runId } from '../lib/ids.js';
import { loadEnv, enforceProductionPolicy, effectiveFlags } from '../lib/env/config.js';
import { selectCases } from '../lib/runner/select.js';
import { executeRun } from '../lib/runner/execute.js';

export const spec = {
  path: ['verify'],
  description: 'Read-only compatibility verification of portable cases after a rewrite.',
  async run(ctx, { tokens, flags: rawFlags }) {
    const flags = effectiveFlags(rawFlags);
    const project = ctx.requireProject();
    const envName = flags.env ?? ctx.config?.default_env ?? 'local';
    const env = loadEnv(project, envName);
    enforceProductionPolicy(env, flags, { command: 'verify', config: ctx.config ?? {} });
    const tag = flags.tag ?? 'portable';
    const { selected, skipped } = selectCases({ project, envName, flags, tag, warn: message => ctx.warn(message) });
    const id = runId();
    const outcome = selected.length
      ? await executeRun(ctx, {
        envName, env, cases: selected, runId: id, flags, tag,
        verify: true, noWrite: flags['no-write'] === true,
      })
      : { results: [], report_path: null, summary: { total: 0, passed: 0, failed: 0 }, status: 'pass' };

    const byCase = new Map(outcome.results.map(result => [result.case_id, result]));
    const matrix = selected.map(testCase => {
      const result = byCase.get(testCase.id);
      const passed = result?.verdict === 'pass';
      return {
        entry_id: testCase.entry_id,
        status: passed ? 'compatible' : 'incompatible',
        reason: passed ? 'portable case passed' : String(result?.message ?? result?.verdict ?? 'unknown failure'),
      };
    });
    for (const item of skipped) matrix.push({ entry_id: item.entry_id ?? item.case_id, status: 'skipped', reason: item.reason });

    return {
      matrix,
      passed: matrix.filter(item => item.status === 'compatible').length,
      failed: matrix.filter(item => item.status === 'incompatible').length,
      run_id: id,
      report_path: outcome.report_path,
    };
  },
};
