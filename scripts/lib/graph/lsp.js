import path from 'node:path';
import fs from 'node:fs';
import { emptySnapshot, queryNodes, neighbors, refs, search, signatureOf } from './snapshot.js';

export const LSP_CONFIG = '.lsp.json';

export function detectLspConfig(repo) {
  const file = path.join(repo, LSP_CONFIG);
  return fs.existsSync(file) ? file : null;
}

// The plugin intentionally ships no language-server client. Reading .lsp.json
// lets us report the backend honestly and fall back with an explicit reason.
export class LspAdapter {
  constructor() {
    this.name = 'lsp';
    this.capabilities = ['symbol-refs'];
    this.snapshot = null;
  }

  available(repo) {
    return Boolean(detectLspConfig(repo));
  }

  async index(repo) {
    const file = detectLspConfig(repo);
    if (!file) throw new Error(`no ${LSP_CONFIG} in repo`);
    let config;
    try {
      config = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(`cannot read ${LSP_CONFIG}: ${err.message}`);
    }
    if (!config || typeof config !== 'object') throw new Error(`${LSP_CONFIG} is not an object`);
    throw new Error('LSP backend unavailable: no language-server client bundled in this plugin');
  }

  async queryNodes(_repo, q = {}) { this.snapshot ??= emptySnapshot(); return queryNodes(this.snapshot, q); }
  async neighbors(id, dir = 'out', depth = 1) { this.snapshot ??= emptySnapshot(); return neighbors(this.snapshot, id, dir, depth); }
  async refs(symbol) { this.snapshot ??= emptySnapshot(); return refs(this.snapshot, symbol); }
  async search(text, topK = 20) { this.snapshot ??= emptySnapshot(); return search(this.snapshot, text, topK); }
  async signatureOf(id) { this.snapshot ??= emptySnapshot(); return signatureOf(this.snapshot, id); }
}
