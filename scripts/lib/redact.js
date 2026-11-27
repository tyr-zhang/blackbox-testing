const SECRET_KEY = /(authorization|cookie|set-cookie|token|password|secret|api[-_]?key|credential)/i;

function walk(value, fn, path = '') {
  if (Array.isArray(value)) return value.map((v, i) => walk(v, fn, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, fn, path ? `${path}.${k}` : k)]));
  }
  return fn(value, path);
}

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => {
    if (SECRET_KEY.test(k)) return [k, '<redacted>'];
    if (typeof v === 'string' && /\$\{[A-Z_][A-Z0-9_]*\}/.test(v)) return [k, v.replace(/\$\{[A-Z_][A-Z0-9_]*\}/g, '<redacted>')];
    return [k, redact(v)];
  }));
}

export function redactHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, SECRET_KEY.test(k) ? '<redacted>' : v]));
}

// Replace literal secret values in free text (logs) without leaking them.
export function scrub(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets.filter(Boolean)) out = out.split(String(s)).join('<redacted>');
  return out;
}

export { walk as transformLeaves };
