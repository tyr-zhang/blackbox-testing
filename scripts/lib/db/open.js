import path from 'node:path';
import { Database } from '../deps.js';
import { ensureDir } from '../project/fsutil.js';
import { initSchema } from './schema.js';

export function openDb(project) {
  const dir = path.join(project, 'state');
  ensureDir(dir);
  const db = new (Database())(path.join(dir, 'blackbox.sqlite'));
  db.pragma('journal_mode = WAL');
  initSchema(db);
  return db;
}
