import path from 'node:path';
import fs from 'node:fs';
import { PLUGIN_ROOT } from '../lib/deps.js';
import { fail } from '../lib/cli/errors.js';
import { copyDir, exists, writeYaml, readYaml } from '../lib/project/fsutil.js';

const TEMPLATE = path.join(PLUGIN_ROOT, 'templates', 'blackbox-project');

export const spec = {
  path: ['init'],
  description: 'Create an independent black-box test project from the template.',
  async run(ctx, { tokens, flags }) {
    const target = path.resolve(ctx.cwd, ctx.global.project ?? flags.project ?? tokens[0] ?? 'blackbox-project');
    if (exists(target) && !flags.force) {
      const isEmpty = fs.readdirSync(target).length === 0;
      if (!isEmpty) fail('E_CONFLICT', `Target already exists and is not empty: ${target}`);
    }
    copyDir(TEMPLATE, target);
    const configFile = path.join(target, 'config.yaml');
    const config = readYaml(configFile, {}) ?? {};
    config.service = flags.service ?? config.service;
    config.contract_version = flags['contract-version'] ?? config.contract_version;
    if (flags.repo) config.scan = { ...(config.scan ?? {}), repo: path.resolve(ctx.cwd, flags.repo) };
    if (flags['base-url']) {
      for (const env of ['local', 'ci']) {
        const file = path.join(target, 'envs', `${env}.yaml`);
        const data = readYaml(file, {});
        data.target = { ...(data.target ?? {}), base_url: flags['base-url'] };
        if (data.target?.brokers?.['http-bridge']) data.target.brokers['http-bridge'].base_url = flags['base-url'];
        writeYaml(file, data);
      }
    }
    writeYaml(configFile, config);
    ctx.project = target;
    return { project: target, service: config.service, contract_version: config.contract_version, next: ['bb scan --repo <path>', 'bb cases gen --scenarios <handoff.json>'] };
  },
};
