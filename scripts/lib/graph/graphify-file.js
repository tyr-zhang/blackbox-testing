import path from 'node:path';
import fs from 'node:fs';
import { emptySnapshot, addNode, addEdge, nodeId, queryNodes, neighbors, refs, search, signatureOf } from './snapshot.js';

export const GRAPHIFY_CANDIDATES = [
  'graph.json', 'graphify.json', 'graph-export.json', 'codegraph.json',
  '.graphify/graph.json', '.graphify/export.json',
];

export function detectGraphifyFile(repo) {
  for (const rel of GRAPHIFY_CANDIDATES) {
    const abs = path.join(repo, rel);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

export class GraphifyFileAdapter {
  constructor() {
    this.name = 'graphify-file';
    this.capabilities = ['callgraph', 'semantic-search', 'config-scan'];
    this.snapshot = null;
  }

  available(repo) {
    return Boolean(detectGraphifyFile(repo));
  }

  async index(repo, opts = {}) {
    const file = detectGraphifyFile(repo);
    if (!file) throw new Error('no graphify export found in repo');
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(`cannot read graphify export ${file}: ${err.message}`);
    }
    const nodes = data.nodes ?? data.entities ?? data.graph?.nodes;
    if (!Array.isArray(nodes)) throw new Error(`graphify export ${file} has no nodes`);
    const snapshot = emptySnapshot({
      backend: this.name, chain: opts.chain ?? [], repo,
      commit: opts.commit ?? null, config_hash: opts.config_hash ?? null,
    });
    const ids = new Map();
    const kinds = {
      entry: 'EntryNode', handler: 'HandlerNode', contract: 'ContractNode',
      middleware: 'MiddlewareNode', effect: 'EffectNode', config: 'ConfigNode', schema: 'SchemaNode',
    };
    for (const raw of nodes) {
      const type = String(raw.kind ?? raw.type ?? '');
      const kind = kinds[type.toLowerCase()] ?? (type.startsWith('Entry') ? 'EntryNode' : type || 'HandlerNode');
      const source = raw.source ?? (raw.file ? { file: raw.file, line: raw.line ?? 1 } : {});
      const id = raw.id ?? nodeId({ file: source.file, symbol: raw.name ?? raw.symbol ?? '', line: source.line ?? 1, kind });
      ids.set(raw.id ?? id, id);
      addNode(snapshot, {
        id, kind, transport: raw.transport ?? null,
        identity: raw.identity ?? raw.label ?? raw.name ?? null,
        symbol: raw.symbol ?? raw.name ?? null,
        path: raw.path ?? null, topic: raw.topic ?? null, method: raw.method ?? null,
        source: { file: source.file ?? file, line: source.line ?? 1 },
        confidence: Number(raw.confidence) || (kind === 'EntryNode' ? 0.45 : 0),
        rule: raw.rule ?? 'graphify-node', framework: raw.framework ?? 'graphify',
      });
    }
    const edges = data.edges ?? data.relations ?? data.graph?.edges ?? [];
    for (const raw of Array.isArray(edges) ? edges : []) {
      const from = ids.get(raw.from ?? raw.source) ?? raw.from ?? raw.source;
      const to = ids.get(raw.to ?? raw.target) ?? raw.to ?? raw.target;
      addEdge(snapshot, from, to, String(raw.type ?? '').toUpperCase());
    }
    snapshot.detections = snapshot.nodes.filter(n => n.kind === 'EntryNode').map(n => ({
      kind: n.identity?.startsWith('kafka:') ? 'msg' : 'api',
      transport: n.transport ?? 'http',
      identity: n.identity ?? n.path ?? n.topic,
      path: n.path, topic: n.topic, method: n.method,
      source: { file: n.source?.file ?? 'unknown', line: n.source?.line ?? 1 },
      symbol: n.symbol, rule: n.rule ?? 'graphify-node', framework: 'graphify',
      signals: { graph: 1, annotation: 0, contract: 0, runtime: 0 },
      rule_evidence: [{ rule: n.rule ?? 'graphify-node', at: `${n.source?.file ?? 'unknown'}:${n.source?.line ?? 1}` }],
    }));
    this.snapshot = snapshot;
    return snapshot;
  }

  async queryNodes(_repo, q = {}) { this.snapshot ??= emptySnapshot(); return queryNodes(this.snapshot, q); }
  async neighbors(id, dir = 'out', depth = 1) { this.snapshot ??= emptySnapshot(); return neighbors(this.snapshot, id, dir, depth); }
  async refs(symbol) { this.snapshot ??= emptySnapshot(); return refs(this.snapshot, symbol); }
  async search(text, topK = 20) { this.snapshot ??= emptySnapshot(); return search(this.snapshot, text, topK); }
  async signatureOf(id) { this.snapshot ??= emptySnapshot(); return signatureOf(this.snapshot, id); }
}
