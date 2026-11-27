export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      kind TEXT, identity TEXT, signature TEXT, status TEXT,
      file TEXT, confidence REAL, updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY,
      entry_id TEXT, version INTEGER, status TEXT, priority TEXT,
      fingerprint TEXT, file TEXT, signature TEXT, stale INTEGER DEFAULT 0,
      locked INTEGER DEFAULT 0, depends_on_contract TEXT, updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      env TEXT, started_at TEXT, finished_at TEXT, status TEXT,
      "commit" TEXT, summary_json TEXT
    );
    CREATE TABLE IF NOT EXISTS results (
      id TEXT PRIMARY KEY,
      run_id TEXT, case_id TEXT, verdict TEXT, duration_ms INTEGER,
      retries INTEGER, artifacts_dir TEXT
    );
    CREATE TABLE IF NOT EXISTS drifts (
      id TEXT PRIMARY KEY,
      entry_id TEXT, kind TEXT, detected_at TEXT, resolved_at TEXT
    );
  `);
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('schema_version', '1');
  return db;
}
