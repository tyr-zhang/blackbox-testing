import { implementationFingerprint } from './evidence.js';

export function diffEntries({ before = [], after = [], oldEvidence = [], newEvidence = [] } = {}) {
  const beforeById = new Map(before.map(entry => [entry.id, entry]));
  const afterById = new Map(after.filter(e => e.status !== 'deprecated').map(entry => [entry.id, entry]));
  const oldEvidenceById = new Map(oldEvidence.map(record => [record.entry_id, record]));
  const newEvidenceById = new Map(newEvidence.map(record => [record.entry_id, record]));

  const added = [...afterById.keys()].filter(id => !beforeById.has(id)).sort();
  const removed = [...beforeById.keys()].filter(id => !afterById.has(id) && beforeById.get(id).status !== 'deprecated').sort();
  const contract_changed = [];
  const implementation_only = [];
  const unchanged = [];
  for (const [id, next] of afterById) {
    const previous = beforeById.get(id);
    if (!previous) continue;
    if (previous.signature !== next.signature) {
      contract_changed.push(id);
      continue;
    }
    const fingerprintBefore = implementationFingerprint(oldEvidenceById.get(id));
    const fingerprintAfter = implementationFingerprint(newEvidenceById.get(id));
    if (fingerprintBefore !== null && fingerprintAfter !== null && fingerprintBefore !== fingerprintAfter) {
      implementation_only.push(id);
    } else {
      unchanged.push(id);
    }
  }
  const total = added.length + removed.length + contract_changed.length + implementation_only.length + unchanged.length;
  return {
    added, removed, contract_changed, implementation_only, unchanged,
    counts: {
      added: added.length, removed: removed.length,
      contract_changed: contract_changed.length,
      implementation_only: implementation_only.length,
      unchanged: unchanged.length,
      total,
    },
    changed: added.length + removed.length + contract_changed.length + implementation_only.length > 0,
  };
}

export function formatDiff(summary) {
  const lines = [
    `entry diff: +${summary.counts.added} added, -${summary.counts.removed} removed, ~${summary.counts.contract_changed} contract changed, ${summary.counts.implementation_only} implementation-only`,
  ];
  for (const [label, ids] of Object.entries({
    added: summary.added, removed: summary.removed,
    contract_changed: summary.contract_changed, implementation_only: summary.implementation_only,
  })) {
    for (const id of ids) lines.push(`  ${label}: ${id}`);
  }
  return lines.join('\n');
}
