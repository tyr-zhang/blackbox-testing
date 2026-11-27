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

export async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgv(argv);
  const specs = await loadCommands(PLUGIN_ROOT);

  if (parsed.global.version && !parsed.tokens.length) {
    process.stdout.write('bb 0.1.0\n');
    return 0;
  }
  if (parsed.global.help && !parsed.tokens.length) {
    process.stdout.write(`${helpText(specs)}\n`);
    return 0;
  }

  const found = resolveCommand(specs, parsed.tokens);
  if (!found) {
    const err = new CliError('E_USAGE', `Unknown command: ${parsed.tokens.join(' ') || '(none)'}`);
    return outputError('bb', err, Boolean(parsed.global.json));
  }

  const ctx = makeContext({
    global: parsed.global,
    flags: { ...parsed.flags, ...(found.args.flags ?? {}) },
    tokens: found.args.tokens,
    cwd: process.cwd(),
    command: found.spec.path.join(' '),
  });

  try {
    // init creates the project; all other commands need an existing one.
    if (found.spec.path[0] !== 'init') ctx.project = resolveProject(parsed.global, ctx.cwd);
    if (ctx.project) ctx.config = loadConfig(ctx.project);
    const data = await found.spec.run(ctx, found.args);
    ctx.out(data);
    return 0;
  } catch (err) {
    return outputError(ctx.command, err, ctx.json);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main();
}
