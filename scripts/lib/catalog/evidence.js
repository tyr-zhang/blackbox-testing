import path from 'node:path';
import { assertValid } from '../schema/registry.js';
import { readYaml, writeYaml } from '../project/fsutil.js';

export const EVIDENCE_FILE = path.join('evidence', 'entry-evidence.yaml');

export function readEvidence(project) {
  const data = readYaml(path.join(project, EVIDENCE_FILE), []);
  return Array.isArray(data) ? data : [];
}

export function writeEvidence(project, records) {
  const clean = records.map(record => {
    const item = { ...record };
    if (item.confidence === undefined) delete item.confidence;
    if (!item.graph_node) delete item.graph_node;
    return assertValid('evidence', item);
  });
  writeYaml(path.join(project, EVIDENCE_FILE), clean);
  return clean;
}

export function evidenceFor(records, entryId) {
  return records.find(record => record.entry_id === entryId) ?? null;
}

// Evidence signatures capture implementation drift; catalog signatures capture contract drift.
export function implementationFingerprint(record) {
  if (!record) return null;
  return JSON.stringify({
    source: record.source ?? null,
    graph_node: record.graph_node ?? null,
    rules: (record.evidence ?? []).map(e => `${e.rule}@${e.at ?? ''}`),
  });
}
