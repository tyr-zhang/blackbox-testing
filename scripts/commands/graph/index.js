import path from 'node:path';
import { commandArgs } from '../../lib/catalog/args.js';
import { canonical, shortHash } from '../../lib/ids.js';
import { fail } from '../../lib/cli/errors.js';
import { gitCommit, hashTree, exists, writeJson } from '../../lib/project/fsutil.js';
import { assertRepoSafe, requestedRepo, indexWithFallback } from '../../lib/graph/adapter.js';
import { cacheKey, readCache, writeCache } from '../../lib/graph/cache.js';
import { histogram } from '../../lib/graph/confidence.js';
import { confidenceDistribution } from '../../lib/graph/snapshot.js';

export const spec = {
  path: ['graph', 'index'],
  description: 'Build a read-only graph snapshot of a system-under-test repository.',
  async run(ctx, args) {
    const project = ctx.requireProject();
    const { flags, tokens } = commandArgs(ctx, args);
    const repo = assertRepoSafe(requestedRepo(ctx, { flags, tokens }, { allowToken: true }), project);
    if (!repo) fail('E_USAGE', 'graph index requires --repo <dir>');
    const backend = flags.backend ?? ctx.config?.scan?.backend ?? 'auto';
    const noFallback = flags.fallback === false || flags['no-fallback'] === true || Boolean(ctx.config?.scan?.no_fallback);
    const scope = flags.scope
      ? (Array.isArray(flags.scope) ? flags.scope : [flags.scope]).map(s => String(s).replace(/^\.\//, ''))
      : (ctx.config?.scan?.scope ?? []);
    const commit = gitCommit(repo) ?? `tree:${hashTree(repo)}`;
    const repoHash = hashTree(repo);
    const configHash = shortHash(canonical({
      scan: ctx.config?.scan ?? {}, backend, scope, noFallback, repoHash,
    }), 16);
    const key = cacheKey({ repo, commit, config_hash: configHash, backend, scope });
    const outputFile = path.join(project, 'evidence', 'graph-snapshot.json');
    let snapshot;
    let chain;
    let backendUsed;
    let cached = false;
    if (!flags.force) {
      const hit = readCache(project, key);
      if (hit) {
        snapshot = hit;
        chain = hit.chain ?? [];
        backendUsed = hit.backend ?? backend;
        cached = true;
      }
    }
    if (!snapshot) {
      const indexed = await indexWithFallback(repo, {
        project, backend, noFallback, scope, commit, config_hash: configHash,
      });
      snapshot = { ...indexed.snapshot, cache_key: key };
      delete snapshot.adapter;
      chain = indexed.chain;
      backendUsed = indexed.backend;
      writeJson(outputFile, snapshot);
      writeCache(project, key, snapshot);
    } else if (!exists(outputFile)) {
      writeJson(outputFile, snapshot);
    }
    return {
      backend: backendUsed,
      files_scanned: snapshot.files_scanned ?? 0,
      files_skipped: (snapshot.files_skipped ?? []).length,
      skip_reasons: summarizeSkips(snapshot.files_skipped ?? []),
      nodes: snapshot.nodes?.length ?? 0,
      edges: snapshot.edges?.length ?? 0,
      confidence_distribution: snapshot.confidence_distribution ?? confidenceDistribution(snapshot) ?? histogram([]),
      cached,
      chain,
      cache_key: key,
      snapshot: path.relative(project, outputFile),
      repo,
    };
  },
};

function summarizeSkips(skipped) {
  const counts = {};
  for (const item of skipped) counts[item.reason] = (counts[item.reason] ?? 0) + 1;
  return counts;
}
