// Per-case isolation: unique correlation ids and business identifiers so
// concurrent cases never collide on shared resources.
import { shortHash } from '../ids.js';

export function createRunContext(runId, { envName, flags = {}, tag } = {}) {
  const shortId = shortHash(`${runId}-${envName ?? ''}`, 8);
  return {
    id: runId,
    short_id: shortId,
    env: envName,
    correlation_id: `bb-${shortId}`,
    tags: tag ?? flags.tag ?? [],
  };
}

export function createCaseContext(runContext = {}, testCase = {}) {
  const caseId = String(testCase.id ?? 'case');
  const key = `${runContext.correlation_id}-${caseId}-${Date.now()}-${Math.random()}`;
  const unique = shortHash(key, 10);
  return {
    ...runContext,
    case_id: caseId,
    correlation_id: `bb-${shortHash(key, 12)}`,
    short_id: unique.slice(0, 8),
    unique_id: unique,
    sku: `SKU-${unique}`,
    order_id: `ord-${unique}`,
    prefix: `bb-${unique}`,
  };
}
