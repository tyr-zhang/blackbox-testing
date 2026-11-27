import path from 'node:path';
import fs from 'node:fs';
import { fail } from '../cli/errors.js';
import { readJson } from '../project/fsutil.js';
import { BuiltinAdapter } from './builtin.js';
import { CodegraphCliAdapter } from './codegraph-cli.js';
import { GraphifyFileAdapter, detectGraphifyFile } from './graphify-file.js';
import { LspAdapter, detectLspConfig } from './lsp.js';
import { normalizeSnapshot } from './snapshot.js';
import { cacheDir } from './cache.js';

export const BACKENDS = ['codegraph-cli', 'graphify-file', 'lsp', 'builtin'];

export function getAdapter(name = 'builtin') {
  switch (name) {
    case 'auto': return new BuiltinAdapter();
    case 'codegraph-cli': return new CodegraphCliAdapter();
    case 'graphify-file': return new GraphifyFileAdapter();
    case 'lsp': return new LspAdapter();
    case 'builtin': return new BuiltinAdapter();
    default: fail('E_USAGE', `Unknown graph backend: ${name}`);
  }
}

export function backendChain(requested = 'auto', noFallback = false) {
  const backend = requested === true || !requested ? 'auto' : String(requested);
  if (backend !== 'auto' && !BACKENDS.includes(backend)) fail('E_USAGE', `Unknown graph backend: ${backend}`);
  if (backend === 'auto') {
    return BACKENDS.map(name => ({ backend: name, reason: name === 'builtin' ? 'final fallback (always available)' : 'auto fallback chain' }));
  }
  const rest = noFallback ? [] : BACKENDS.filter(name => name !== backend).map(name => ({ backend: name, reason: 'fallback after explicit backend' }));
  return [{ backend, reason: 'explicitly requested' }, ...rest];
}

export function assertRepoSafe(repo, project = null) {
  if (!repo) fail('E_USAGE', 'Missing --repo <dir>');
  const absolute = path.resolve(String(repo));
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
    fail('E_NOT_FOUND', `Repository directory not found: ${absolute}`);
  }
  if (project) {
    const projectAbs = path.resolve(project);
    const intoRepo = path.relative(absolute, projectAbs);
    const intoProject = path.relative(projectAbs, absolute);
    const inside = p => p === '' || (!p.startsWith('..') && !path.isAbsolute(p));
    if (inside(intoRepo) || inside(intoProject)) {
      fail('E_UNSAFE', 'The system-under-test repository and the test project must be separate directories; refusing to write into the repo', {
        repo: absolute, project: projectAbs,
      });
    }
  }
  return absolute;
}

function availability(backend, repo) {
  switch (backend) {
    case 'codegraph-cli': {
      const adapter = new CodegraphCliAdapter();
      return adapter.available() ? null : 'codegraph CLI not detected at ~/.local/bin/codegraph (or PATH)';
    }
    case 'graphify-file':
      return detectGraphifyFile(repo) ? null : 'no graphify graph export found in repo';
    case 'lsp':
      return detectLspConfig(repo) ? null : 'no .lsp.json in repo';
    case 'builtin':
      return null;
    default:
      return `unknown backend ${backend}`;
  }
}

export function explainChain(repo, requested = 'auto', noFallback = false) {
  return backendChain(requested, noFallback).map(step => {
    const nativeSkip = step.backend === 'codegraph-cli' && requested !== 'codegraph-cli'
      ? 'native codegraph indexing writes .codegraph into the SUT; auto mode keeps the SUT read-only'
      : null;
    const reason = nativeSkip ?? availability(step.backend, repo);
    return { ...step, available: !reason, skip_reason: reason };
  });
}

export async function indexWithFallback(repo, opts = {}) {
  const safeRepo = assertRepoSafe(repo, opts.project ?? null);
  const noFallback = Boolean(opts.noFallback);
  const chain = backendChain(opts.backend ?? 'auto', noFallback);
  const report = [];
  for (const step of chain) {
    if (step.backend === 'codegraph-cli' && opts.backend !== 'codegraph-cli') {
      report.push({
        backend: step.backend, status: 'skipped', requested: step.reason,
        reason: 'native codegraph indexing writes .codegraph into the SUT; auto mode keeps the SUT read-only',
      });
      continue;
    }
    const reason = availability(step.backend, safeRepo);
    if (reason) {
      report.push({ backend: step.backend, status: 'skipped', reason, requested: step.reason });
      continue;
    }
    const adapter = getAdapter(step.backend);
    try {
      const nativeDir = step.backend === 'codegraph-cli' && opts.project
        ? path.join(cacheDir(opts.project), `native-${opts.config_hash ?? 'default'}`)
        : null;
      const snapshot = await adapter.index(safeRepo, { ...opts, repo: safeRepo, chain: report, native_copy_dir: nativeDir });
      report.push({ backend: step.backend, status: 'used', reason: null, requested: step.reason });
      snapshot.chain = report;
      snapshot.backend = step.backend;
      return { snapshot, chain: report, backend: step.backend, adapter };
    } catch (err) {
      report.push({ backend: step.backend, status: 'failed', reason: err.message, requested: step.reason });
      if (noFallback) fail('E_INFRA', `Backend ${step.backend} failed and fallback is disabled: ${err.message}`, { chain: report });
    }
  }
  fail('E_INFRA', `No graph backend could index ${safeRepo}`, { chain: report });
}

export function requestedRepo(ctx, args = {}, { allowToken = false } = {}) {
  const flags = args.flags ?? ctx.flags ?? {};
  return flags.repo ?? (allowToken ? args.tokens?.[0] : null) ?? ctx.config?.scan?.repo ?? null;
}

export function loadSnapshot(project) {
  const data = readJson(path.join(project, 'evidence', 'graph-snapshot.json'), null);
  if (!data) fail('E_NOT_FOUND', 'No graph snapshot: run bb graph index first');
  return normalizeSnapshot(data);
}
