import { loadEnv, enforceProductionPolicy, effectiveFlags } from '../../lib/env/config.js';
import { doctorEnv } from '../../lib/env/doctor.js';

export const spec = {
  path: ['env', 'doctor'],
  description: 'Validate an environment and check class rules, variables and health (no secrets printed).',
  async run(ctx, { tokens, flags: rawFlags }) {
    const flags = effectiveFlags(rawFlags);
    const project = ctx.requireProject();
    const name = flags.env ?? tokens[0] ?? ctx.config?.default_env ?? 'local';
    const env = loadEnv(project, name);
    return doctorEnv(ctx, env, { config: ctx.config ?? {} });
  },
};
