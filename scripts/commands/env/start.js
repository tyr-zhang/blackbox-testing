import { loadEnv, enforceProductionPolicy, effectiveFlags } from '../../lib/env/config.js';
import { startEnv } from '../../lib/env/provision.js';
import { issueRunToken } from '../../lib/env/credential.js';

export const spec = {
  path: ['env', 'start'],
  description: 'Start an environment using its configured startup command (remote = no-op).',
  async run(ctx, { tokens, flags: rawFlags }) {
    const flags = effectiveFlags(rawFlags);
    const project = ctx.requireProject();
    const name = flags.env ?? tokens[0] ?? ctx.config?.default_env ?? 'local';
    const env = loadEnv(project, name);
    enforceProductionPolicy(env, flags, { command: 'env start', config: ctx.config ?? {} });
    const result = await startEnv(project, env, { explicit: true });
    const token = issueRunToken(project, `env-${name}-${Date.now()}`);
    return { name, ...result, token };
  },
};
