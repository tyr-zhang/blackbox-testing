#!/usr/bin/env node
// Stop / SubagentStop hook: append a short, sanitized decision record to the
// test project journal. Never blocks the stop and never logs secret values.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setLocale, resolveLocale, t } from '../scripts/lib/i18n/index.js';

function localeFor(event) {
  let locale;
  try {
    locale = resolveLocale({ flag: event?.locale, env: process.env });
  } catch {
    locale = resolveLocale({ env: process.env });
  }
  setLocale(locale);
  return locale;
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function findProject(cwd) {
  let dir = path.resolve(String(cwd || process.cwd()));
  for (;;) {
    if (fs.existsSync(path.join(dir, 'config.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function sanitize(text, locale) {
  const redacted = t('hook.journal.redacted', {}, locale);
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .replace(/(token|password|passwd|secret|api[_-]?key|authorization)\s*[:=]\s*\S+/gi, (_, name) => `${name}=${redacted}`)
    .trim()
    .slice(0, 200);
}

function journal(event) {
  const locale = localeFor(event);
  const project = findProject(event.cwd ?? process.cwd());
  if (!project) return emit({});
  const session = String(event.session_id ?? 'none');
  const record = {
    ts: new Date().toISOString(),
    event: event.hook_event_name,
    session: crypto.createHash('sha256').update(session).digest('hex').slice(0, 12),
    summary: sanitize(event.last_assistant_message ?? event.prompt ?? event.message ?? '', locale),
  };
  const dir = path.join(project, 'state');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'journal.jsonl'), `${JSON.stringify(record)}\n`, { mode: 0o600 });
  emit({});
}

try {
  const event = JSON.parse((await readStdin()) || '{}');
  if (event.hook_event_name === 'Stop' || event.hook_event_name === 'SubagentStop') journal(event);
  else emit({});
} catch {
  emit({}); // the stop must never fail because of journaling
}
