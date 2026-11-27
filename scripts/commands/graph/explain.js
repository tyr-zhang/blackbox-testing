import path from 'node:path';
import { commandArgs } from '../../lib/catalog/args.js';
import { readJson } from '../../lib/project/fsutil.js';
import { assertRepoSafe, explainChain, requestedRepo } from '../../lib/graph/adapter.js';
import { confidenceDistribution } from '../../lib/graph/snapshot.js';

export const spec = {
  path: ['graph', 'explain'],
  description: 'Explain backend selection, skips and confidence distribution.',
  async run(ctx, args) {
    const { flags, tokens } = commandArgs(ctx, args);
    let repo = requestedRepo(ctx, { flags, tokens }, { allowToken: true });
    const project = ctx.project;
    const snapshotPath = project ? path.join(project, 'evidence', 'graph-snapshot.json') : null;
    const snapshot = snapshotPath ? readJson(snapshotPath, null) : null;
    if (!repo) repo = snapshot?.repo ?? null;
    if (!repo) return { backend: null, chain: [], files_scanned: 0, files_skipped: 0, skip_reasons: {} };
    if (project) assertRepoSafe(repo, project);
    const backend = flags.backend ?? ctx.config?.scan?.backend ?? 'auto';
    const noFallback = flags.fallback === false || Boolean(ctx.config?.scan?.no_fallback);
    const chain = explainChain(repo, backend, noFallback);
    const used = chain.find(step => step.status === 'used')?.backend ?? snapshot?.backend ??
      chain.filter(step => step.available).at(-1)?.backend ?? 'builtin';
    return {
      backend: used,
      chain,
      files_scanned: snapshot?.files_scanned ?? 0,
      files_skipped: snapshot?.files_skipped?.length ?? 0,
      skip_reasons: summarize((snapshot?.files_skipped ?? [])),
      confidence_distribution: snapshot ? (snapshot.confidence_distribution ?? confidenceDistribution(snapshot)) : null,
      snapshot: snapshot ? path.relative(project, snapshotPath) : null,
      repo,
    };
  },
};

function summarize(items) {
  const out = {};
  for (const item of items) out[item.reason] = (out[item.reason] ?? 0) + 1;
  return out;
}
