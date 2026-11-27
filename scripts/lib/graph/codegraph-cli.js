import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { emptySnapshot, addNode, addEdge, nodeId, queryNodes, neighbors, refs, search, signatureOf } from './snapshot.js';
import { buildSnapshot } from './builtin.js';

export const CODEGRAPH_BIN = path.join(os.homedir(), '.local', 'bin', 'codegraph');

export function detectCodegraphCli() {
  if (fs.existsSync(CODEGRAPH_BIN)) return CODEGRAPH_BIN;
  for (const dir of String(process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(dir || '.', 'codegraph');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function normalizeExternal(data, meta) {
  if (!data || (!Array.isArray(data.nodes) && !Array.isArray(data.entities))) {
    throw new Error('codegraph output has no nodes/entities array');
  }
  const snapshot = emptySnapshot(meta);
  const kindMap = {
    entry: 'EntryNode', handler: 'HandlerNode', contract: 'ContractNode',
    middleware: 'MiddlewareNode', effect: 'EffectNode', config: 'ConfigNode',
    schema: 'SchemaNode',
  };
  const idMap = new Map();
  for (const raw of data.nodes ?? data.entities ?? []) {
    const kind = kindMap[String(raw.kind ?? raw.type ?? raw.label ?? '').toLowerCase()]
      ?? (String(raw.kind ?? raw.type ?? '').startsWith('Entry') ? 'EntryNode' : String(raw.kind ?? raw.type ?? 'HandlerNode'));
    const source = raw.source ?? (raw.file ? { file: raw.file, line: raw.line ?? 1 } : {});
    const id = raw.id ?? nodeId({ file: source.file, symbol: raw.symbol ?? raw.name ?? '', line: source.line ?? 1, kind });
    idMap.set(raw.id ?? id, id);
    addNode(snapshot, {
      id, kind,
      transport: raw.transport ?? null,
      identity: raw.identity ?? raw.label ?? raw.name ?? null,
      symbol: raw.symbol ?? raw.name ?? null,
      path: raw.path ?? null,
      topic: raw.topic ?? null,
      method: raw.method ?? null,
      source: { file: source.file ?? null, line: source.line ?? 1 },
      confidence: Number(raw.confidence) || (kind === 'EntryNode' ? 0.45 : 0),
      rule: raw.rule ?? null,
      framework: raw.framework ?? null,
      signature: raw.signature ?? null,
    });
  }
  for (const raw of data.edges ?? data.relations ?? []) {
    const from = idMap.get(raw.from ?? raw.source) ?? raw.from ?? raw.source;
    const to = idMap.get(raw.to ?? raw.target) ?? raw.to ?? raw.target;
    const type = String(raw.type ?? '').toUpperCase();
    addEdge(snapshot, from, to, type);
  }
  snapshot.detections = snapshot.nodes
    .filter(n => n.kind === 'EntryNode')
    .map(n => ({
      kind: n.identity?.startsWith('kafka:') ? 'msg' : 'api',
      transport: n.transport ?? 'http',
      identity: n.identity ?? n.path ?? n.topic,
      path: n.path, topic: n.topic, method: n.method,
      source: { file: n.source?.file ?? 'unknown', line: n.source?.line ?? 1 },
      symbol: n.symbol,
      rule: n.rule ?? 'codegraph-node',
      framework: n.framework ?? 'codegraph',
      signals: { graph: 1, annotation: n.rule ? 1 : 0, contract: 0, runtime: 0 },
      rule_evidence: [{ rule: n.rule ?? 'codegraph-node', at: `${n.source?.file ?? 'unknown'}:${n.source?.line ?? 1}` }],
    }));
  return snapshot;
}

export class CodegraphCliAdapter {
  constructor() {
    this.name = 'codegraph-cli';
    this.capabilities = ['callgraph', 'symbol-refs', 'semantic-search'];
    this.snapshot = null;
    this.binary = detectCodegraphCli();
  }

  available() {
    return Boolean(this.binary);
  }

  async index(repo, opts = {}) {
    if (!this.binary) throw new Error('codegraph CLI not found at ~/.local/bin/codegraph');
    // `codegraph index` writes .codegraph/ beside its target. The SUT is read-only,
    // so indexing happens on a private copy; auto mode skips this backend entirely.
    const copy = opts.native_copy_dir;
    if (!copy) throw new Error('native codegraph indexing writes .codegraph/ into the SUT; use --backend codegraph-cli to index a private copy');
    try {
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.rmSync(copy, { recursive: true, force: true });
      fs.cpSync(repo, copy, { recursive: true, errorOnExist: false });
      execFileSync(this.binary, ['index', '--quiet', copy], {
        encoding: 'utf8', timeout: opts.timeout_ms ?? 60000, stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      throw new Error(`codegraph CLI failed: ${err.message}`);
    }
    this.snapshot = buildSnapshot(copy, {
      ...opts, backend: this.name, chain: opts.chain ?? [], repo: copy,
    });
    this.snapshot.repo = repo;
    this.snapshot.native_index = copy;
    return this.snapshot;
  }

  async queryNodes(_repo, q = {}) { this.snapshot ??= emptySnapshot(); return queryNodes(this.snapshot, q); }
  async neighbors(id, dir = 'out', depth = 1) { this.snapshot ??= emptySnapshot(); return neighbors(this.snapshot, id, dir, depth); }
  async refs(symbol) { this.snapshot ??= emptySnapshot(); return refs(this.snapshot, symbol); }
  async search(text, topK = 20) { this.snapshot ??= emptySnapshot(); return search(this.snapshot, text, topK); }
  async signatureOf(id) { this.snapshot ??= emptySnapshot(); return signatureOf(this.snapshot, id); }
}
