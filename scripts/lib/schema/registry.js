import fs from 'node:fs';
import path from 'node:path';
import { Ajv2020, addFormats, PLUGIN_ROOT } from '../deps.js';

const SCHEMA_DIR = path.join(PLUGIN_ROOT, 'schemas');
let instance = null;

export function registry() {
  if (instance) return instance;
  const ajv = new (Ajv2020())({ strict: false, allErrors: true, validateFormats: true });
  addFormats()(ajv);
  const schemas = new Map();

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith('.schema.json')) {
        const schema = JSON.parse(fs.readFileSync(abs, 'utf8'));
        ajv.addSchema(schema);
        const rel = path.relative(SCHEMA_DIR, abs).replace(/\\/g, '/');
        const name = rel.replace(/\.schema\.json$/, '').replace(/\//g, '.');
        schemas.set(name, { schema, validate: ajv.getSchema(schema.$id) });
      }
    }
  }
  walk(SCHEMA_DIR);
  instance = { ajv, names: [...schemas.keys()], get(name) { return schemas.get(name); } };
  return instance;
}

export function validate(name, value) {
  const item = registry().get(name);
  if (!item) throw new Error(`Unknown schema: ${name}`);
  const ok = item.validate(value);
  return {
    ok: Boolean(ok),
    errors: item.validate.errors?.map(e => ({
      instancePath: e.instancePath || '/',
      message: e.message,
      params: e.params,
    })) ?? [],
  };
}

export function assertValid(name, value) {
  const result = validate(name, value);
  if (!result.ok) {
    const err = new Error(`${name} schema violation: ${result.errors.map(e => `${e.instancePath} ${e.message}`).join('; ')}`);
    err.code = 'E_SCHEMA';
    err.details = result.errors;
    throw err;
  }
  return value;
}
