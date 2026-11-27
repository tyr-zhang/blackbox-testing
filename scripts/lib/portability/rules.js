import { FORBIDDEN_CASE_FIELDS, ORACLE_TYPES } from '../constants.js';
import { normalizePath } from '../normalize.js';

export const RULES = {
  forbidden: 'forbidden-field',
  entry: 'entry-ref',
  path: 'request-path',
  fields: 'request-fields',
  oracle: 'oracle-target',
  topic: 'oracle-topic',
  contract: 'contract-version',
  schema: 'schema',
  driver: 'driver-import',
  driverLocation: 'driver-location',
};

export function violation(testCase, file, rule, message) {
  return { case_id: testCase?.id ?? null, file: file ?? null, rule, message };
}

function looksLikeImplementationKey(key) {
  return /(^|\.)(source|graph_node|graph_nodes|class|file|source_file|line|commit|symbol|node_id|handler|annotation|framework|imports?)(\.|$)/i.test(key);
}

// root `source` is a required case field (generated|manual|mutated); nested
// `source.file` and friends are implementation coupling.
export function forbiddenFieldViolations(testCase, file) {
  const found = [];
  function walk(value, trail, isRoot = false) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${trail}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      const path = trail ? `${trail}.${key}` : key;
      const forbidden = !isRoot || key !== 'source';
      if (forbidden && (FORBIDDEN_CASE_FIELDS.has(key) || looksLikeImplementationKey(key))) {
        found.push(violation(testCase, file, RULES.forbidden, `Implementation field ${path} is not portable`));
      }
      walk(item, path);
    }
  }
  walk(testCase, '', true);
  return found;
}

function segments(p) {
  return normalizePath(p).split('/').filter(Boolean);
}

export function pathMatches(a, b) {
  if (!a || !b) return false;
  const left = segments(a);
  const right = segments(b);
  return left.length === right.length && left.every((part, i) => part === '{}' || right[i] === '{}' || part === right[i]);
}

export function identityPath(entry) {
  const match = String(entry?.identity ?? '').match(/^[A-Za-z]+\s+(\S+)/);
  return match?.[1] ?? null;
}

function fieldNames(value, out = new Set()) {
  if (!value || typeof value !== 'object') return out;
  for (const [key, item] of Object.entries(value)) {
    out.add(key);
    if (item && typeof item === 'object') fieldNames(item, out);
  }
  return out;
}

function publicPaths(entries) {
  const paths = new Set();
  for (const entry of entries) {
    if (entry.route?.path) paths.add(entry.route.path);
    if (entry.route?.operation) paths.add(`GRAPHQL ${entry.route.operation}`);
    if (entry.route?.command) paths.add(`CLI ${entry.route.command}`);
    const fromIdentity = identityPath(entry);
    if (fromIdentity) paths.add(fromIdentity);
  }
  return paths;
}

function effectTargets(entries) {
  const targets = new Set();
  const topics = new Set();
  for (const entry of entries) {
    if (entry.route?.topic) { targets.add(entry.route.topic); topics.add(entry.route.topic); }
    for (const effect of [...(entry.effects ?? []), ...(entry.delivery?.expected_side_effects ?? [])]) {
      if (effect.target) { targets.add(effect.target); topics.add(effect.target); }
      if (effect.topic) { targets.add(effect.topic); topics.add(effect.topic); }
    }
    if (entry.route?.event_type) targets.add(entry.route.event_type);
  }
  return { targets, topics };
}

export function requestViolations(testCase, file, entry, entries) {
  const found = [];
  if (!entry) {
    found.push(violation(testCase, file, RULES.entry, `Entry ${testCase.entry_id} is not in catalog/entries.yaml`));
    return found;
  }
  const request = testCase.request ?? {};
  if (request.protocol === 'http' || request.protocol === 'graphql' || request.protocol === 'websocket') {
    const routeMethod = String(entry.route?.method ?? '').toUpperCase();
    const requestMethod = String(request.method ?? '').toUpperCase();
    if (routeMethod && requestMethod && routeMethod !== requestMethod) {
      found.push(violation(testCase, file, RULES.path, `Request method ${requestMethod} does not match public route ${routeMethod}`));
    }
    if (request.path) {
      const candidates = [entry.route?.path, identityPath(entry)].filter(Boolean);
      if (!candidates.some(candidate => pathMatches(request.path, candidate))) {
        found.push(violation(testCase, file, RULES.path, `Request path ${request.path} does not resolve in catalog/entries.yaml`));
      }
    }
  } else if (request.protocol === 'message' || request.protocol === 'observe') {
    if (request.topic && entry.route?.topic && request.topic !== entry.route.topic) {
      found.push(violation(testCase, file, RULES.path, `Request topic ${request.topic} does not match public topic ${entry.route.topic}`));
    }
  }

  const knownFields = entry.contract?.request?.fields ?? {};
  const names = new Set([...fieldNames(request.body), ...fieldNames(request.query)]);
  if (Object.keys(knownFields).length) {
    for (const name of names) {
      if (!Object.prototype.hasOwnProperty.call(knownFields, name)) {
        found.push(violation(testCase, file, RULES.fields, `Request field ${name} does not resolve in the entry contract`));
      }
    }
  }
  return found;
}

export function oracleViolations(testCase, file, entry, entries) {
  const found = [];
  const { targets, topics } = effectTargets(entries);
  const paths = publicPaths(entries);
  for (const oracle of Array.isArray(testCase.oracle) ? testCase.oracle : []) {
    if (!ORACLE_TYPES.includes(oracle.type)) {
      found.push(violation(testCase, file, RULES.oracle, `Unknown oracle type ${oracle.type}`));
      continue;
    }
    if (oracle.type === 'no-effect') {
      if (oracle.target && !targets.has(oracle.target) && !paths.has(oracle.target)) {
        found.push(violation(testCase, file, RULES.oracle, `Oracle target ${oracle.target} is not a public response, state or topic`));
      }
    } else if (oracle.type === 'state') {
      if (oracle.target && !targets.has(oracle.target) && !paths.has(oracle.target)) {
        found.push(violation(testCase, file, RULES.oracle, `Oracle target ${oracle.target} is not publicly observable`));
      }
      const query = String(oracle.query ?? '');
      const pathMatch = query.match(/(?:\b(?:GET|POST|PUT|PATCH|DELETE)\s+)?(\/[^\s,]*)/i);
      if (pathMatch && ![...paths].some(p => pathMatches(pathMatch[1], p))) {
        found.push(violation(testCase, file, RULES.oracle, `State query ${query} is not a public read API in the catalog`));
      }
    } else if (oracle.type === 'no-publish' || oracle.type === 'dlq') {
      if (oracle.topic && !topics.has(oracle.topic)) {
        found.push(violation(testCase, file, RULES.topic, `Oracle topic ${oracle.topic} is not a public topic in the catalog`));
      }
    }
  }
  return found;
}

export function contractViolations(testCase, file, entry, config) {
  const found = [];
  const declared = testCase.depends_on_contract ?? testCase.origin?.depends_on_contract;
  const allowed = new Set([config?.contract_version, entry?.contract_version].filter(Boolean));
  if (!declared) {
    found.push(violation(testCase, file, RULES.contract, 'Case is missing depends_on_contract'));
  } else if (allowed.size && !allowed.has(declared)) {
    found.push(violation(testCase, file, RULES.contract, `Contract ${declared} does not match config or catalog entry contract version`));
  }
  return found;
}
