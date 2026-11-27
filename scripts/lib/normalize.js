export function normalizePath(p = '') {
  let out = String(p).trim();
  if (!out.startsWith('/')) out = `/${out}`;
  out = out.replace(/\{[^}]+\}/g, '{}');       // path params lose names
  out = out.replace(/:([A-Za-z_][\w]*)/g, '{}'); // Express-style params
  out = out.replace(/\/{2,}/g, '/');
  if (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

export function normalizeIdentity(kind, raw) {
  if (kind === 'api' || kind === 'graphql' || kind === 'websocket') {
    const s = String(raw).trim();
    const m = s.match(/^([A-Za-z]+)\s+(\S+)/);
    return m ? `${m[1].toUpperCase()} ${normalizePath(m[2])}` : normalizePath(s);
  }
  if (kind === 'msg') return String(raw).replace(/\s+/g, ' ').trim();
  return String(raw).trim();
}

export function entryIdentityFrom(entry) {
  if (entry.route?.topic) return `${entry.route.broker ?? 'broker'}:${entry.route.topic}:${entry.route.event_type ?? ''}`.replace(/:$/, '');
  if (entry.route?.operation) return `GRAPHQL ${entry.route.operation}`;
  if (entry.route?.command) return `CLI ${entry.route.command}`;
  if (entry.route?.schedule) return `SCHEDULE ${entry.route.schedule}`;
  if (entry.route?.method) return `${entry.route.method.toUpperCase()} ${normalizePath(entry.route.path)}`;
  return entry.identity;
}

// Remove implementation-coupled keys recursively; used when evidence feeds catalog/cases.
export function stripImplementation(value) {
  if (Array.isArray(value)) return value.map(stripImplementation);
  if (!value || typeof value !== 'object') return value;
  const blocked = new Set(['source', 'graph_node', 'graph_nodes', 'commit', 'line', 'file', 'class', 'symbol', 'annotation', 'node_id', 'handler', 'signature']);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => !blocked.has(k))
      .map(([k, v]) => [k, stripImplementation(v)])
  );
}

export function compareIdentity(a, b) {
  return String(a).localeCompare(String(b));
}
