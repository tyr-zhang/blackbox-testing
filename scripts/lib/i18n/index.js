// Minimal, dependency-free i18n for the blackbox-test plugin.
// Machine-facing data (JSON keys, enum values, command names, schemas) is never translated.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUPPORTED_LOCALES = ['en', 'zh-CN'];
const HERE = path.dirname(fileURLToPath(import.meta.url));
const cache = new Map();
let current = null;

export function normalizeLocale(value) {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).trim().toLowerCase();
  if (/^zh([_-]|$)/.test(raw) || raw === 'zh') return 'zh-CN';
  if (/^en([_-]|$)/.test(raw) || raw === 'en') return 'en';
  return null;
}

export function resolveLocale({ flag, env = process.env, configLocale } = {}) {
  if (flag !== undefined && flag !== null) {
    const explicit = normalizeLocale(flag);
    if (!explicit) {
      const err = new Error(`Unsupported locale "${flag}". Supported values: ${SUPPORTED_LOCALES.join(', ')}`);
      err.code = 'E_USAGE';
      throw err;
    }
    return explicit;
  }
  const fromEnv = normalizeLocale(env.BB_LOCALE);
  if (fromEnv) return fromEnv;
  const system = normalizeLocale(env.LC_ALL || env.LANG);
  if (system) return system;
  return normalizeLocale(configLocale) ?? 'en';
}

export function setLocale(locale) {
  current = normalizeLocale(locale) ?? 'en';
  return current;
}

export function getLocale() {
  return current ?? resolveLocale({ env: process.env });
}

function catalog(locale) {
  const normalized = normalizeLocale(locale) ?? 'en';
  if (!cache.has(normalized)) {
    const file = path.join(HERE, 'locales', `${normalized}.json`);
    cache.set(normalized, JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  return cache.get(normalized);
}

function lookup(object, key) {
  return String(key).split('.').reduce((value, part) => (value && typeof value === 'object' ? value[part] : undefined), object);
}

function interpolate(template, params) {
  return String(template).replace(/\{(\w+)\}/g, (match, name) => (params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match));
}

export function t(key, params = {}, locale = getLocale()) {
  const value = lookup(catalog(locale).keys, key) ?? lookup(catalog('en').keys, key) ?? key;
  return interpolate(value, params);
}

// Translate an English source string as emitted by existing fail()/new Error() sites.
// Exact dictionary first, then anchored regex patterns for dynamic messages.
export function translateMessage(text, locale = getLocale()) {
  if (text === undefined || text === null || normalizeLocale(locale) === 'en') return text;
  const source = String(text);
  const data = catalog(locale);
  if (data.messages && Object.prototype.hasOwnProperty.call(data.messages, source)) return data.messages[source];
  for (const rule of data.patterns ?? []) {
    const re = new RegExp(rule.re);
    if (re.test(source)) return source.replace(re, rule.zh);
  }
  return source;
}

export function catalogKeys(locale) {
  const data = catalog(locale);
  const flatten = (object, prefix = '') => Object.entries(object ?? {}).flatMap(([key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object' && !Array.isArray(value) ? flatten(value, full) : [full];
  }).sort();
  return {
    keys: flatten(data.keys),
    messages: Object.keys(data.messages ?? {}).sort(),
    patterns: (data.patterns ?? []).map(rule => rule.re).sort(),
  };
}

export { catalog as loadCatalog };
