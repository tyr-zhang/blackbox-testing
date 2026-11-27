import crypto from 'node:crypto';
import { CASE_ID_PREFIX } from './constants.js';

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
}

export function shortHash(value, length = 10) {
  return sha256Hex(value).slice(0, length);
}

// Stable JSON: object keys sorted recursively, arrays preserved.
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

export function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'entry';
}

// Implementation-independent identity: kind + protocol identity + short hash.
export function entryId({ kind = 'api', identity, transport } = {}) {
  if (!identity) throw new Error('entryId requires identity');
  const digest = shortHash(canonical({ kind, identity, transport: transport ?? kind }), 8);
  return `entry:${kind}:${slugify(identity)}-${digest}`;
}

export function caseId({ entry_id, scenario_key, param_digest = '' } = {}) {
  if (!entry_id || !scenario_key) throw new Error('caseId requires entry_id and scenario_key');
  const kind = String(entry_id).split(':')[1] ?? 'api';
  const prefix = CASE_ID_PREFIX[kind] ?? kind.toUpperCase().slice(0, 4);
  const digest = shortHash(canonical({ entry_id, scenario_key, param_digest }), 10);
  return `TC-${prefix}-${digest}`;
}

// Entry signature: only public contract data, never source positions.
export function entrySignature(entry) {
  const publicPart = {
    kind: entry.kind,
    transport: entry.transport,
    identity: entry.identity,
    contract_version: entry.contract_version,
    route: entry.route,
    auth: entry.auth,
    contract: entry.contract,
    effects: entry.effects,
    delivery: entry.delivery,
  };
  return `sha256:${shortHash(canonical(publicPart), 24)}`;
}

export function caseFingerprint(testCase) {
  return `sha256:${shortHash(canonical({ request: testCase.request, oracle: testCase.oracle }), 20)}`;
}

export function runId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 12);
  return `run_${stamp}_${shortHash(`${Date.now()}-${Math.random()}`, 6)}`;
}
