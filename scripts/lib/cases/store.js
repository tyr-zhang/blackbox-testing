import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, exists, listFiles, readYaml, writeYaml } from '../project/fsutil.js';
import { projectPath } from '../project/paths.js';
import { fail } from '../cli/errors.js';
import { caseRelativePath, isCaseId } from './id.js';

const CASE_EXTENSIONS = ['.yaml', '.yml'];

function parseCase(file, rel) {
  const data = readYaml(file);
  if (!data || typeof data !== 'object' || typeof data.id !== 'string') return null;
  return { id: data.id, file, rel, data };
}

// YAML is the source of truth; the SQLite table is only an index.
export function caseFiles(project) {
  const root = projectPath(project, 'cases');
  const out = [];
  for (const rel of listFiles(root, { extensions: CASE_EXTENSIONS })) {
    if (path.basename(rel) === 'meta.yaml') continue;
    // Keep paths relative to the project root so index rows and git diffs agree.
    const projectRel = path.join('cases', rel);
    const item = parseCase(path.join(root, rel), projectRel);
    if (item) out.push(item);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function findCase(project, id) {
  if (!isCaseId(id)) fail('E_USAGE', `Invalid case id: ${id}`);
  return caseFiles(project).find(item => item.id === id) ?? null;
}

export function readCase(project, id) {
  const item = findCase(project, id);
  if (!item) fail('E_NOT_FOUND', `Case not found: ${id}`);
  return item;
}

export function casePath(project, testCase) {
  return projectPath(project, caseRelativePath(testCase));
}

export function writeCase(project, testCase, { force = false } = {}) {
  if (!isCaseId(testCase?.id)) fail('E_USAGE', `Invalid case id: ${testCase?.id}`);
  const file = casePath(project, testCase);
  if (!force && exists(file)) {
    const current = readYaml(file);
    if (current?.source === 'manual' || current?.locked === true) {
      fail('E_CONFLICT', `Refusing to overwrite manual or locked case ${testCase.id}`);
    }
  }
  ensureDir(path.dirname(file));
  writeYaml(file, testCase);
  return file;
}

export function removeCase(project, id) {
  const item = readCase(project, id);
  fs.unlinkSync(item.file);
  return item;
}
