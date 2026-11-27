import { execFileSync } from 'node:child_process';
import { loadConfig, loadEntries } from '../project/config.js';
import { openDb } from '../db/open.js';
import { entrySignature } from '../ids.js';
import { caseFiles } from './store.js';

export function changedFiles(project, since) {
  if (!since) return [];
  try {
    return execFileSync('git', ['diff', '--name-only', since, '--', 'cases', 'catalog', 'config.yaml'], {
      cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).split('\n').map(line => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

// Read-only report: compares catalog signatures with the last indexed snapshot
// and annotates cases touched by a git range.
export function detectDrift(project, { since = null } = {}) {
  const config = loadConfig(project);
  const entries = loadEntries(project);
  const cases = caseFiles(project);
  const files = changedFiles(project, since);
  const db = openDb(project);
  try {
    const indexed = new Map(db.prepare('SELECT id, signature FROM entries').all().map(row => [row.id, row.signature]));
    const entryDrift = entries
      .filter(entry => indexed.has(entry.id) && indexed.get(entry.id) !== (entry.signature ?? entrySignature(entry)))
      .map(entry => ({ id: entry.id, kind: 'entry-signature-changed' }));
    const signatureChanges = new Set(entryDrift.map(item => item.id));
    const caseDrift = cases
      .filter(item => signatureChanges.has(item.data.entry_id)
        || (item.data.depends_on_contract && item.data.depends_on_contract !== config.contract_version)
        || files.some(file => file === item.rel || file.endsWith(`/${item.id}.yaml`)))
      .map(item => ({
        id: item.id,
        file: item.rel,
        kind: signatureChanges.has(item.data.entry_id) ? 'contract-stale' : 'changed-since-ref',
      }));
    return { since: since ?? null, changed_files: files, entries: entryDrift, cases: caseDrift, count: entryDrift.length + caseDrift.length };
  } finally {
    db.close();
  }
}
