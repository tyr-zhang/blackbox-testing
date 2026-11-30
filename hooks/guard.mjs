#!/usr/bin/env node
// Plugin-level PreToolUse/PostToolUse guard. Reads hook JSON on stdin, writes
// hook JSON on stdout. Fails open: any ambiguity results in no decision.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setLocale, resolveLocale, t } from '../scripts/lib/i18n/index.js';

let locale = 'en';

function detectLocale(tokens = []) {
  const fromCommand = flagValue(tokens, ['--locale']);
  try {
    locale = resolveLocale({ flag: fromCommand, env: process.env });
  } catch {
    locale = resolveLocale({ env: process.env }); // invalid command flag must not block
  }
  setLocale(locale);
  return locale;
}

const OPERATORS = new Set(['&&', '||', '|', ';', '>', '>>', '>|', '<', '<<', '&']);
const SECRET_WORD = /(token|password|passwd|secret|api[_-]?key|credential|authorization|cookie)/i;
const SECRET_FILE = /^\.env(\..+)?$/;
const WRITE_COMMANDS = new Set([
  'rm', 'mv', 'cp', 'touch', 'tee', 'mkdir', 'rmdir', 'chmod', 'chown',
  'unlink', 'shred', 'dd', 'install',
]);
const GIT_WRITES = new Set(['add', 'commit', 'push', 'clean', 'reset', 'checkout', 'restore', 'stash']);
const NETWORK_COMMANDS = new Set(['curl', 'wget', 'http', 'https', 'nc', 'ncat']);

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// Shell-ish tokenizer: words plus operators. Quotes group words but their
// contents are still inspected (e.g. mysql -e "DROP TABLE ...").
function tokenize(command) {
  const tokens = [];
  let current = '';
  let quoted = false;
  let quote = null;
  let started = false;
  const flush = () => {
    if (started) tokens.push({ value: current, quoted, op: false });
    current = ''; quoted = false; started = false;
  };
  const text = String(command ?? '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      if (ch === '\\' && quote !== "'" && i + 1 < text.length) {
        current += text[++i]; continue;
      }
      current += ch; continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; quoted = true; started = true; continue; }
    if (ch === '\\' && i + 1 < text.length) { current += text[++i]; started = true; continue; }
    if (/\s/.test(ch)) { flush(); continue; }
    if (OPERATORS.has(ch)) {
      flush();
      const pair = text.slice(i, i + 2);
      if (OPERATORS.has(pair)) { tokens.push({ value: pair, quoted: false, op: true }); i++; }
      else tokens.push({ value: ch, quoted: false, op: true });
      continue;
    }
    current += ch; started = true;
  }
  flush();
  return tokens;
}

const words = (tokens) => tokens.filter(t => !t.op).map(t => t.value);

function flagValue(tokens, names) {
  for (let i = 0; i < tokens.length; i++) {
    for (const name of names) {
      if (tokens[i].op) continue;
      if (tokens[i].value === name && tokens[i + 1] && !tokens[i + 1].op) return tokens[i + 1].value;
      if (tokens[i].value.startsWith(`${name}=`)) return tokens[i].value.slice(name.length + 1);
    }
  }
  return undefined;
}

function hasFlag(tokens, name) {
  return tokens.some(t => !t.op && (t.value === name || t.value.startsWith(`${name}=`)));
}

function expandHome(value) {
  const text = String(value ?? '');
  if (text === '~') return os.homedir();
  if (text.startsWith('~/')) return path.join(os.homedir(), text.slice(2));
  return text;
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

function discoverProject(event, tokens) {
  const fromFlag = flagValue(tokens, ['--project', '-p']);
  const base = event.cwd || process.cwd();
  const candidates = [fromFlag, process.env.BB_PROJECT, event.cwd, process.env.CLAUDE_PROJECT_DIR]
    .filter(Boolean)
    .map(value => path.resolve(base, expandHome(value)));
  for (const candidate of [...candidates, base]) {
    const found = findProject(candidate);
    if (found) return found;
  }
  return null;
}

// Minimal config.yaml reader so the guard has no dependency on the CLI or yaml.
function readConfig(project) {
  try {
    const text = fs.readFileSync(path.join(project, 'config.yaml'), 'utf8');
    const config = { allowed_hosts: [], scan: { repo: null } };
    let section = null;
    const scalar = (value) => String(value).trim().replace(/^['"]|['"]$/g, '');
    for (const line of text.split('\n')) {
      if (/^\s*#/.test(line)) continue;
      const listItem = line.match(/^\s+-\s+(.+?)\s*$/);
      if (listItem && section === 'allowed_hosts') {
        config.allowed_hosts.push(scalar(listItem[1]));
        continue;
      }
      const pair = line.match(/^\s*([A-Za-z_][\w-]*):\s*(.*)$/);
      if (!pair) continue;
      const key = pair[1];
      const value = scalar(pair[2]);
      if (key === 'allowed_hosts') { section = 'allowed_hosts'; if (value) config.allowed_hosts.push(value); }
      else if (key === 'scan') section = 'scan';
      else if (section === 'scan' && key === 'repo') config.scan.repo = value;
      else section = null;
    }
    return config;
  } catch { return { allowed_hosts: [], scan: { repo: null } }; }
}

function repoPaths(project, tokens, cwd) {
  const repos = [];
  const fromFlag = flagValue(tokens, ['--repo']);
  const fromConfig = project ? readConfig(project).scan.repo : null;
  for (const value of [fromConfig, fromFlag]) {
    if (!value || value === 'null' || value === '~') continue;
    const abs = path.resolve(cwd, expandHome(value));
    if (!repos.includes(abs)) repos.push(abs);
  }
  return repos;
}

function inside(base, target, cwd) {
  const abs = path.resolve(cwd, expandHome(target));
  const rel = path.relative(path.resolve(cwd, expandHome(base)), abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function insideAny(target, bases, cwd) {
  return bases.some(base => inside(base, target, cwd));
}

function subsequence(list, sequence, after = 0) {
  let index = after;
  for (const item of sequence) {
    index = list.indexOf(item, index);
    if (index < 0) return -1;
    index++;
  }
  return index;
}

function destructiveKind(words) {
  const lower = words.map(word => word.toLowerCase());
  const rm = lower.indexOf('rm');
  if (rm >= 0 && lower.slice(rm + 1).some(flag => /^-[a-z]*r[a-z]*f|^-[a-z]*f[a-z]*r/i.test(flag))) {
    return 'rm -rf';
  }
  const volumes = lower.includes('-v') || lower.includes('--volumes');
  if (volumes && subsequence(lower, ['docker', 'compose', 'down']) >= 0) return 'docker compose down -v';
  if (volumes && lower.includes('docker-compose') && lower.includes('down')) return 'docker-compose down -v';
  const drop = lower.indexOf('drop');
  if (drop >= 0 && lower[drop + 1] === 'table') return 'DROP TABLE';
  const truncate = lower.indexOf('truncate');
  if (truncate >= 0 && (lower[truncate + 1] === 'table' || truncate === lower.length - 1)) return 'TRUNCATE';
  return null;
}

function hasSignedToken(tokens, project) {
  const token = flagValue(tokens, ['--token']);
  if (!token || !/^bbtok_[0-9a-f]{20,}$/i.test(token) || !project) return false;
  try {
    const dir = path.join(project, 'state', 'run-tokens');
    return fs.readdirSync(dir).filter(file => file.endsWith('.token'))
      .some(file => fs.readFileSync(path.join(dir, file), 'utf8').trim() === token);
  } catch { return false; }
}

function productionViolation(tokens, words) {
  if (words[0] !== 'bb' || !words.slice(1).includes('run')) return null;
  if (flagValue(tokens, ['--env']) !== 'production') return null;
  if (hasFlag(tokens, '--allow-production') && hasFlag(tokens, '--confirm')) return null;
  return t('hook.guard.production', {}, locale);
}

function secretViolation(tokens) {
  const list = words(tokens);
  for (let i = 0; i < list.length; i++) {
    const command = list[i].toLowerCase();
    if (command === 'printenv') {
      const rest = list.slice(i + 1);
      if (!rest.length || rest.some(arg => SECRET_WORD.test(arg))) return t('hook.guard.printenv', {}, locale);
    }
    if (['cat', 'head', 'tail', 'less', 'more', 'grep', 'awk', 'sed'].includes(command)) {
      if (list.slice(i + 1).some(arg => SECRET_FILE.test(path.basename(expandHome(arg))))) {
        return t('hook.guard.dotenv', {}, locale);
      }
    }
  }
  for (let i = 0; i < tokens.length - 2; i++) {
    if (tokens[i].value.toLowerCase() === 'env' && tokens[i + 1].op && tokens[i + 1].value === '|'
      && tokens[i + 2].value.toLowerCase() === 'grep'
      && tokens.slice(i + 3).some(t => SECRET_WORD.test(t.value))) {
      return t('hook.guard.envGrep', {}, locale);
    }
  }
  return null;
}

function hostViolation(tokens, project) {
  if (!project) return null;
  const allowed = readConfig(project).allowed_hosts.map(host => String(host).toLowerCase());
  if (!allowed.length || !NETWORK_COMMANDS.has(words(tokens)[0]?.toLowerCase())) return null;
  for (const token of tokens) {
    if (token.op) continue;
    const match = token.value.match(/^[a-z][a-z\d+.-]*:\/\/([^/?#\s]+)/i);
    if (!match) continue;
    let authority = match[1].split('@').pop().toLowerCase();
    let host;
    if (authority.startsWith('[')) host = authority.slice(1, authority.indexOf(']'));
    else host = authority.split(':')[0];
    if (host && !allowed.includes(host)) return t('hook.guard.host', { host }, locale);
  }
  return null;
}

function sutWriteViolation(tokens, project, cwd) {
  const repos = repoPaths(project, tokens, cwd);
  if (!repos.length) return null;
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].op && ['>', '>>', '>|'].includes(tokens[i].value) && !tokens[i + 1].op
      && insideAny(tokens[i + 1].value, repos, cwd)) {
      return t('hook.guard.sutWrite', {}, locale);
    }
  }
  const list = tokens.filter(t => !t.op);
  const lower = list.map(t => t.value.toLowerCase());
  for (let i = 0; i < lower.length; i++) {
    const command = lower[i];
    let write = WRITE_COMMANDS.has(command);
    if (command === 'git' && GIT_WRITES.has(lower[i + 1])) write = true;
    if (command === 'sed' && list.slice(i + 1, i + 4).some(t => /^-.*i/.test(t.value))) write = true;
    if (command === 'perl' && list.slice(i + 1, i + 4).some(t => /^-.*i/.test(t.value))) write = true;
    if (!write) continue;
    for (const token of list.slice(i + 1)) {
      if (token.value.startsWith('-')) continue;
      if (insideAny(token.value, repos, cwd)) return t('hook.guard.sutWriteCommand', { command }, locale);
    }
  }
  return null;
}

function deny(reason) {
  emit({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  });
}

function preToolUse(event) {
  if (event.tool_name !== 'Bash') return emit({});
  const command = event.tool_input?.command;
  if (typeof command !== 'string' || !command.trim()) return emit({});
  const tokens = tokenize(command);
  detectLocale(tokens);
  const list = words(tokens);
  // SQL is often passed as one quoted argument (mysql -e "DROP TABLE ...").
  const scanWords = list.flatMap(word => word.split(/\s+/).filter(Boolean));
  if (!list.length) return emit({});
  const cwd = event.cwd || process.cwd();
  const project = discoverProject(event, tokens);

  const production = productionViolation(tokens, list);
  if (production) return deny(production);

  const destructive = destructiveKind(scanWords);
  if (destructive && !hasSignedToken(tokens, project)) {
    return deny(t('hook.guard.destructiveNamed', { command: destructive }, locale));
  }

  const sutWrite = sutWriteViolation(tokens, project, cwd);
  if (sutWrite) return deny(sutWrite);

  const secrets = secretViolation(tokens);
  if (secrets) return deny(secrets);

  const host = hostViolation(tokens, project);
  if (host) return deny(host);

  emit({});
}

function postToolUse(event) {
  detectLocale();
  const tool = event.tool_name ?? '';
  if (!/^(Write|Edit)$/.test(tool)) return emit({});
  const file = event.tool_input?.file_path ?? event.tool_input?.path;
  if (typeof file !== 'string' || !file.trim()) return emit({});
  const cwd = event.cwd || process.cwd();
  const fromFile = findProject(path.dirname(path.resolve(cwd, expandHome(file))));
  const project = fromFile ?? findProject(cwd);
  if (!project || !inside(project, file, cwd)) return emit({});
  emit({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: t('hook.post.context', {}, locale),
    },
  });
}

try {
  const event = JSON.parse((await readStdin()) || '{}');
  const name = event.hook_event_name ?? '';
  if (name === 'PreToolUse') preToolUse(event);
  else if (name === 'PostToolUse') postToolUse(event);
  else emit({});
} catch {
  emit({}); // never block on malformed hook input
}
