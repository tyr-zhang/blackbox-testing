// Environment configuration: loading, schema validation, production guardrails,
// and portable ${ENV_VAR} / {{namespace.key}} resolution.
//
// NOTE: scripts/lib/data/resolver.js (Chunk B) is not present in this tree, so
// this module contains the minimal local resolver needed by the runner. When
// Chunk B's resolver appears it is preferred, with this file as a fallback.
import path from 'node:path';
import fs from 'node:fs';
import { readText } from '../project/fsutil.js';
import { assertValid } from '../schema/registry.js';
import { fail } from '../cli/errors.js';
import { YAML } from '../deps.js';
import { parseArgv } from '../cli/parse.js';

// Foundation loader currently hands commands spec.flags instead of parsed
// argv flags. Until that is fixed, commands recover parsed flags from argv.
export function effectiveFlags(flags = {}) {
  const parsed = parseArgv(process.argv.slice(2));
  return { ...flags, ...parsed.flags };
}

const ENV_VAR = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;
const TEMPLATE = /\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/g;
const SECRET_NAME = /(token|password|secret|credential|api[-_]?key|authorization|cookie)/i;

export function envFile(project, name) {
  const safe = String(name ?? '').replace(/[^A-Za-z0-9_.-]/g, '');
  if (!safe || safe !== String(name)) fail('E_USAGE', `Invalid environment name: ${name}`);
  return path.join(project, 'envs', `${safe}.yaml`);
}

// The shipped env templates contain unquoted ${VAR:-default} scalars inside
// flow mappings, which strict YAML rejects. Quote those scalars on read so
// templates stay usable without modifying foundation-owned files.
export function readEnvYaml(file) {
  const text = readText(file);
  if (text === null) return null;
  const patched = text.replace(/(?<!["'])\$\{[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}(?!["'])/g, match => `"${match}"`);
  return YAML().parse(patched) ?? null;
}

export function loadEnv(project, name) {
  if (!name || typeof name !== 'string') fail('E_USAGE', 'An environment is required: pass --env <name>');
  const file = envFile(project, name);
  if (!fs.existsSync(file)) fail('E_NOT_FOUND', `Environment not found: ${file}`);
  const data = readEnvYaml(file);
  assertValid('env', data);
  if (data.name !== name) fail('E_VALIDATION', `Environment name in ${file} is "${data.name}", expected "${name}"`);
  return data;
}

export function collectEnvVars(value, found = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(ENV_VAR)) found.add(match[1]);
  } else if (Array.isArray(value)) {
    for (const item of value) collectEnvVars(item, found);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectEnvVars(item, found);
  }
  return found;
}

export function collectTemplates(value, found = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(TEMPLATE)) found.add(match[1]);
  } else if (Array.isArray(value)) {
    for (const item of value) collectTemplates(item, found);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectTemplates(item, found);
  }
  return found;
}

function lookup(namespace, dotted) {
  let current = namespace;
  for (const part of String(dotted).split('.')) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined;
    current = current[part];
  }
  return current;
}

function renderString(text, { processEnv, namespaces, missing }) {
  let out = String(text);
  out = out.replace(ENV_VAR, (whole, name, fallback) => {
    const value = processEnv[name];
    if (value !== undefined && value !== '') return value;
    if (fallback !== undefined) return renderString(fallback, { processEnv, namespaces, missing });
    missing.add(name);
    return whole; // keep the placeholder; report redaction masks it
  });
  for (let pass = 0; pass < 3; pass++) {
    const before = out;
    out = out.replace(TEMPLATE, (whole, dotted) => {
      const value = lookup(namespaces, dotted);
      if (value === undefined || value === null) return pass === 2 ? whole : `{{${dotted}}}`;
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    });
    if (out === before) break;
  }
  return out;
}

function deepResolve(value, opts) {
  if (typeof value === 'string') return renderString(value, opts);
  if (Array.isArray(value)) return value.map(item => deepResolve(item, opts));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepResolve(v, opts)]));
  }
  return value;
}

export function resolveVariables(value, { env = {}, context = {}, data = {}, processEnv = process.env, missing = new Set() } = {}) {
  const namespaces = {
    run: { ...context.run, ...context },
    ctx: context,
    env: { ...env },
    variables: { ...(env.variables ?? {}) },
    data,
    ...context.namespaces,
  };
  return deepResolve(value, { processEnv, namespaces, missing });
}

export function loadDataFixtures(project, files = []) {
  const data = {};
  for (const rel of files) {
    const file = path.resolve(project, String(rel));
    if (!file.startsWith(path.resolve(project))) fail('E_UNSAFE', `Fixture outside project: ${rel}`);
    const doc = readYaml(file, null);
    if (!doc || typeof doc !== 'object') continue;
    if (Array.isArray(doc.items) || Array.isArray(doc.records)) {
      const key = doc.namespace ?? doc.name ?? 'fixtures';
      data[key] = [...(Array.isArray(data[key]) ? data[key] : []), ...(doc.items ?? doc.records)];
    }
    for (const [key, value] of Object.entries(doc.data ?? {})) data[key] = value;
    if (doc.values && typeof doc.values === 'object') Object.assign(data, doc.values);
  }
  return data;
}

export function resolveEnv(env, { context = {}, data = {}, processEnv = process.env } = {}) {
  const missing = new Set();
  const resolved = resolveVariables(env, { env, context, data, processEnv, missing });
  return { env: resolved, missing: [...missing] };
}

// Literal secret values that must never be echoed into reports or logs.
export function secretValues(env) {
  const out = [];
  function walk(value, key = '') {
    if (typeof value === 'string') {
      if (SECRET_NAME.test(key) && value && !value.includes('${')) out.push(value);
      return;
    }
    if (Array.isArray(value)) return value.forEach(item => walk(item, key));
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, k);
    }
  }
  walk(env?.variables ?? {});
  return [...new Set(out.filter(Boolean))];
}

const AFFIRMATION = /production/i;

export function enforceProductionPolicy(env, flags = {}, { command = 'run', config = {} } = {}) {
  if (env?.class !== 'production') return { production: false };
  if (flags['allow-production'] !== true) {
    fail('E_UNSAFE', 'Production environments require explicit --allow-production');
  }
  const phrase = String(flags.confirm ?? '');
  if (!AFFIRMATION.test(phrase) || phrase.trim().length < 8) {
    fail('E_UNSAFE', 'Production environments require --confirm with an explicit production risk acknowledgement phrase');
  }
  if (command === 'run' && env.mutations !== 'forbidden' && config?.security?.allow_production_mutations !== true) {
    fail('E_UNSAFE', 'Production runs require mutations: forbidden (or an explicit config.security.allow_production_mutations policy)');
  }
  return { production: true, confirmed: true };
}

export function effectiveConcurrency(env, command = 'run') {
  const value = Number(env?.concurrency ?? 1);
  if (!Number.isFinite(value) || value < 1) return 1;
  if (env?.class === 'shared-test') return Math.min(value, 4);
  if (env?.class === 'production') return 1;
  return Math.min(value, command === 'verify' ? 4 : 16);
}

// Prefer the Chunk B data resolver when it becomes available; keep this
// module's implementation as the documented fallback.
export async function dataResolver() {
  const file = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'resolver.js');
  if (!fs.existsSync(file)) return null;
  try { return await import(`file://${file}`); } catch { return null; }
}
