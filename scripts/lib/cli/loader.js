import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN_ROOT } from '../deps.js';
import { t, translateMessage } from '../i18n/index.js';

export async function loadCommands(cwd = PLUGIN_ROOT) {
  const root = path.join(cwd, 'scripts', 'commands');
  const specs = [];
  if (!fs.existsSync(root)) return specs;

  async function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(abs);
      else if (entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')) {
        const mod = await import(pathToFileURL(abs).href);
        if (mod.spec?.path && typeof mod.spec.run === 'function') specs.push(mod.spec);
      }
    }
  }
  await walk(root);
  return specs.sort((a, b) => b.path.length - a.path.length || a.path.join(' ').localeCompare(b.path.join(' ')));
}

export function resolveCommand(specs, tokens) {
  for (const spec of specs) {
    if (spec.path.length <= tokens.length && spec.path.every((part, i) => part === tokens[i])) {
      return { spec, args: { tokens: tokens.slice(spec.path.length), flags: spec.flags ?? {}, raw: tokens } };
    }
  }
  return null;
}

export function helpText(specs, locale = 'en') {
  const lines = [t('cli.help.title', {}, locale), '', t('cli.help.commands', {}, locale)];
  const seen = new Set();
  for (const spec of [...specs].sort((a, b) => a.path.join(' ').localeCompare(b.path.join(' ')))) {
    const key = spec.path.join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`  ${key.padEnd(24)} ${translateMessage(spec.description ?? '', locale)}`);
  }
  const options = '--project <dir> | -p, --locale <en|zh-CN>, --json, --verbose, --quiet, --help, --version';
  lines.push('', t('cli.help.global', { options }, locale));
  return lines.join('\n');
}
