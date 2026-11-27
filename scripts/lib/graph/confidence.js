// Confidence fusion. The weights are part of the public contract: do not change them
// without changing every consumer that reasons about scan thresholds.
export const CONFIDENCE_WEIGHTS = Object.freeze({
  graph: 0.45,
  annotation: 0.25,
  contract: 0.20,
  runtime: 0.10,
});

export const CONFIDENCE_THRESHOLDS = Object.freeze({ review: 0.5, active: 0.75 });

export function signalSet(partial = {}) {
  return {
    graph: Number(partial.graph) ? 1 : 0,
    annotation: Number(partial.annotation) ? 1 : 0,
    contract: Number(partial.contract) ? 1 : 0,
    runtime: Number(partial.runtime) ? 1 : 0,
  };
}

export function computeConfidence(signals = {}) {
  const s = signalSet(signals);
  const raw = CONFIDENCE_WEIGHTS.graph * s.graph
    + CONFIDENCE_WEIGHTS.annotation * s.annotation
    + CONFIDENCE_WEIGHTS.contract * s.contract
    + CONFIDENCE_WEIGHTS.runtime * s.runtime;
  // Floating point noise must not move an entry across a threshold.
  return Math.round(raw * 1000) / 1000;
}

export function statusForConfidence(confidence) {
  if (confidence >= CONFIDENCE_THRESHOLDS.active) return 'active';
  if (confidence >= CONFIDENCE_THRESHOLDS.review) return 'review-needed';
  return 'below-threshold';
}

export function histogram(records = []) {
  const out = { low: 0, review: 0, high: 0 };
  for (const record of records) {
    const value = typeof record === 'number' ? record : record?.confidence;
    if (typeof value !== 'number') continue;
    if (value >= CONFIDENCE_THRESHOLDS.active) out.high += 1;
    else if (value >= CONFIDENCE_THRESHOLDS.review) out.review += 1;
    else out.low += 1;
  }
  return {
    ...out,
    '<0.5': out.low,
    '0.5-0.75': out.review,
    '>=0.75': out.high,
  };
}
