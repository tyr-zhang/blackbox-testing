import { loadEnv, enforceProductionPolicy, effectiveFlags } from '../../lib/env/config.js';
import { stopEnv, isDestructive } from '../../lib/env/provision.js';
import { fail } from '../../lib/cli/errors.js';

export const spec = {
  path: ['env', 'stop'],
  description: 'Stop an environment; destructive stop commands require a current run token.',
  async run(ctx, { tokens, flags: rawFlags }) {
    const flags = effectiveFlags(rawFlags);
    const project = ctx.requireProject();
    const name = flags.env ?? tokens[0] ?? ctx.config?.default_env ?? 'local';
    const env = loadEnv(project, name);
    enforceProductionPolicy(env, flags, { command: 'env stop', config: ctx.config ?? {} });
    const startup = env.startup ?? { type: 'remote' };
    const destructive = startup.type !== 'remote' && isDestructive(startup.stop_command ?? env.teardown?.command ?? (startup.type === 'docker-compose' ? 'docker compose down -v' : ''));
    if (destructive && !flags.token) fail('E_UNSAFE', 'Destructive env stop requires --token <run token>');
    const result = await stopEnv(project, env, { token: flags.token });
    return { name, ...result };
  },
};
