const GLOBAL_VALUE_FLAGS = new Set(['--project', '-p', '--locale']);
const GLOBAL_BOOL_FLAGS = new Set(['--json', '--verbose', '--quiet', '--help', '--version']);

export function parseArgv(argv) {
  const global = {};
  const flags = {};
  const tokens = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      tokens.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      tokens.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const rawName = eq >= 0 ? arg.slice(0, eq) : arg;
    const inline = eq >= 0 ? arg.slice(eq + 1) : undefined;
    const isFlag = (set) => set.has(rawName);
    const target = isFlag(GLOBAL_VALUE_FLAGS) || isFlag(GLOBAL_BOOL_FLAGS) ? global : flags;
    const name = rawName.replace(/^--/, '');

    if (isFlag(GLOBAL_BOOL_FLAGS)) {
      target[name] = true;
      continue;
    }
    if (rawName.startsWith('--no-')) {
      target[rawName.slice(5)] = false;
      continue;
    }
    const value = inline !== undefined ? inline : (argv[i + 1] !== undefined && !argv[i + 1].startsWith('-') ? argv[++i] : true);
    if (Object.prototype.hasOwnProperty.call(target, name)) {
      target[name] = Array.isArray(target[name]) ? [...target[name], value] : [target[name], value];
    } else {
      target[name] = value;
    }
  }
  return { global, flags, tokens };
}
