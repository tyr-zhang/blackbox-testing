// bb env doctor: schema-aware environment diagnostics with no secret leakage.
import { collectEnvVars, collectTemplates, effectiveConcurrency, resolveEnv } from './config.js';
import { resolveCredential } from './credential.js';
import { healthcheck } from './provision.js';

const check = (name, status, detail) => ({ name, status, detail });

export async function doctorEnv(ctx, env, { config = {}, probe = true } = {}) {
  const checks = [];
  checks.push(check('schema', 'pass', 'env schema valid'));

  const classes = ['local', 'shared-test', 'staging', 'production'];
  if (!classes.includes(env.class)) checks.push(check('class', 'fail', `unknown environment class ${env.class}`));
  else checks.push(check('class', 'pass', env.class));

  if (env.class === 'production') {
    checks.push(check('production.mutations', env.mutations === 'forbidden' ? 'pass' : 'fail',
      env.mutations === 'forbidden' ? 'mutations forbidden' : 'production must set mutations: forbidden'));
    checks.push(check('production.auto_start', env.allow_auto_start ? 'fail' : 'pass',
      env.allow_auto_start ? 'automatic startup is forbidden for production' : 'no automatic startup'));
  } else {
    checks.push(check('production.guard', 'pass', 'not a production environment'));
  }

  const startup = env.startup ?? { type: 'remote' };
  checks.push(check('startup.type', 'pass', String(startup.type)));
  if (['local-process', 'docker-compose', 'k8s'].includes(startup.type)) {
    checks.push(startup.command
      ? check('startup.command', 'pass', 'configured')
      : check('startup.command', 'fail', `${startup.type} requires a startup command`));
  }
  if (env.class !== 'local' && startup.type !== 'remote') {
    checks.push(check('startup.reuse', 'warn', 'shared environments should reuse services instead of starting them'));
  }

  const variables = collectEnvVars(env.variables ?? {});
  for (const name of [...variables].sort()) {
    const present = Object.prototype.hasOwnProperty.call(process.env, name) && process.env[name] !== '';
    let resolved = present;
    if (!present && config?.variables?.provider === 'credential-proxy') {
      try { resolved = Boolean(resolveCredential(name, config)); } catch { resolved = false; }
    }
    checks.push(check(`variable.${name}`, resolved ? 'pass' : 'warn',
      resolved ? 'resolved' : 'unset (no value shown)'));
  }
  const placeholders = collectTemplates(env.variables ?? {});
  for (const name of [...placeholders].sort()) {
    checks.push(check(`template.${name}`, 'warn', 'resolved at run time from data/run context'));
  }

  checks.push(check('concurrency', 'pass', `effective ${effectiveConcurrency(env)}`));

  const { env: resolved } = resolveEnv(env, { context: { run: { short_id: 'doctor', correlation_id: 'bb-doctor' } } });
  const base = resolved.target?.base_url;
  if (!base) checks.push(check('target.base_url', 'warn', 'no base_url configured'));
  else {
    let host = '';
    try { host = new URL(base).hostname; } catch { /* handled below */ }
    if (!host) checks.push(check('target.base_url', 'fail', 'invalid base_url'));
    else if ((config.allowed_hosts ?? []).length && !(config.allowed_hosts ?? []).includes(host)) {
      checks.push(check('target.allowed_host', 'warn', `host ${host} is not in config.allowed_hosts`));
    } else checks.push(check('target.base_url', 'pass', 'host allowed'));
  }

  if (probe && startup.healthcheck?.url) {
    const result = await healthcheck(startup.healthcheck, { timeoutMs: 1500 });
    checks.push(check('health', result.ok ? 'pass' : 'warn', result.ok ? 'reachable' : `unreachable: ${result.message}`));
  } else if (probe && base) {
    const result = await healthcheck({ url: `${String(base).replace(/\/$/, '')}/healthz`, expect: { status: 200 } }, { timeoutMs: 1500 });
    checks.push(check('health', result.ok ? 'pass' : 'warn', result.ok ? 'reachable' : `unreachable: ${result.message}`));
  } else {
    checks.push(check('health', 'skip', 'no healthcheck configured'));
  }

  return { name: env.name, class: env.class, ok: !checks.some(c => c.status === 'fail'), checks };
}
