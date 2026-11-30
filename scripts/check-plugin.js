#!/usr/bin/env node
// Offline plugin validator: substitutes for `claude plugin validate` in dev/CI
// where the claude binary is unavailable. Uses Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PLUGIN_KEYS = new Set([
  'name', 'version', 'description', 'author', 'homepage', 'repository', 'license',
  'keywords', 'commands', 'agents', 'hooks', 'mcpServers', 'userConfig',
  'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl',
  'metadata', 'network', 'icon', 'displayName', 'defaultEnabled', 'dependencies',
  'engines', 'experimental', '$schema',
]);
const IGNORED_AGENT_KEYS = ['permissionMode', 'hooks', 'mcpServers', 'initialPrompt'];
const HOOK_EVENTS = new Set([
  'PreToolUse', 'PostToolUse', 'SessionStart', 'SessionEnd', 'UserPromptSubmit',
  'Stop', 'SubagentStop', 'Notification', 'PreCompact', 'PostCompact',
]);
const SKIP_DIRS = new Set(['node_modules', '.git']);

function readJson(file) {
  const text = fs.readFileSync(file, 'utf8');
  return JSON.parse(text);
}

function walk(dir, extensions, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, extensions, files);
    else if (extensions.some(ext => entry.name.endsWith(ext))) files.push(abs);
  }
  return files;
}

export function parseFrontmatter(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') throw new Error('missing opening ---');
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 0) throw new Error('missing closing ---');
  const data = {};
  let lastKey = null;
  for (const line of lines.slice(1, end)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = line.match(/^\s+-\s+(.+?)\s*$/);
    if (item && lastKey) {
      if (!Array.isArray(data[lastKey])) data[lastKey] = [];
      data[lastKey].push(unquote(item[1]));
      continue;
    }
    const pair = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!pair) throw new Error(`invalid frontmatter line: ${line.trim()}`);
    lastKey = pair[1];
    const value = pair[2].trim();
    data[lastKey] = value.startsWith('[') && value.endsWith(']')
      ? value.slice(1, -1).split(',').map(part => unquote(part.trim())).filter(Boolean)
      : unquote(value);
  }
  return data;
}

function unquote(value) {
  const text = String(value).trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  return text;
}

function collectRefs(node, refs = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, refs);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') refs.push(value);
      else collectRefs(value, refs);
    }
  }
  return refs;
}

function resolvePointer(doc, fragment) {
  if (!fragment) return doc;
  if (!fragment.startsWith('/')) return undefined;
  let current = doc;
  for (const raw of fragment.slice(1).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (current === null || typeof current !== 'object' || !(key in current)) return undefined;
    current = current[key];
  }
  return current;
}

export function checkPlugin(root = PLUGIN_ROOT) {
  const checks = [];
  const add = (name, errors, detail = '') => {
    checks.push({ name, ok: errors.length === 0, errors, detail });
  };
  const rootAbs = path.resolve(root);

  // plugin.json
  const manifestFile = path.join(rootAbs, '.claude-plugin', 'plugin.json');
  const errors = [];
  if (!fs.existsSync(manifestFile)) errors.push('missing .claude-plugin/plugin.json');
  else {
    let manifest;
    try { manifest = readJson(manifestFile); } catch (err) { errors.push(`invalid JSON: ${err.message}`); }
    if (manifest && (typeof manifest !== 'object' || Array.isArray(manifest))) errors.push('manifest must be an object');
    if (manifest && !errors.length) {
      if (typeof manifest.name !== 'string' || !manifest.name.trim()) errors.push('missing required string field: name');
      for (const key of Object.keys(manifest)) {
        if (!PLUGIN_KEYS.has(key)) errors.push(`undocumented plugin.json key: ${key}`);
      }
    }
  }
  add('plugin.json', errors, 'required fields and documented keys');

  // Skills
  const skillFiles = walk(path.join(rootAbs, 'skills'), ['SKILL.md'])
    .filter(file => path.basename(file) === 'SKILL.md');
  const skillErrors = [];
  for (const file of skillFiles) {
    const rel = path.relative(rootAbs, file);
    try {
      const data = parseFrontmatter(fs.readFileSync(file, 'utf8'));
      if (typeof data.description !== 'string' || !data.description.trim()) errorsOn(skillErrors, rel, 'missing description');
    } catch (err) { errorsOn(skillErrors, rel, err.message); }
  }
  if (!skillFiles.length) skillErrors.push('no skills/*/SKILL.md found');
  add('skills', skillErrors, `${skillFiles.length} SKILL.md files`);

  // Agents
  const agentFiles = walk(path.join(rootAbs, 'agents'), ['.md']);
  const agentErrors = [];
  for (const file of agentFiles) {
    const rel = path.relative(rootAbs, file);
    try {
      const data = parseFrontmatter(fs.readFileSync(file, 'utf8'));
      for (const key of ['name', 'description']) {
        if (typeof data[key] !== 'string' || !data[key].trim()) errorsOn(agentErrors, rel, `missing ${key}`);
      }
      for (const key of IGNORED_AGENT_KEYS) {
        if (Object.hasOwn(data, key)) errorsOn(agentErrors, rel, `ignored frontmatter key: ${key}`);
      }
    } catch (err) { errorsOn(agentErrors, rel, err.message); }
  }
  if (!agentFiles.length) agentErrors.push('no agents/*.md found');
  add('agents', agentErrors, `${agentFiles.length} agent files`);

  // Hooks
  const hooksFile = path.join(rootAbs, 'hooks', 'hooks.json');
  const hookErrors = [];
  let hookCommands = [];
  if (!fs.existsSync(hooksFile)) hookErrors.push('missing hooks/hooks.json');
  else {
    let hooks;
    try { hooks = readJson(hooksFile); } catch (err) { hookErrors.push(`invalid JSON: ${err.message}`); }
    if (hooks && (!hooks.hooks || typeof hooks.hooks !== 'object' || Array.isArray(hooks.hooks))) {
      hookErrors.push('hooks.json requires a top-level "hooks" object');
    }
    for (const key of Object.keys(hooks ?? {})) {
      if (!['hooks', 'modules'].includes(key)) hookErrors.push(`unexpected hooks.json key: ${key}`);
    }
    for (const [event, entries] of Object.entries(hooks?.hooks ?? {})) {
      if (!HOOK_EVENTS.has(event)) hookErrors.push(`unknown hook event: ${event}`);
      if (!Array.isArray(entries)) { hookErrors.push(`${event} must be an array`); continue; }
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { hookErrors.push(`${event}: invalid entry`); continue; }
        if (entry.matcher !== undefined && typeof entry.matcher !== 'string') hookErrors.push(`${event}: matcher must be a string`);
        if (!Array.isArray(entry.hooks)) { hookErrors.push(`${event}: entry.hooks must be an array`); continue; }
        for (const hook of entry.hooks) {
          if (!hook || hook.type !== 'command' || typeof hook.command !== 'string') {
            hookErrors.push(`${event}: command hooks require type "command" and a command string`);
            continue;
          }
          hookCommands.push(hook.command);
          const match = hook.command.match(/\$\{CLAUDE_PLUGIN_ROOT\}([^\s"']+)/);
          if (!match) { hookErrors.push(`${event}: command must reference \${CLAUDE_PLUGIN_ROOT}`); continue; }
          if (!/"\$\{CLAUDE_PLUGIN_ROOT\}/.test(hook.command)) {
            hookErrors.push(`${event}: \${CLAUDE_PLUGIN_ROOT} must be double-quoted in shell form`);
          }
          const script = path.resolve(rootAbs, `.${path.sep}${match[1]}`);
          if (!fs.existsSync(script)) hookErrors.push(`referenced script missing: ${match[1]}`);
          else if (!(fs.statSync(script).mode & 0o111)) hookErrors.push(`referenced script not executable: ${match[1]}`);
        }
      }
    }
  }
  add('hooks', hookErrors, `${hookCommands.length} command hooks`);

  // bin/bb
  const binErrors = [];
  const bin = path.join(rootAbs, 'bin', 'bb');
  if (!fs.existsSync(bin)) binErrors.push('missing bin/bb');
  else {
    const mode = fs.statSync(bin).mode;
    if (!(mode & 0o111)) binErrors.push('bin/bb is not executable');
    const firstLine = fs.readFileSync(bin, 'utf8').split('\n')[0]?.trim();
    if (!/^#!\s*\/usr\/bin\/env\s+node(\s|$)/.test(firstLine ?? '')) binErrors.push('bin/bb needs a node shebang');
  }
  add('bin/bb', binErrors, 'shebang and executable bit');

  // Schemas and refs
  const schemaFiles = walk(path.join(rootAbs, 'schemas'), ['.json']);
  const schemaErrors = [];
  const byId = new Map();
  const docs = new Map();
  for (const file of schemaFiles) {
    try {
      const doc = readJson(file);
      docs.set(file, doc);
      if (typeof doc.$id === 'string') byId.set(doc.$id, doc);
    } catch (err) { errorsOn(schemaErrors, path.relative(rootAbs, file), `invalid JSON: ${err.message}`); }
  }
  for (const [file, doc] of docs) {
    for (const ref of collectRefs(doc)) {
      const [target, fragment] = ref.split('#');
      let targetDoc;
      if (!target) targetDoc = doc;
      else if (/^https?:\/\//.test(target)) {
        targetDoc = byId.get(target);
        if (!targetDoc) errorsOn(schemaErrors, path.relative(rootAbs, file), `unresolved $ref: ${ref}`);
      } else {
        const targetFile = path.resolve(path.dirname(file), target);
        if (!fs.existsSync(targetFile)) {
          errorsOn(schemaErrors, path.relative(rootAbs, file), `unresolved $ref: ${ref}`);
          continue;
        }
        try { targetDoc = readJson(targetFile); } catch { errorsOn(schemaErrors, path.relative(rootAbs, file), `unreadable $ref: ${ref}`); }
      }
      if (targetDoc && resolvePointer(targetDoc, fragment) === undefined) {
        errorsOn(schemaErrors, path.relative(rootAbs, file), `missing $ref target: ${ref}`);
      }
    }
  }
  if (!schemaFiles.length) schemaErrors.push('no schemas/*.json found');
  add('schemas', schemaErrors, `${schemaFiles.length} JSON files`);

  // JS syntax
  const jsFiles = [...walk(rootAbs, ['.js', '.mjs'])];
  const syntaxErrors = [];
  for (const file of jsFiles) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      errorsOn(syntaxErrors, path.relative(rootAbs, file), (result.stderr || 'syntax check failed').trim().split('\n')[0]);
    }
  }
  add('syntax', syntaxErrors, `${jsFiles.length} JS/MJS files`);

  // Bilingual deliverables
  const i18nErrors = [];
  const hasCjk = /[一-鿿]/;
  const hasLatin = /[A-Za-z]/;
  const flattenKeys = (object, prefix = '') => Object.entries(object ?? {}).flatMap(([key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object' && !Array.isArray(value) ? flattenKeys(value, full) : [full];
  }).sort();
  const catalogDir = path.join(rootAbs, 'scripts', 'lib', 'i18n', 'locales');
  const enCatalog = path.join(catalogDir, 'en.json');
  const zhCatalog = path.join(catalogDir, 'zh-CN.json');
  if (!fs.existsSync(enCatalog) || !fs.existsSync(zhCatalog)) {
    i18nErrors.push('missing scripts/lib/i18n/locales/{en,zh-CN}.json');
  } else {
    try {
      const en = readJson(enCatalog);
      const zh = readJson(zhCatalog);
      for (const section of ['keys', 'messages']) {
        if (JSON.stringify(flattenKeys(en[section])) !== JSON.stringify(flattenKeys(zh[section]))) {
          i18nErrors.push(`i18n ${section} keys differ between en and zh-CN`);
        }
      }
      const enPatterns = (en.patterns ?? []).map(rule => rule.re).sort();
      const zhPatterns = (zh.patterns ?? []).map(rule => rule.re).sort();
      if (JSON.stringify(enPatterns) !== JSON.stringify(zhPatterns)) i18nErrors.push('i18n pattern keys differ between en and zh-CN');
    } catch (err) { i18nErrors.push(`invalid locale catalog: ${err.message}`); }
  }
  for (const name of ['README', 'CONTRIBUTING', 'SECURITY', 'CODE_OF_CONDUCT', 'CHANGELOG', 'SUPPORT']) {
    if (!fs.existsSync(path.join(rootAbs, `${name}.md`))) continue;
    if (!fs.existsSync(path.join(rootAbs, `${name}.zh-CN.md`))) i18nErrors.push(`missing ${name}.zh-CN.md`);
  }
  for (const file of skillFiles) {
    const rel = path.relative(rootAbs, file);
    const zh = path.join(path.dirname(file), 'SKILL.zh-CN.md');
    if (!fs.existsSync(zh)) i18nErrors.push(`${rel}: missing SKILL.zh-CN.md`);
    try {
      const data = parseFrontmatter(fs.readFileSync(file, 'utf8'));
      if (!hasCjk.test(data.description ?? '') || !hasLatin.test(data.description ?? '')) {
        i18nErrors.push(`${rel}: description must be bilingual`);
      }
    } catch { /* frontmatter error already reported by the skills check */ }
  }
  for (const file of agentFiles) {
    const rel = path.relative(rootAbs, file);
    const name = path.basename(file, '.md');
    const zh = path.join(rootAbs, 'docs', 'zh-CN', 'agents', `${name}.md`);
    if (!fs.existsSync(zh)) i18nErrors.push(`${rel}: missing docs/zh-CN/agents/${name}.md`);
    try {
      const data = parseFrontmatter(fs.readFileSync(file, 'utf8'));
      if (!hasCjk.test(data.description ?? '') || !hasLatin.test(data.description ?? '')) {
        i18nErrors.push(`${rel}: description must be bilingual`);
      }
    } catch { /* frontmatter error already reported by the agents check */ }
  }
  add('i18n', i18nErrors, 'locale catalogs and bilingual document pairs');

  const failed = checks.filter(check => !check.ok);
  return { ok: failed.length === 0, checks, failed };
}

function errorsOn(list, file, message) {
  list.push(`${file}: ${message}`);
}

export function formatReport(result) {
  const lines = result.checks.map(check => `${check.ok ? 'PASS' : 'FAIL'} ${check.name}${check.detail ? ` (${check.detail})` : ''}`);
  for (const check of result.failed) for (const error of check.errors) lines.push(`  - ${error}`);
  lines.push(result.ok ? `PASS plugin layout: ${result.checks.length}/${result.checks.length}` : `FAIL plugin layout: ${result.failed.length}/${result.checks.length} checks failed`);
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2] ? path.resolve(process.argv[2]) : PLUGIN_ROOT;
  const result = checkPlugin(target);
  process.stdout.write(`${formatReport(result)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}
