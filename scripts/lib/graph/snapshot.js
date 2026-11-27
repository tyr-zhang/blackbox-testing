import { canonical, shortHash } from '../ids.js';

export const GRAPH_VERSION = 1;

export const NODE_KINDS = new Set([
  'EntryNode', 'HandlerNode', 'ContractNode', 'MiddlewareNode',
  'EffectNode', 'ConfigNode', 'SchemaNode',
]);

export const EDGE_TYPES = new Set([
  'HANDLED_BY', 'USES_CONTRACT', 'GUARDED_BY', 'CAUSES',
  'BINDS', 'DESCRIBES', 'RELATES_TO',
]);

export function nodeId({ file = '', symbol = '', line = 0, endLine = 0, kind = 'EntryNode' } = {}) {
  return `gn_${shortHash(canonical({ file, symbol, line, endLine, kind }), 12)}`;
}

export function edgeId(from, to, type) {
  return `ge_${shortHash(canonical({ from, to, type }), 10)}`;
}

export function emptySnapshot(meta = {}) {
  return {
    version: GRAPH_VERSION,
    backend: meta.backend ?? 'builtin',
    chain: meta.chain ?? [],
    repo: meta.repo ?? null,
    commit: meta.commit ?? null,
    config_hash: meta.config_hash ?? null,
    files_scanned: 0,
    files_skipped: [],
    nodes: [],
    edges: [],
    detections: [],
    contracts: [],
  };
}

export function addNode(snapshot, node) {
  const id = node.id ?? nodeId(node);
  const existing = snapshot.nodes.find(n => n.id === id);
  if (existing) {
    Object.assign(existing, node, { id });
    return existing;
  }
  const full = { id, ...node };
  snapshot.nodes.push(full);
  return full;
}

export function addEdge(snapshot, from, to, type, extra = {}) {
  if (!from || !to || !EDGE_TYPES.has(type)) return null;
  const id = extra.id ?? edgeId(from, to, type);
  if (snapshot.edges.some(e => e.id === id)) return null;
  const edge = { id, from, to, type, ...extra };
  snapshot.edges.push(edge);
  return edge;
}

export function queryNodes(snapshot, q = {}) {
  const { kind, label, file, transport, id } = q;
  return snapshot.nodes.filter(node => {
    if (id && node.id !== id) return false;
    if (kind && node.kind !== kind && node.node_kind !== kind) return false;
    if (transport && node.transport !== transport) return false;
    if (file && !(node.source?.file ?? node.file ?? '').includes(file)) return false;
    if (label) {
      const haystack = [node.symbol, node.path, node.topic, node.method, node.label, node.identity]
        .filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(String(label).toLowerCase())) return false;
    }
    return true;
  });
}

export function neighbors(snapshot, nodeIdValue, dir = 'out', depth = 1) {
  const wanted = String(dir).toLowerCase() === 'in' ? 'in' : 'out';
  let frontier = new Set([nodeIdValue]);
  const seen = new Set();
  const edges = [];
  for (let level = 0; level < Math.max(1, Number(depth) || 1); level += 1) {
    const next = new Set();
    for (const edge of snapshot.edges) {
      const from = wanted === 'out' ? edge.from : edge.to;
      const to = wanted === 'out' ? edge.to : edge.from;
      if (!frontier.has(from) || seen.has(edge.id)) continue;
      edges.push(edge);
      seen.add(edge.id);
      next.add(to);
    }
    frontier = next;
    if (!frontier.size) break;
  }
  return edges;
}

export function refs(snapshot, symbol) {
  const needle = String(symbol ?? '').toLowerCase();
  if (!needle) return [];
  const locations = [];
  for (const node of snapshot.nodes) {
    const names = [node.symbol, node.path, node.topic, node.identity, node.type, node.target]
      .filter(Boolean).map(String);
    if (!names.some(name => name.toLowerCase().includes(needle))) continue;
    locations.push({
      node: node.id,
      file: node.source?.file ?? node.file ?? null,
      line: node.source?.line ?? node.line ?? null,
      symbol: node.symbol ?? names[0],
    });
  }
  return locations;
}

export function search(snapshot, text, topK = 20) {
  const terms = String(text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return snapshot.nodes
    .map(node => {
      const haystack = JSON.stringify(node).toLowerCase();
      const score = terms.reduce((n, term) => n + (haystack.includes(term) ? 1 : 0), 0);
      return { node, score };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id))
    .slice(0, Math.max(1, Number(topK) || 20))
    .map(item => item.node);
}

export function signatureOf(snapshot, nodeIdValue) {
  const node = snapshot.nodes.find(n => n.id === nodeIdValue);
  if (!node) return null;
  // Only implementation data: path/topic, symbol and source span. Never public contract.
  return `sha256:${shortHash(canonical({ source: node.source, symbol: node.symbol, path: node.path, topic: node.topic }), 16)}`;
}

export function confidenceDistribution(snapshot) {
  const out = { high: 0, review: 0, low: 0 };
  for (const node of snapshot.nodes) {
    if (node.kind !== 'EntryNode') continue;
    const confidence = node.confidence ?? 0;
    if (confidence >= 0.75) out.high += 1;
    else if (confidence >= 0.5) out.review += 1;
    else out.low += 1;
  }
  return out;
}

export function normalizeSnapshot(snapshot) {
  const out = snapshot && typeof snapshot === 'object' ? snapshot : emptySnapshot();
  out.nodes = Array.isArray(out.nodes) ? out.nodes : [];
  out.edges = Array.isArray(out.edges) ? out.edges : [];
  out.detections = Array.isArray(out.detections) ? out.detections : [];
  out.contracts = Array.isArray(out.contracts) ? out.contracts : [];
  out.files_skipped = Array.isArray(out.files_skipped) ? out.files_skipped : [];
  out.chain = Array.isArray(out.chain) ? out.chain : [];
  return out;
}
