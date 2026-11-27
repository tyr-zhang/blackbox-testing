import { createRequire as nodeCreateRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// ESM ignores NODE_PATH. Resolve dependencies from the plugin directory first,
// then from ${CLAUDE_PLUGIN_DATA} (where marketplace installs may place node_modules).
function requireFrom(dir) {
  const marker = path.join(dir, 'package.json');
  if (!fs.existsSync(marker)) return null;
  try {
    return nodeCreateRequire(marker);
  } catch {
    return null;
  }
}

const dataDir = process.env.CLAUDE_PLUGIN_DATA;
const loaders = [requireFrom(PLUGIN_ROOT), dataDir ? requireFrom(dataDir) : null].filter(Boolean);

export function req(name) {
  for (const loader of loaders) {
    try {
      return loader(name);
    } catch (err) {
      if (err?.code !== 'MODULE_NOT_FOUND') throw err;
    }
  }
  throw new Error(`Dependency "${name}" not found. Run npm install in ${PLUGIN_ROOT} or ${CLAUDE_PLUGIN_DATA || '<CLAUDE_PLUGIN_DATA>'}.`);
}

export const YAML = () => req('yaml');
export const Ajv = () => {
  const mod = req('ajv');
  return mod.default ?? mod;
};
export const Ajv2020 = () => {
  const mod = req('ajv/dist/2020');
  return mod.default ?? mod;
};
export const addFormats = () => {
  const mod = req('ajv-formats');
  return mod.default ?? mod;
};
export const Database = () => {
  const mod = req('better-sqlite3');
  return mod.default ?? mod;
};
