import path from 'node:path';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import { YAML } from '../deps.js';
import { PLUGIN_ROOT } from '../deps.js';
import { assertValid } from '../schema/registry.js';
import { readText } from '../project/fsutil.js';
import { assertWithin, projectPath } from '../project/paths.js';
import { RULES, violation } from './rules.js';

const BUILTINS = new Set(builtinModules.flatMap(name => [name, `node:${name}`]));
const SDK = path.join(PLUGIN_ROOT, 'scripts', 'lib', 'drivers', 'sdk.js');

function isBuiltin(specifier) {
  return BUILTINS.has(specifier) || specifier.startsWith('node:');
}

function isAllowedLocal(project, fromFile, specifier) {
  const abs = specifier.startsWith('.') ? path.resolve(path.dirname(fromFile), specifier) : path.resolve(project, specifier);
  const candidates = [abs];
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) candidates.push(path.join(abs, 'index.js'), path.join(abs, 'index.mjs'));
  return candidates.some(candidate => {
    if (candidate === SDK) return true;
    let rel;
    try { rel = path.relative(project, assertWithin(project, candidate)).split(path.sep).join('/'); } catch { return false; }
    return rel.startsWith('drivers/') || rel === 'scripts/lib/drivers/sdk.js';
  });
}

export function extractImports(source) {
  const specifiers = [];
  const patterns = [
    /(?:^|\s)(?:import|export)\s+(?:[\s\S]*?\sfrom\s+)?['"]([^'"]+)['"]/gm,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.push(match[1]);
  }
  return [...new Set(specifiers)];
}

export function loadDriversManifest(project, file) {
  if (!file) return null;
  const abs = projectPath(project, file);
  const text = readText(abs);
  if (text === null) throw Object.assign(new Error(`Missing drivers manifest: ${file}`), { code: 'E_NOT_FOUND' });
  let data;
  try {
    data = /\.ya?ml$/i.test(file) ? YAML().parse(text) : JSON.parse(text);
  } catch (err) {
    throw Object.assign(new Error(`Invalid drivers manifest ${file}: ${err.message}`), { code: 'E_SCHEMA' });
  }
  return assertValid('handoff.drivers', data);
}

export function lintDrivers(project, manifest) {
  const found = [];
  if (!manifest) return found;
  for (const driver of manifest.drivers ?? []) {
    let abs;
    try { abs = projectPath(project, driver.path); } catch {
      found.push(violation(null, driver.path, RULES.driverLocation, `Driver ${driver.path} is outside the test project`));
      continue;
    }
    const rel = path.relative(project, abs).split(path.sep).join('/');
    if (!rel.startsWith('drivers/')) {
      found.push(violation(null, rel, RULES.driverLocation, `Custom driver ${rel} must live under drivers/`));
    }
    const source = readText(abs, '');
    if (source === null) {
      found.push(violation(null, rel, RULES.driver, `Custom driver ${rel} does not exist`));
      continue;
    }
    for (const specifier of extractImports(source)) {
      if (isBuiltin(specifier) || isAllowedLocal(project, abs, specifier)) continue;
      found.push(violation(null, rel, RULES.driver, `Driver import ${specifier} is not a node builtin, drivers/ file or protocol SDK`));
    }
  }
  return found;
}
