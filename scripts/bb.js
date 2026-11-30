import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgv } from './lib/cli/parse.js';
import { makeContext } from './lib/cli/context.js';
import { loadCommands, resolveCommand, helpText } from './lib/cli/loader.js';
import { resolveProject } from './lib/project/paths.js';
import { loadConfig } from './lib/project/config.js';
import { outputError } from './lib/cli/output.js';
import { CliError } from './lib/cli/errors.js';
import { PLUGIN_ROOT } from './lib/deps.js';
import { resolveLocale, setLocale, t } from './lib/i18n/index.js';

export async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgv(argv);
  const specs = await loadCommands(PLUGIN_ROOT);
  const json = Boolean(parsed.global.json);

  let locale;
  try {
    locale = resolveLocale({ flag: parsed.global.locale, env: process.env });
  } catch (err) {
    return outputError('bb', err, json, 'en');
  }
  setLocale(locale);

  if (parsed.global.version && !parsed.tokens.length) {
    process.stdout.write(`${t('cli.version', {}, locale)}\n`);
    return 0;
  }
  if (parsed.global.help && !parsed.tokens.length) {
    process.stdout.write(`${helpText(specs, locale)}\n`);
    return 0;
  }

  const found = resolveCommand(specs, parsed.tokens);
  if (!found) {
    const command = parsed.tokens.join(' ') || '(none)';
    const err = new CliError('E_USAGE', t('cli.unknownCommand', { command }, locale));
    return outputError('bb', err, json, locale);
  }

  try {
    // init creates the project; all other commands need an existing one.
    const project = found.spec.path[0] === 'init' ? null : resolveProject(parsed.global, process.cwd());
    const config = project ? loadConfig(project) : null;
    locale = resolveLocale({ flag: parsed.global.locale, env: process.env, configLocale: config?.locale });
    setLocale(locale);

    const ctx = makeContext({
      global: parsed.global,
      flags: { ...parsed.flags, ...(found.args.flags ?? {}) },
      tokens: found.args.tokens,
      cwd: process.cwd(),
      command: found.spec.path.join(' '),
      locale,
    });
    ctx.project = project;
    ctx.config = config;
    const data = await found.spec.run(ctx, found.args);
    ctx.out(data);
    return 0;
  } catch (err) {
    return outputError(found.spec.path.join(' '), err, json, locale);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main();
}
