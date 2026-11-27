import path from 'node:path';
import { caseId as makeCaseId, caseFingerprint, canonical, sha256Hex, shortHash } from '../ids.js';
import { CASE_ID_PREFIX } from '../constants.js';

export { caseFingerprint, canonical, sha256Hex, shortHash };

const PREFIX_TO_KIND = Object.fromEntries(Object.entries(CASE_ID_PREFIX).map(([kind, prefix]) => [prefix, kind]));

export function caseId(spec) {
  return makeCaseId(spec);
}

export function isCaseId(id) {
  return /^TC-[A-Z0-9]+-[A-Za-z0-9._-]+$/.test(String(id));
}

export function caseKind(testCase = {}) {
  const kindPart = String(testCase.entry_id ?? '').split(':')[1];
  if (kindPart && PREFIX_TO_KIND[kindPart.toUpperCase()]) return PREFIX_TO_KIND[kindPart.toUpperCase()];
  const prefix = String(testCase.id ?? '').split('-')[1];
  return PREFIX_TO_KIND[prefix] ?? 'api';
}

// Case assets live at cases/<kind>/<id>.yaml. IDs are validated so this is
// always inside the project's cases directory.
export function caseRelativePath(testCase) {
  if (!isCaseId(testCase?.id)) throw new Error(`Invalid case id: ${testCase?.id}`);
  return path.join('cases', caseKind(testCase), `${testCase.id}.yaml`);
}
