import path from 'node:path';
import fs from 'node:fs';
import { YAML } from '../deps.js';
import { lineOf, applyTextRules, configSignals } from './rules.js';
import { canonical, shortHash } from '../ids.js';
import {
  emptySnapshot, addNode, addEdge, nodeId, queryNodes as querySnapshotNodes,
  neighbors as snapshotNeighbors, refs as snapshotRefs, search as snapshotSearch,
  signatureOf as snapshotSignatureOf, confidenceDistribution,
} from './snapshot.js';
import { computeConfidence } from './confidence.js';
import { canonicalIdentity } from '../catalog/entry.js';
import { listFiles, readText, gitCommit } from '../project/fsutil.js';

const CODE_EXT = new Set(['.java', '.py', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.go', '.proto', '.graphql', '.gql']);
const DATA_EXT = new Set(['.yaml', '.yml', '.json']);
const HTTP_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'];

function readStructured(rel, text) {
  try {
    if (rel.endsWith('.json')) return JSON.parse(text);
    return YAML().parse(text);
  } catch {
    return null;
  }
}

function resolveRef(ref, doc) {
  if (!ref || typeof ref !== 'string' || !ref.startsWith('#/')) return null;
  let value = doc;
  for (const part of ref.slice(2).split('/')) {
    value = value?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    if (value === undefined) return null;
  }
  return value;
}

function constraintsFor(schema = {}) {
  const out = [];
  if (schema.minLength !== undefined) out.push(`min_len=${schema.minLength}`);
  if (schema.maxLength !== undefined) out.push(`max_len=${schema.maxLength}`);
  if (schema.minimum !== undefined) out.push(`min=${schema.minimum}`);
  if (schema.maximum !== undefined) out.push(`max=${schema.maximum}`);
  if (schema.exclusiveMinimum !== undefined) out.push(`exclusive_min=${schema.exclusiveMinimum}`);
  if (schema.exclusiveMaximum !== undefined) out.push(`exclusive_max=${schema.exclusiveMaximum}`);
  if (schema.pattern) out.push(`pattern=${schema.pattern}`);
  if (schema.format) out.push(`format=${schema.format}`);
  if (schema.minItems !== undefined) out.push(`min_items=${schema.minItems}`);
  if (schema.maxItems !== undefined) out.push(`max_items=${schema.maxItems}`);
  return out;
}

export function schemaFields(schema, doc, seen = new Set()) {
  const result = { fields: {}, schema_ref: null };
  let current = schema;
  if (current?.$ref) {
    result.schema_ref = current.$ref;
    if (seen.has(current.$ref)) {
      result.fields = {};
      return result;
    }
    seen.add(current.$ref);
    current = resolveRef(current.$ref, doc) ?? {};
  }
  if (!current || typeof current !== 'object') return result;
  if (current.allOf?.length) {
    for (const part of current.allOf) {
      const merged = schemaFields(part, doc, new Set(seen));
      result.fields = { ...result.fields, ...merged.fields };
      result.schema_ref ||= merged.schema_ref;
    }
  }
  const required = Array.isArray(current.required) ? current.required : [];
  for (const [name, value] of Object.entries(current.properties ?? {})) {
    const field = {
      type: typeof value?.type === 'string' ? value.type : undefined,
      required: required.includes(name),
    };
    if (!field.type) field.unknown = true;
    const constraints = constraintsFor(value ?? {});
    if (constraints.length) field.constraints = constraints;
    if (Array.isArray(value?.enum)) field.enum = value.enum;
    result.fields[name] = field;
  }
  return result;
}

function lineForKey(text, key) {
  const idx = text.indexOf(`\n${key}:`);
  if (idx >= 0) return lineOf(text, idx + 1);
  const jsonIdx = text.indexOf(`"${key}"`);
  return jsonIdx >= 0 ? lineOf(text, jsonIdx) : 1;
}

function inferAuth(doc, operation) {
  const security = operation?.security ?? doc?.security;
  if (!Array.isArray(security) || !security.length) return null;
  const name = Object.keys(security[0] ?? {})[0];
  if (!name) return null;
  const declared = doc?.components?.securitySchemes?.[name] ?? doc?.securityDefinitions?.[name] ?? {};
  const scheme = declared.scheme ?? (declared.type === 'oauth2' ? 'oauth2' : null);
  return { required: true, ...(scheme ? { scheme } : {}) };
}

function structuredContractDetection({ rel, text, identity, kind, transport, rule, framework, method, path, topic, broker, operation, route, requestSchema, responseSchema, responseCodes, doc, auth, line, contract_ref, effects }) {
  const request = schemaFields(requestSchema, doc);
  const response = schemaFields(responseSchema, doc);
  const contract = {};
  if (request.schema_ref || Object.keys(request.fields).length || requestSchema) {
    contract.request = { ...(request.schema_ref ? { schema_ref: request.schema_ref } : {}), fields: request.fields };
  }
  if (response.schema_ref || Object.keys(response.fields).length || responseCodes?.success?.length || responseCodes?.errors?.length) {
    contract.response = {
      ...(response.schema_ref ? { schema_ref: response.schema_ref } : {}),
      fields: response.fields,
      ...(responseCodes?.success?.length ? { success: responseCodes.success } : {}),
      ...(responseCodes?.errors?.length ? { errors: responseCodes.errors } : {}),
    };
  }
  const detection = {
    kind, transport, identity, rule, framework,
    source: { file: rel, line: Math.max(1, line || 1) },
    symbol: null,
    route: route ?? {},
    contract,
    signals: { graph: 1, annotation: 0, contract: 1, runtime: 0 },
    rule_evidence: [{ rule, at: `${rel}:${Math.max(1, line || 1)}` }],
    schema_format: framework,
    contract_ref: contract_ref ?? null,
    contract_file: rel,
    effects: effects ?? [],
  };
  if (method) detection.method = method;
  if (path) detection.path = path;
  if (topic) detection.topic = topic;
  if (broker) detection.broker = broker;
  if (operation) detection.operation = operation;
  if (auth) detection.auth = auth;
  return detection;
}

function openApiDetections(rel, text, data) {
  if (!data || typeof data.paths !== 'object') return [];
  const out = [];
  const doc = data;
  for (const pathKey of Object.keys(data.paths).sort()) {
    const item = data.paths[pathKey] ?? {};
    const line = lineForKey(text, pathKey);
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!operation || typeof operation !== 'object') continue;
      const upper = method.toUpperCase();
      const requestContent = operation.requestBody?.content ?? {};
      const media = requestContent['application/json'] ?? Object.values(requestContent)[0] ?? {};
      const requestSchema = media.schema ?? null;
      const responses = operation.responses ?? {};
      const codes = Object.keys(responses);
      const success = codes.filter(c => /^2\d\d$/.test(c)).map(Number);
      const errors = codes.filter(c => !/^2\d\d$/.test(c)).map(c => (/^\d+$/.test(c) ? Number(c) : c));
      const successCode = codes.find(c => /^2\d\d$/.test(c));
      const responseContent = responses[successCode]?.content ?? {};
      const responseMedia = responseContent['application/json'] ?? Object.values(responseContent)[0] ?? {};
      const responseSchema = responseMedia.schema ?? null;
      const consumed = Object.keys(requestContent)[0] ?? null;
      const produced = Object.values(responses).map(r => Object.keys(r?.content ?? {})[0]).find(Boolean) ?? null;
      out.push(structuredContractDetection({
        rel, text,
        identity: `${upper} ${pathKey}`,
        kind: 'api', transport: 'http', rule: 'openapi-path-match', framework: 'openapi',
        method: upper, path: pathKey,
        route: {
          method: upper, path: pathKey,
          ...(consumed ? { consumes: consumed } : {}),
          ...(produced ? { produces: produced } : {}),
        },
        requestSchema, responseSchema,
        responseCodes: { success, errors },
        doc, auth: inferAuth(doc, operation), line,
        contract_ref: requestSchema?.$ref ?? responseSchema?.$ref ?? null,
        effects: Array.isArray(operation['x-effects']) ? operation['x-effects'] : [],
      }));
    }
  }
  return out;
}

function asyncApiDetections(rel, text, data) {
  if (!data || typeof data.channels !== 'object') return [];
  const out = [];
  const servers = data.servers ?? {};
  const firstServer = Object.values(servers)[0] ?? {};
  const broker = firstServer.protocol ?? 'kafka';
  for (const channel of Object.keys(data.channels).sort()) {
    const item = data.channels[channel] ?? {};
    const publish = item.publish ?? item.subscribe ?? {};
    const message = publish.message ?? {};
    const requestSchema = message.payload ?? message.schemaFormat ?? null;
    out.push(structuredContractDetection({
      rel, text,
      identity: `${broker}:${channel}`,
      kind: 'msg', transport: broker, rule: 'asyncapi-channel-match', framework: 'asyncapi',
      topic: channel, broker,
      route: { broker, topic: channel, ...(message.name ? { event_type: message.name } : {}) },
      requestSchema, doc: data, line: lineForKey(text, channel),
      contract_ref: requestSchema?.$ref ?? null,
    }));
  }
  return out;
}

function protoMessageFields(text) {
  const messages = new Map();
  for (const block of text.matchAll(/message\s+(\w+)\s*\{([\s\S]*?)\}/g)) {
    const fields = {};
    for (const field of block[2].matchAll(/(?:optional\s+|required\s+|repeated\s+)?([\w.]+)\s+(\w+)\s*=\s*\d+/g)) {
      fields[field[2]] = { type: field[1], required: /required\s+[\w.]+\s+\w+\s*=/.test(field[0]), unknown: false };
    }
    messages.set(block[1], fields);
  }
  return messages;
}

function augmentProto(detections, text) {
  const messages = protoMessageFields(text);
  for (const detection of detections) {
    const [req, res] = (detection.detail ?? '').split('->').map(s => s?.trim());
    if (req && messages.has(req)) detection.contract = { request: { type: req, fields: messages.get(req) } };
    if (res && messages.has(res)) {
      detection.contract ??= {};
      detection.contract.response = { type: res, fields: messages.get(res) };
    }
    if (detection.contract) detection.signals.contract = 1;
  }
}

function augmentGraphql(detections, text) {
  for (const detection of detections) {
    const fieldName = detection.symbol;
    const lineText = text.split('\n')[Math.max(0, (detection.source.line ?? 1) - 1)] ?? '';
    const args = lineText.match(new RegExp(`${fieldName}\\s*\\(([^)]*)\\)`));
    const fields = {};
    if (args) {
      for (const arg of args[1].split(',')) {
        const pair = arg.trim().match(/^(\w+)\s*:\s*([\w[\]!]+)/);
        if (pair) fields[pair[1]] = { type: pair[2], required: !arg.includes('='), unknown: false };
      }
    }
    if (Object.keys(fields).length) detection.contract = { request: { fields } };
  }
}

function makeNodes(snapshot, detections, weakConfigs) {
  const entryNodes = [];
  const byIdentity = new Map();
  for (const detection of detections) {
    const identity = canonicalIdentity(detection.kind, detection.identity);
    const span = detection.source.line ?? 1;
    const id = nodeId({
      file: detection.source.file, symbol: `${detection.symbol ?? 'entry'}:${identity}`,
      line: span, endLine: span, kind: 'EntryNode',
    });
    const signals = detection.signals ?? {};
    const confidence = computeConfidence(signals);
    const pathOrTopic = detection.path ?? detection.topic ?? detection.url ?? null;
    const node = {
      id, kind: 'EntryNode',
      transport: detection.transport ?? detection.kind,
      entry_kind: detection.kind,
      identity,
      source: { file: detection.source.file, line: span },
      rule: detection.rule,
      framework: detection.framework ?? null,
      symbol: detection.symbol ?? null,
      signals,
      confidence,
      signature: `sha256:${shortHash(canonical({ id, identity, source: { file: detection.source.file, line: span } }), 16)}`,
      ...(pathOrTopic ? { [detection.topic ? 'topic' : 'path']: pathOrTopic } : {}),
      ...(detection.method ? { method: detection.method } : {}),
    };
    addNode(snapshot, node);
    entryNodes.push(node);
    if (!byIdentity.has(identity)) byIdentity.set(identity, []);
    byIdentity.get(identity).push(node);

    if (detection.symbol) {
      const handlerId = nodeId({ file: detection.source.file, symbol: detection.symbol, line: span, endLine: span, kind: 'HandlerNode' });
      addNode(snapshot, {
        id: handlerId, kind: 'HandlerNode', symbol: detection.symbol,
        file: detection.source.file, line: span,
        entryIds: [identity],
      });
      addEdge(snapshot, id, handlerId, 'HANDLED_BY');
    }
    if (detection.contract && Object.keys(detection.contract).length) {
      const contractId = nodeId({ file: detection.contract_file ?? detection.source.file, symbol: identity, line: span, endLine: span, kind: 'ContractNode' });
      addNode(snapshot, {
        id: contractId, kind: 'ContractNode', type: 'request',
        schemaRef: detection.contract_ref ?? null,
        fields: Object.keys(detection.contract.request?.fields ?? detection.contract.response?.fields ?? {}),
      });
      addEdge(snapshot, detection.symbol ? nodeId({ file: detection.source.file, symbol: detection.symbol, line: span, endLine: span, kind: 'HandlerNode' }) : id, contractId, 'USES_CONTRACT');
    }
    if (detection.auth?.required) {
      const middlewareId = nodeId({ file: detection.source.file, symbol: `auth:${identity}`, line: span, endLine: span, kind: 'MiddlewareNode' });
      addNode(snapshot, { id: middlewareId, kind: 'MiddlewareNode', subtype: 'auth', appliesTo: [identity] });
      addEdge(snapshot, detection.symbol ? nodeId({ file: detection.source.file, symbol: detection.symbol, line: span, endLine: span, kind: 'HandlerNode' }) : id, middlewareId, 'GUARDED_BY');
    }
    for (const effect of detection.effects ?? []) {
      const effectId = nodeId({ file: detection.source.file, symbol: `${effect.type}:${effect.target ?? effect.topic ?? ''}`, line: span, endLine: span, kind: 'EffectNode' });
      addNode(snapshot, { id: effectId, kind: 'EffectNode', effect_kind: effect.type, target: effect.target ?? effect.topic ?? null });
      addEdge(snapshot, id, effectId, 'CAUSES');
    }
  }

  for (const weak of weakConfigs) {
    const configId = nodeId({ file: weak.file, symbol: weak.value, line: 1, endLine: 1, kind: 'ConfigNode' });
    addNode(snapshot, { id: configId, kind: 'ConfigNode', source_file: weak.file, key: weak.value, valueRef: weak.value });
    for (const node of entryNodes) {
      if ((node.path ?? node.topic ?? '').includes(weak.value)) addEdge(snapshot, configId, node.id, 'BINDS');
    }
  }

  // Same resource (or same topic) entries are related for impact analysis.
  for (let i = 0; i < entryNodes.length; i += 1) {
    for (let j = i + 1; j < entryNodes.length; j += 1) {
      const a = entryNodes[i];
      const b = entryNodes[j];
      const resource = n => (n.path ?? n.topic ?? '').split('/').slice(0, 3).join('/');
      if (resource(a) && resource(a) === resource(b)) addEdge(snapshot, a.id, b.id, 'RELATES_TO');
    }
  }
}

export function buildSnapshot(repo, opts = {}) {
  const snapshot = emptySnapshot({
    backend: opts.backend ?? 'builtin',
    chain: opts.chain ?? [],
    repo: path.resolve(repo),
    commit: opts.commit ?? gitCommit(repo),
    config_hash: opts.config_hash ?? null,
  });
  const scope = opts.scope
    ? (Array.isArray(opts.scope) ? opts.scope : [opts.scope]).map(s => String(s).replace(/^\.\//, '').replace(/\/$/, ''))
    : [];
  const all = listFiles(repo).sort();
  const detections = [];
  const contracts = [];
  const weakConfigs = [];
  for (const rel of all) {
    const abs = path.join(repo, rel);
    const ext = path.extname(rel).toLowerCase();
    if (scope.length && !scope.some(s => rel === s || rel.startsWith(`${s}/`))) {
      snapshot.files_skipped.push({ file: rel, reason: 'outside-scope' });
      continue;
    }
    if (!CODE_EXT.has(ext) && !DATA_EXT.has(ext)) {
      snapshot.files_skipped.push({ file: rel, reason: 'unsupported-extension' });
      continue;
    }
    const text = readText(abs, '');
    if (text === null) {
      snapshot.files_skipped.push({ file: rel, reason: 'unreadable' });
      continue;
    }
    snapshot.files_scanned += 1;
    if (CODE_EXT.has(ext)) {
      const local = applyTextRules(repo, rel, text);
      if (ext === '.proto') augmentProto(local, text);
      if (ext === '.graphql' || ext === '.gql') augmentGraphql(local, text);
      for (const detection of local) {
        if (detection.contract && Object.keys(detection.contract).length) detection.signals.contract = 1;
      }
      detections.push(...local);
      if (ext === '.proto' || ext === '.graphql' || ext === '.gql') {
        contracts.push({ file: rel, format: ext === '.proto' ? 'proto' : 'graphql-sdl', operations: local.map(d => d.identity), text });
      }
    }
    if (DATA_EXT.has(ext)) {
      const data = readStructured(rel, text);
      if (/(?:^|\/)(?:openapi|swagger)\.(?:ya?ml|json)$/i.test(rel) || data?.openapi || data?.swagger) {
        const local = openApiDetections(rel, text, data);
        detections.push(...local);
        contracts.push({ file: rel, format: 'openapi', operations: local.map(d => d.identity), data });
      } else if (/(?:^|\/)asyncapi\.(?:ya?ml|json)$/i.test(rel) || data?.asyncapi) {
        const local = asyncApiDetections(rel, text, data);
        detections.push(...local);
        contracts.push({ file: rel, format: 'asyncapi', operations: local.map(d => d.identity), data });
      } else {
        weakConfigs.push(...configSignals(repo, rel, text));
      }
    }
  }

  // Contract files are the source of truth for schema fields: contract detections
  // replace implementation-only guesses on the same protocol identity.
  const byIdentity = new Map();
  for (const detection of detections) {
    const identity = canonicalIdentity(detection.kind, detection.identity);
    if (!byIdentity.has(identity)) byIdentity.set(identity, []);
    byIdentity.get(identity).push(detection);
  }
  for (const [, group] of byIdentity) {
    const contractDetection = group.find(d => d.signals?.contract);
    if (!contractDetection) continue;
    for (const detection of group) {
      if (detection === contractDetection) continue;
      if (contractDetection.contract && Object.keys(contractDetection.contract).length) detection.contract = contractDetection.contract;
      detection.route = { ...(detection.route ?? {}), ...(contractDetection.route ?? {}) };
      detection.auth = detection.auth ?? contractDetection.auth;
      detection.contract_ref = contractDetection.contract_ref ?? detection.contract_ref;
    }
  }

  makeNodes(snapshot, detections, weakConfigs);

  for (const contract of contracts) {
    const schemaId = nodeId({ file: contract.file, symbol: contract.format, line: 1, endLine: 1, kind: 'SchemaNode' });
    addNode(snapshot, {
      id: schemaId, kind: 'SchemaNode', format: contract.format,
      ref: contract.file, operations: contract.operations, source: { file: contract.file, line: 1 },
    });
    const identities = new Set(detections.filter(d => d.contract_file === contract.file)
      .map(d => canonicalIdentity(d.kind, d.identity)));
    for (const node of snapshot.nodes.filter(n => n.kind === 'EntryNode' && identities.has(n.identity))) {
      addEdge(snapshot, schemaId, node.id, 'DESCRIBES');
    }
  }

  // Every signal for one protocol identity shares the same handler relationship.
  const handlerByIdentity = new Map();
  for (const node of snapshot.nodes.filter(n => n.kind === 'HandlerNode')) {
    for (const identity of node.entryIds ?? []) handlerByIdentity.set(identity, node.id);
  }
  for (const node of snapshot.nodes.filter(n => n.kind === 'EntryNode')) {
    const handlerId = handlerByIdentity.get(node.identity);
    if (handlerId) addEdge(snapshot, node.id, handlerId, 'HANDLED_BY');
  }

  snapshot.detections = detections;
  snapshot.contracts = contracts;
  snapshot.confidence_distribution = confidenceDistribution(snapshot);
  snapshot.files_skipped.sort((a, b) => a.file.localeCompare(b.file));
  return snapshot;
}

export class BuiltinAdapter {
  constructor() {
    this.name = 'builtin';
    this.capabilities = ['callgraph', 'symbol-refs', 'semantic-search', 'config-scan'];
    this.snapshot = null;
  }

  async index(repo, opts = {}) {
    this.snapshot = buildSnapshot(repo, opts);
    return this.snapshot;
  }

  async queryNodes(_repo, q = {}) {
    this.snapshot ??= emptySnapshot();
    return querySnapshotNodes(this.snapshot, q);
  }

  async neighbors(id, dir = 'out', depth = 1) {
    this.snapshot ??= emptySnapshot();
    return snapshotNeighbors(this.snapshot, id, dir, depth);
  }

  async refs(symbol) {
    this.snapshot ??= emptySnapshot();
    return snapshotRefs(this.snapshot, symbol);
  }

  async search(text, topK = 20) {
    this.snapshot ??= emptySnapshot();
    return snapshotSearch(this.snapshot, text, topK);
  }

  async signatureOf(nodeIdValue) {
    this.snapshot ??= emptySnapshot();
    return snapshotSignatureOf(this.snapshot, nodeIdValue);
  }
}
