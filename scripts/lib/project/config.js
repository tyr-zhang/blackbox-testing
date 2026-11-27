import path from 'node:path';
import { readYaml, exists, listFiles } from './fsutil.js';
import { fail } from '../cli/errors.js';

const DEFAULTS = {
  schema_version: 1,
  service: 'service',
  contract_version: 'v1',
  default_env: 'local',
  allowed_hosts: ['127.0.0.1', 'localhost'],
  scan: { repo: null, scope: [], backend: 'auto', no_fallback: false },
  generation: { auto_approve: false },
};

export function loadConfig(project) {
  const file = path.join(project, 'config.yaml');
  if (!exists(file)) fail('E_NOT_FOUND', `Missing config.yaml in ${project}`);
  const raw = readYaml(file, {}) ?? {};
  return {
    ...DEFAULTS,
    ...raw,
    scan: { ...DEFAULTS.scan, ...(raw.scan ?? {}) },
    generation: { ...DEFAULTS.generation, ...(raw.generation ?? {}) },
  };
}

export function loadEntries(project) {
  const data = readYaml(path.join(project, 'catalog', 'entries.yaml'), []);
  return Array.isArray(data) ? data : [];
}

export function loadCaseFiles(project) {
  return listFiles(path.join(project, 'cases'), { extensions: ['.yaml', '.yml'] })
    .filter(f => path.basename(f) !== 'meta.yaml')
    .map(f => ({ file: path.join(project, 'cases', f), data: readYaml(path.join(project, 'cases', f)) }))
    .filter(item => item.data && typeof item.data === 'object' && item.data.id);
}
