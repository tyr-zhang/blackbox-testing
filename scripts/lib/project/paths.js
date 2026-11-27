import path from 'node:path';
import fs from 'node:fs';

export function resolveProject(global = {}, cwd = process.cwd()) {
  const candidate = global.project ?? process.env.BB_PROJECT;
  if (candidate) {
    const abs = path.resolve(cwd, candidate);
    if (!fs.existsSync(path.join(abs, 'config.yaml'))) {
      throw Object.assign(new Error(`No config.yaml in ${abs}`), { code: 'E_USAGE' });
    }
    return abs;
  }
  let dir = path.resolve(cwd);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'config.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function assertWithin(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw Object.assign(new Error(`Path outside project: ${target}`), { code: 'E_UNSAFE' });
  }
  return path.resolve(target);
}

export function projectPath(project, ...parts) {
  return assertWithin(project, path.join(project, ...parts));
}
