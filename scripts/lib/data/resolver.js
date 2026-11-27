import crypto from 'node:crypto';

const PLACEHOLDER = /\{\{\s*([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+)\s*\}\}/g;

export function lookup(context, dotted) {
  return String(dotted).split('.').reduce((value, key) => (
    value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key)
      ? value[key]
      : undefined
  ), context);
}

export function newContext(overrides = {}) {
  const correlationId = overrides.run?.correlation_id ?? crypto.randomUUID();
  const shortId = overrides.run?.short_id ?? correlationId.replace(/-/g, '').slice(0, 8);
  return {
    run: { correlation_id: correlationId, short_id: shortId },
    data: {}, auth: {}, capture: {}, env: {}, ...overrides,
    run: { correlation_id: correlationId, short_id: shortId, ...(overrides.run ?? {}) },
  };
}

// ${ENV_VAR} is deliberately left untouched: secrets are injected by the
// runner at execution time, never by the CLI at generation time.
export function resolvePlaceholders(value, context = {}, state = { unresolved: [] }) {
  if (typeof value === 'string') {
    return value.replace(PLACEHOLDER, (whole, key) => {
      const found = lookup(context, key);
      if (found === undefined || found === null) {
        state.unresolved.push(key);
        return whole;
      }
      return typeof found === 'object' ? JSON.stringify(found) : String(found);
    });
  }
  if (Array.isArray(value)) return value.map(item => resolvePlaceholders(item, context, state));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolvePlaceholders(item, context, state)]));
  }
  return value;
}

export function isGenerator(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && typeof value.generator === 'string');
}

export function applyGenerators(value, options = {}) {
  const { context = newContext(), counters = new Map(), pickIndex } = options;
  if (isGenerator(value)) {
    const name = value.generator;
    switch (name) {
      case 'uuid': return crypto.randomUUID();
      case 'now': return new Date().toISOString();
      case 'pick': {
        const values = Array.isArray(value.values) ? value.values : (Array.isArray(value.items) ? value.items : []);
        if (!values.length) return undefined;
        const index = Number.isInteger(pickIndex) ? pickIndex : Math.floor(Math.random() * values.length);
        return applyGenerators(values[index % values.length], { context, counters, pickIndex });
      }
      case 'sequence': {
        const key = value.key ?? value.name ?? 'default';
        const start = Number.isInteger(value.start) ? value.start : 1;
        const step = Number.isInteger(value.step) ? value.step : 1;
        const next = (counters.get(key) ?? start) + (counters.has(key) ? step : 0);
        counters.set(key, next);
        return next;
      }
      case 'template':
        return resolvePlaceholders(value.template ?? value.value ?? '', context);
      default:
        return value;
    }
  }
  if (Array.isArray(value)) return value.map(item => applyGenerators(item, options));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, applyGenerators(item, options)]));
  }
  if (typeof value === 'string') {
    // Support inline generator hints such as "{{gen.uuid}}" used by fixtures.
    if (/^\{\{\s*gen\.uuid\s*\}\}$/.test(value)) return crypto.randomUUID();
    if (/^\{\{\s*gen\.now\s*\}\}$/.test(value)) return new Date().toISOString();
  }
  return resolvePlaceholders(value, context);
}

export function resolveData(value, context = newContext(), options = {}) {
  const state = { unresolved: [] };
  const generated = applyGenerators(value, { context, counters: new Map(), ...options });
  const resolved = resolvePlaceholders(generated, context, state);
  return { value: resolved, unresolved: state.unresolved };
}
