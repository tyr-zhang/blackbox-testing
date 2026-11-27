import path from 'node:path';
import { shortHash, canonical } from '../ids.js';
import { ensureDir, exists, readJson, writeJson } from '../project/fsutil.js';

export function cacheKey({ repo, commit, config_hash, backend, scope = [] }) {
  return shortHash(canonical({ repo, commit, config_hash, backend, scope }), 16);
}

export function cacheDir(project) {
  return process.env.CLAUDE_PLUGIN_DATA
    ? path.join(process.env.CLAUDE_PLUGIN_DATA, 'bb-cache', 'graph')
    : path.join(project, 'state', 'graph-cache');
}

export function cacheFile(project, key) {
  return path.join(cacheDir(project), `${key}.json`);
}

export function readCache(project, key) {
  const file = cacheFile(project, key);
  if (!exists(file)) return null;
  try {
    const snapshot = readJson(file, null);
    if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.nodes)) return null;
    return snapshot;
  } catch {
    return null;
  }
}

export function writeCache(project, key, snapshot) {
  ensureDir(cacheDir(project));
  const file = cacheFile(project, key);
  writeJson(file, { ...snapshot, cache_key: key });
  return file;
}
