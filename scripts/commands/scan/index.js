import path from 'node:path';
import { commandArgs } from '../../lib/catalog/args.js';
import { canonical, shortHash } from '../../lib/ids.js';
import { fail } from '../../lib/cli/errors.js';
import {
  readYaml, writeYaml, readJson, writeJson, readText, writeText,
  gitCommit, hashTree, exists,
} from '../../lib/project/fsutil.js';
import { loadEntries } from '../../lib/project/config.js';
import { assertValid } from '../../lib/schema/registry.js';
import {
  assertRepoSafe, requestedRepo, indexWithFallback, explainChain,
} from '../../lib/graph/adapter.js';
import { cacheKey, readCache, writeCache } from '../../lib/graph/cache.js';
import { histogram } from '../../lib/graph/confidence.js';
import { buildCatalog } from '../../lib/catalog/entry.js';
import { readEvidence, writeEvidence } from '../../lib/catalog/evidence.js';
import { diffEntries, formatDiff } from '../../lib/catalog/diff.js';

export const spec = {
  path: ['scan'],
  description: 'Discover protocol-level entries from a read-only repository.',
  async run(ctx, args) {
    const project = ctx.requireProject();
    const { flags, tokens } = commandArgs(ctx, args);
    let repo = requestedRepo(ctx, { flags, tokens }, { allowToken: true });
    let handoff = null;
    if (flags.adopt) {
      const file = path.resolve(ctx.cwd, String(flags.adopt));
      handoff = readJson(file, null) ?? readYaml(file, null);
      if (!handoff) fail('E_NOT_FOUND', `Handoff file not found: ${file}`);
      assertValid('handoff.entries', handoff);
      repo ??= handoff.repo;
    }
    repo = assertRepoSafe(repo, project);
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
      chain = indexed.chain;
      backendUsed = indexed.backend;
    }
    writeJson(path.join(project, 'evidence', 'graph-snapshot.json'), snapshot);
    writeCache(project, key, snapshot);

    const before = loadEntries(project);
    const oldEvidence = readEvidence(project);
    const runtimeIdentities = readRuntimeIdentities(ctx, flags);
    const built = buildCatalog({
      snapshot, existing: before, oldEvidence, handoff,
      contract_version: ctx.config?.contract_version ?? 'v1',
      commit, repo, runtimeIdentities, incremental: Boolean(flags.incremental),
    });
    const review = readReview(ctx, flags.confirm);
    const reviewedResult = applyReview(built.entries, review);
    const reviewed = reviewedResult.entries;
    writeYaml(path.join(project, 'catalog', 'entries.yaml'), assertValid('entry', reviewed));
    writeEvidence(project, built.evidence);
    writeContracts(project, snapshot.contracts ?? []);
    const diff = diffEntries({
      before, after: reviewed, oldEvidence, newEvidence: built.evidence,
    });

    const result = {
      repo,
      backend: backendUsed,
      cached,
      files_scanned: snapshot.files_scanned ?? 0,
      files_skipped: (snapshot.files_skipped ?? []).length,
      entries: reviewed.length,
      statuses: statusCounts(reviewed),
      confidence_histogram: histogram(built.evidence),
      added: diff.added,
      removed: diff.removed,
      contract_changed: diff.contract_changed,
      implementation_only: diff.implementation_only,
      diff,
      adopted: built.adopted,
      reviewed: reviewedResult.counts,
      low_confidence: built.lowConfidence,
      chain,
      evidence_file: 'evidence/entry-evidence.yaml',
      catalog_file: 'catalog/entries.yaml',
    };
    if (flags.explain) {
      result.explain = {
        backend: backendUsed,
        backend_chain: chain,
        files_scanned: result.files_scanned,
        files_skipped: result.files_skipped,
        skip_reasons: summarizeSkips(snapshot.files_skipped ?? []),
        confidence_histogram: result.confidence_histogram,
        signal_breakdown: built.evidence.map(record => ({
          entry_id: record.entry_id,
          confidence: record.confidence,
          signals: record.signals ?? {},
          rules: (record.evidence ?? []).map(e => e.rule),
        })),
      };
    }
    if (flags.diff) result.diff_text = formatDiff(diff);
    return result;
  },
};

function statusCounts(entries) {
  const counts = {};
  for (const entry of entries) counts[entry.status] = (counts[entry.status] ?? 0) + 1;
  return counts;
}

function summarizeSkips(skipped) {
  const counts = {};
  for (const item of skipped) counts[item.reason] = (counts[item.reason] ?? 0) + 1;
  return counts;
}

function readRuntimeIdentities(ctx, flags) {
  const file = flags['runtime-hints'] ?? ctx.config?.scan?.runtime_hints;
  if (!file) return [];
  const abs = path.resolve(ctx.cwd, String(file));
  if (!exists(abs)) return [];
  const data = readJson(abs, null) ?? readYaml(abs, null);
  if (Array.isArray(data)) return data.map(String);
  if (data && typeof data === 'object') return Object.keys(data.paths ?? data.identities ?? {});
  return [];
}

function readReview(ctx, file) {
  if (!file) return { approved: [], rejected: [] };
  const abs = path.resolve(ctx.cwd, String(file));
  if (!exists(abs)) fail('E_NOT_FOUND', `Review file not found: ${abs}`);
  const data = /\.(?:ya?ml)$/i.test(abs) ? readYaml(abs, {}) : (readJson(abs, null) ?? readYaml(abs, {}));
  if (Array.isArray(data)) {
    return {
      approved: data.filter(x => /^(approve|accept|active)$/i.test(x?.decision ?? x?.action ?? '')).map(x => x.id ?? x.entry_id).filter(Boolean),
      rejected: data.filter(x => /^(reject|deny)$/i.test(x?.decision ?? x?.action ?? '')).map(x => x.id ?? x.entry_id).filter(Boolean),
    };
  }
  const collect = value => (Array.isArray(value) ? value : value ? [value] : []).map(x => typeof x === 'string' ? x : x?.id ?? x?.entry_id).filter(Boolean);
  return {
    approved: collect(data.approved ?? data.accept ?? data.accepted),
    rejected: collect(data.rejected ?? data.reject ?? data.deny),
  };
}

function applyReview(entries, review) {
  const map = new Map(entries.map(entry => [entry.id, entry]));
  const counts = { approved: 0, rejected: 0, missing: 0 };
  for (const id of review.approved) {
    const entry = map.get(id);
    if (!entry) { counts.missing += 1; continue; }
    entry.status = 'active';
    counts.approved += 1;
  }
  for (const id of review.rejected) {
    const entry = map.get(id);
    if (!entry) { counts.missing += 1; continue; }
    entry.status = 'review-needed';
    counts.rejected += 1;
  }
  return { entries, counts };
}

function writeContracts(project, contracts) {
  const dir = path.join(project, 'catalog', 'contracts');
  for (const contract of contracts) {
    const base = path.basename(contract.file ?? 'contract').replace(/\.(yaml|yml|json|proto|graphql|gql)$/i, '');
    if (contract.data) writeJson(path.join(dir, `${base}.json`), contract.data);
    else if (contract.text) writeText(path.join(dir, `${base}${path.extname(contract.file ?? '') || '.txt'}`), contract.text);
  }
}
