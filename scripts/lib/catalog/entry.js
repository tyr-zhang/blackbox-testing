import { entryId, entrySignature } from '../ids.js';
import { stripImplementation, normalizePath, normalizeIdentity } from '../normalize.js';
import { ENTRY_KINDS } from '../constants.js';
import { assertValid } from '../schema/registry.js';
import * as confidence from '../graph/confidence.js';

const ROUTE_KEYS = ['method', 'path', 'consumes', 'produces', 'broker', 'topic', 'consumer_group', 'key_field', 'schema', 'event_type', 'operation', 'command', 'schedule', 'service', 'headers'];

// HTTP paths need leading-slash/param normalization; protocol identities such as
// `GRAPHQL Query.orders`, `grpc:Svc/Method` and `kafka:topic` must be preserved verbatim.
export function canonicalIdentity(kind, raw) {
  if (kind === 'api' || kind === 'http') return normalizeIdentity('api', raw);
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}
const FIELD_KEYS = ['type', 'required', 'constraints', 'enum', 'unknown'];
const SIDE_KEYS = ['type', 'schema_ref', 'fields', 'success', 'errors'];
const EFFECT_KEYS = ['type', 'target', 'observable_via', 'topic'];
const DELIVERY_KEYS = ['at_least_once', 'idempotency_key', 'expected_side_effects'];
const AUTH_KEYS = ['required', 'scheme', 'scopes'];
const ENTRY_KEYS = ['id', 'kind', 'transport', 'identity', 'contract_version', 'signature', 'route', 'auth', 'contract', 'effects', 'delivery', 'relations', 'status', 'tags', 'unknowns', 'conflicts'];

function pick(source, keys) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined;
  const out = {};
  for (const key of keys) if (source[key] !== undefined) out[key] = source[key];
  return Object.keys(out).length ? out : undefined;
}

function sanitizeSide(side) {
  const result = pick(side, SIDE_KEYS);
  if (!result) return undefined;
  if (result.fields && typeof result.fields === 'object' && !Array.isArray(result.fields)) {
    result.fields = Object.fromEntries(
      Object.entries(result.fields).map(([name, field]) => [name, pick(field, FIELD_KEYS) ?? { unknown: true }])
    );
  } else delete result.fields;
  return result;
}

export function sanitizeEntry(raw = {}, defaults = {}) {
  const kind = ENTRY_KINDS.includes(raw.kind) ? raw.kind : (defaults.kind ?? 'api');
  const transport = raw.transport ?? defaults.transport ?? (kind === 'api' ? 'http' : kind);
  const identity = canonicalIdentity(kind, raw.identity ?? defaults.identity ?? '');
  if (!identity || identity === '/') throw new Error('entry requires an identity');
  const id = typeof raw.id === 'string' && raw.id.startsWith('entry:')
    ? raw.id
    : entryId({ kind, identity, transport });
  const status = ['draft', 'review-needed', 'active', 'deprecated'].includes(raw.status) ? raw.status : 'draft';
  const entry = {
    id, kind, transport, identity,
    contract_version: String(raw.contract_version ?? defaults.contract_version ?? 'v1'),
    status,
  };
  const route = pick(raw.route, ROUTE_KEYS);
  if (route) {
    if (route.method) route.method = String(route.method).toUpperCase();
    if (route.path) route.path = String(route.path).trim();
    entry.route = route;
  } else {
    entry.route = { method: String(raw.method ?? 'GET').toUpperCase(), path: normalizePath(raw.path ?? (identity.replace(/^\S+\s+/, '') || '/')) };
  }
  const auth = pick(raw.auth, AUTH_KEYS);
  if (auth) entry.auth = auth;
  if (raw.contract && typeof raw.contract === 'object') {
    const contract = {};
    const request = sanitizeSide(raw.contract.request);
    const response = sanitizeSide(raw.contract.response);
    if (request) contract.request = request;
    if (response) contract.response = response;
    if (Object.keys(contract).length) entry.contract = contract;
  }
  if (Array.isArray(raw.effects)) {
    entry.effects = raw.effects.map(e => pick(e, EFFECT_KEYS)).filter(Boolean);
  }
  if (raw.delivery && typeof raw.delivery === 'object') {
    const delivery = pick(raw.delivery, DELIVERY_KEYS);
    if (Array.isArray(delivery?.expected_side_effects)) {
      delivery.expected_side_effects = delivery.expected_side_effects.map(e => pick(e, EFFECT_KEYS)).filter(Boolean);
    }
    if (delivery) entry.delivery = delivery;
  }
  if (Array.isArray(raw.relations)) {
    entry.relations = raw.relations
      .map(r => (r && typeof r === 'object' ? { to: String(r.to), type: String(r.type ?? 'related') } : null))
      .filter(r => r?.to);
  }
  if (Array.isArray(raw.tags)) entry.tags = raw.tags.map(String);
  if (Array.isArray(raw.unknowns)) entry.unknowns = raw.unknowns.map(u => stripImplementation(u));
  if (Array.isArray(raw.conflicts)) entry.conflicts = raw.conflicts.map(c => stripImplementation(c));
  // Compute signature from public data only; ignore any supplied implementation fields.
  entry.signature = entrySignature(entry);
  const kept = Object.fromEntries(Object.entries(entry).filter(([key]) => ENTRY_KEYS.includes(key)));
  assertValid('entry', kept);
  return kept;
}

const CONTRACT_RULES = /openapi|asyncapi|proto-rpc|graphql-sdl/i;

function isContractDetection(detection) {
  return Boolean(detection.signals?.contract) || CONTRACT_RULES.test(detection.rule ?? '');
}

function mergeDetections(group) {
  const merged = {
    ...group[0],
    signals: { graph: 0, annotation: 0, contract: 0, runtime: 0 },
    rule_evidence: [],
    effects: [],
  };
  let primary = null;
  let contractSource = null;
  for (const detection of group) {
    for (const key of ['graph', 'annotation', 'contract', 'runtime']) {
      merged.signals[key] = Math.max(merged.signals[key], Number(detection.signals?.[key]) || 0);
    }
    for (const evidence of detection.rule_evidence ?? []) {
      const item = { rule: evidence.rule, at: evidence.at, ...(evidence.detail ? { detail: evidence.detail } : {}) };
      if (!merged.rule_evidence.some(e => e.rule === item.rule && e.at === item.at)) merged.rule_evidence.push(item);
    }
    for (const effect of detection.effects ?? []) {
      const key = `${effect.type}:${effect.target ?? effect.topic ?? ''}`;
      if (!merged.effects.some(e => `${e.type}:${e.target ?? e.topic ?? ''}` === key)) merged.effects.push(effect);
    }
    if (!isContractDetection(detection)) primary ??= detection;
    if (detection.signals?.contract) contractSource ??= detection;
  }
  primary ??= contractSource ?? group[0];
  const winner = contractSource ?? primary;
  merged.kind = winner.kind;
  merged.transport = winner.transport ?? primary.transport;
  merged.identity = contractSource?.identity ?? primary.identity;
  merged.route = { ...(primary.route ?? {}), ...(contractSource?.route ?? {}) };
  merged.contract = contractSource?.contract ?? primary.contract;
  merged.auth = contractSource?.auth ?? primary.auth;
  merged.contract_ref = contractSource?.contract_ref ?? primary.contract_ref;
  merged.source = primary.source;
  merged.symbol = primary.symbol;
  merged.graph_node = primary.graph_node ?? null;
  merged.rule = primary.rule;
  return merged;
}

function rawEntryFromDetection(detection, { contract_version, runtimeIdentities = [] }) {
  const identity = canonicalIdentity(detection.kind, detection.identity);
  const signals = { ...detection.signals };
  if (runtimeIdentities.some(value => canonicalIdentity(detection.kind, value) === identity)) signals.runtime = 1;
  const route = { ...(detection.route ?? {}) };
  if (!route.method && detection.method) route.method = detection.method;
  if (!route.path && detection.path) route.path = detection.path;
  if (detection.kind === 'msg') {
    route.broker ??= detection.broker ?? 'kafka';
    route.topic ??= detection.topic ?? identity;
    if (detection.consumer_group) route.consumer_group ??= detection.consumer_group;
  }
  if (detection.kind === 'grpc') {
    route.service ??= detection.service;
    route.operation ??= detection.operation ?? detection.symbol;
  }
  if (detection.kind === 'graphql') route.operation ??= detection.operation;
  if (detection.kind === 'cli') route.command ??= detection.command;
  if (detection.kind === 'schedule') route.schedule ??= detection.schedule;
  const raw = {
    kind: detection.kind,
    transport: detection.transport ?? detection.kind,
    identity,
    contract_version,
    route,
    status: 'draft',
    effects: detection.effects ?? [],
  };
  if (detection.auth) raw.auth = detection.auth;
  if (detection.contract && Object.keys(detection.contract).length) raw.contract = detection.contract;
  else raw.unknowns = [{ field: 'contract', reason: 'no public contract found' }];
  return { raw, signals, detection };
}

function mergeWithExisting(next, old, incremental) {
  if (!old) return next;
  if (old.signature === next.signature) {
    if (incremental) return old;
    return {
      ...next,
      status: old.status === 'deprecated' ? 'deprecated' : next.status,
      ...(old.unknowns ? { unknowns: old.unknowns } : {}),
      ...(old.conflicts ? { conflicts: old.conflicts } : {}),
      ...(old.tags ? { tags: old.tags } : {}),
    };
  }
  return {
    ...next,
    ...(old.unknowns ? { unknowns: [...(next.unknowns ?? []), ...old.unknowns] } : {}),
    ...(old.conflicts ? { conflicts: old.conflicts } : {}),
  };
}

function evidenceFromDetection(detection, entry, signals, { commit, scannedAt }) {
  const source = detection.source ?? {};
  const evidence = (detection.rule_evidence ?? []).map(item => ({
    rule: item.rule,
    at: item.at,
    ...(item.detail ? { detail: item.detail } : {}),
  }));
  if (!evidence.length) evidence.push({ rule: detection.rule ?? 'graph-node', at: `${source.file ?? 'unknown'}:${source.line ?? 1}` });
  const record = {
    entry_id: entry.id,
    confidence: entry.confidence !== undefined ? entry.confidence : undefined,
    signals,
    source: {
      file: String(source.file ?? 'unknown'),
      line: Number(source.line) || 1,
      ...(commit ? { commit } : {}),
    },
    evidence,
    signature: entry.signature,
    scanned_at: scannedAt,
  };
  if (detection.graph_node) record.graph_node = detection.graph_node;
  return record;
}

function candidateEvidence(candidate, entry, { commit, scannedAt }) {
  const evidence = [];
  for (const item of Array.isArray(candidate.evidence) ? candidate.evidence : []) {
    if (!item || typeof item !== 'object') continue;
    const record = { rule: String(item.rule ?? 'adopted-candidate') };
    if (item.at) record.at = String(item.at);
    if (item.graph_node) record.graph_node = String(item.graph_node);
    if (item.detail) record.detail = String(item.detail);
    evidence.push(record);
  }
  if (!evidence.length) evidence.push({ rule: 'adopted-candidate', at: candidate.identity });
  const source = candidate.evidence?.find?.(e => e?.source)?.source ?? candidate.entry?.source ?? null;
  return {
    entry_id: entry.id,
    confidence: Number(candidate.confidence) || 0,
    signals: { graph: 1, annotation: 0, contract: 0, runtime: 0 },
    source: {
      file: String(source?.file ?? 'handoff'),
      line: Number(source?.line) || 1,
      ...(source?.commit || commit ? { commit: source?.commit ?? commit } : {}),
    },
    evidence,
    signature: entry.signature,
    scanned_at: scannedAt,
  };
}

export function attachRelations(entries, snapshot) {
  const byIdentity = new Map(entries.map(e => [e.identity, e]));
  for (const edge of snapshot.edges ?? []) {
    if (edge.type !== 'RELATES_TO') continue;
    const fromNode = snapshot.nodes.find(n => n.id === edge.from);
    const toNode = snapshot.nodes.find(n => n.id === edge.to);
    const from = byIdentity.get(fromNode?.identity);
    const to = byIdentity.get(toNode?.identity);
    if (!from || !to || from.id === to.id) continue;
    for (const [source, target] of [[from, to], [to, from]]) {
      source.relations ??= [];
      if (!source.relations.some(r => r.to === target.id)) source.relations.push({ to: target.id, type: 'related' });
    }
  }
}

export function buildCatalog({
  snapshot,
  existing = [],
  oldEvidence = [],
  handoff = null,
  contract_version = 'v1',
  commit = null,
  repo = null,
  runtimeIdentities = [],
  incremental = false,
}) {
  const scannedAt = new Date().toISOString();
  const { computeConfidence, statusForConfidence, signalSet } = confidence;
  const groups = new Map();
  for (const detection of snapshot.detections ?? []) {
    const identity = canonicalIdentity(detection.kind, detection.identity);
    const key = `${detection.kind}|${identity}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(detection);
  }

  const entries = [];
  const evidence = [];
  const lowConfidence = [];
  const byId = new Map();
  for (const [, group] of groups) {
    const merged = mergeDetections(group);
    const { raw, signals } = rawEntryFromDetection(merged, { contract_version, runtimeIdentities });
    const confidence = computeConfidence(signals);
    const status = statusForConfidence(confidence);
    if (status === 'below-threshold') {
      lowConfidence.push({ identity: raw.identity, kind: raw.kind, confidence, signals });
      continue;
    }
    const entry = sanitizeEntry({ ...raw, status: status === 'active' ? 'active' : 'review-needed' }, { contract_version });
    const old = existing.find(e => e.id === entry.id);
    const finalEntry = mergeWithExisting(entry, old, incremental);
    entries.push(finalEntry);
    byId.set(finalEntry.id, finalEntry);
    const record = evidenceFromDetection(merged, finalEntry, signalSet(signals), { commit, scannedAt });
    record.confidence = confidence;
    assertEvidence(record);
    evidence.push(record);
  }

  const adopted = { accept: 0, review: 0, reject: 0 };
  for (const candidate of handoff?.candidates ?? []) {
    if (!candidate || candidate.decision === 'reject') {
      adopted.reject += 1;
      continue;
    }
    try {
      const entry = sanitizeEntry(candidate.entry, {
        kind: candidate.kind, transport: candidate.entry?.transport, identity: candidate.identity, contract_version,
      });
      entry.status = candidate.decision === 'accept' ? 'active' : 'review-needed';
      entry.signature = entrySignature(entry);
      const old = existing.find(e => e.id === entry.id);
      const finalEntry = mergeWithExisting(entry, old, incremental);
      finalEntry.status = candidate.decision === 'accept' ? 'active' : 'review-needed';
      if (!byId.has(finalEntry.id)) {
        entries.push(finalEntry);
        byId.set(finalEntry.id, finalEntry);
      }
      const record = candidateEvidence(candidate, finalEntry, { commit, scannedAt });
      assertEvidence(record);
      evidence.push(record);
      adopted[candidate.decision] += 1;
    } catch (err) {
      throw Object.assign(new Error(`Invalid adopted candidate ${candidate.identity}: ${err.message}`), { code: 'E_SCHEMA' });
    }
  }

  attachRelations(entries, snapshot);

  const seen = new Set(entries.map(e => e.id));
  const removed = [];
  for (const old of existing) {
    if (seen.has(old.id) || old.status === 'deprecated') continue;
    removed.push(old.id);
    entries.push({ ...old, status: 'deprecated' });
    const oldRecord = oldEvidence.find(r => r.entry_id === old.id);
    if (oldRecord) evidence.push(oldRecord);
  }

  return { entries, evidence, lowConfidence, removed, adopted };
}

function assertEvidence(record) {
  const clean = { ...record };
  if (clean.confidence === undefined) delete clean.confidence;
  if (!clean.graph_node) delete clean.graph_node;
  assertValid('evidence', clean);
  return clean;
}
