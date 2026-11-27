import { openDb } from '../db/open.js';
import { loadEntries } from '../project/config.js';
import { writeYaml } from '../project/fsutil.js';
import { fail } from '../cli/errors.js';
import { entrySignature, caseFingerprint } from '../ids.js';
import { CASE_STATUSES } from '../constants.js';
import { caseFiles, readCase } from './store.js';

// Lifecycle from design §6.1. 'disable' parks a case in quarantined; it is
// kept on disk and in the index, unlike deprecate + prune.
export const TRANSITIONS = {
  draft: ['review-needed', 'active', 'deprecated'],
  'review-needed': ['active', 'draft', 'deprecated'],
  active: ['stale', 'quarantined', 'deprecated'],
  stale: ['active', 'deprecated'],
  quarantined: ['active', 'deprecated'],
  deprecated: [],
};

export function canTransition(from, to) {
  return CASE_STATUSES.includes(to) && (TRANSITIONS[from] ?? []).includes(to);
}

export function applyTransition(testCase, target, reason = 'status change', { force = false } = {}) {
  if (!canTransition(testCase.status, target) && !force) {
    fail('E_CONFLICT', `Illegal status transition ${testCase.status} -> ${target} for ${testCase.id}`);
  }
  return {
    ...testCase,
    status: target,
    stale: target === 'stale' ? true : false,
    changelog: [
      ...(Array.isArray(testCase.changelog) ? testCase.changelog : []),
      { at: new Date().toISOString(), reason },
    ],
  };
}

const CASE_COLUMNS = [
  'id', 'entry_id', 'version', 'status', 'priority', 'fingerprint', 'file',
  'signature', 'stale', 'locked', 'depends_on_contract', 'updated_at',
];

export function upsertCaseRow(db, testCase, relFile) {
  const values = [
    testCase.id,
    testCase.entry_id ?? null,
    Number.isInteger(testCase.version) ? testCase.version : 1,
    testCase.status ?? 'draft',
    testCase.priority ?? null,
    testCase.fingerprint ?? caseFingerprint(testCase),
    relFile ?? null,
    caseFingerprint(testCase),
    testCase.status === 'stale' || testCase.stale === true ? 1 : 0,
    testCase.locked === true ? 1 : 0,
    testCase.depends_on_contract ?? testCase.origin?.depends_on_contract ?? null,
    new Date().toISOString(),
  ];
  const assignments = CASE_COLUMNS.slice(1).map(c => `${c} = excluded.${c}`).join(', ');
  db.prepare(`INSERT INTO cases (${CASE_COLUMNS.join(', ')}) VALUES (${CASE_COLUMNS.map(() => '?').join(', ')}) ON CONFLICT(id) DO UPDATE SET ${assignments}`).run(...values);
}

export function upsertEntryRow(db, entry, relFile = 'catalog/entries.yaml') {
  db.prepare(`INSERT INTO entries (id, kind, identity, signature, status, file, confidence, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, identity=excluded.identity,
      signature=excluded.signature, status=excluded.status, file=excluded.file,
      confidence=excluded.confidence, updated_at=excluded.updated_at`)
    .run(entry.id, entry.kind ?? null, entry.identity ?? null, entry.signature ?? entrySignature(entry),
      entry.status ?? null, relFile, entry.confidence ?? null, new Date().toISOString());
}

export function indexCases(project, cases) {
  const db = openDb(project);
  try {
    const write = db.transaction(() => {
      for (const { data, rel } of cases) upsertCaseRow(db, data, rel);
    });
    write();
    return cases.length;
  } finally {
    db.close();
  }
}

export function reindex(project) {
  const cases = caseFiles(project);
  const entries = loadEntries(project);
  const db = openDb(project);
  try {
    const rebuild = db.transaction(() => {
      db.prepare('DELETE FROM cases').run();
      db.prepare('DELETE FROM entries').run();
      for (const { data, rel } of cases) upsertCaseRow(db, data, rel);
      for (const entry of entries) upsertEntryRow(db, entry);
    });
    rebuild();
  } finally {
    db.close();
  }
  return { cases: cases.length, entries: entries.length, indexed: cases.length + entries.length };
}

export function queryCases(project, { entry, status } = {}) {
  const db = openDb(project);
  try {
    const where = [];
    const params = [];
    if (entry) { where.push('entry_id = ?'); params.push(entry); }
    if (status) { where.push('status = ?'); params.push(status); }
    const sql = `SELECT ${CASE_COLUMNS.join(', ')} FROM cases${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id`;
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

export function transitionCase(project, id, target, reason) {
  const item = readCase(project, id);
  const updated = applyTransition(item.data, target, reason);
  writeYaml(item.file, updated);
  indexCases(project, [{ data: updated, rel: item.rel }]);
  return { before: item.data.status, after: updated.status, case: updated, file: item.file };
}
