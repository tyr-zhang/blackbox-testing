import path from 'node:path';
import { fail } from '../../lib/cli/errors.js';
import { readJson, writeText } from '../../lib/project/fsutil.js';
import { junitXml } from '../../lib/report/junit.js';
import { markdown } from '../../lib/report/markdown.js';
import { html } from '../../lib/report/html.js';
import { effectiveFlags } from '../../lib/env/config.js';

export const spec = {
  path: ['report', 'show'],
  description: 'Show or export a stored run report as json, junit, md or html.',
  async run(ctx, { tokens, flags: rawFlags }) {
    const flags = effectiveFlags(rawFlags);
    const project = ctx.requireProject();
    const run = flags.run ?? tokens[0];
    if (!run) fail('E_USAGE', 'report show requires --run <id>');
    const dir = path.join(project, 'reports', String(run).replace(/[^A-Za-z0-9_.-]/g, ''));
    const report = readJson(path.join(dir, 'report.json'));
    if (!report) fail('E_NOT_FOUND', `Report not found for run ${run}`);
    const results = readJson(path.join(dir, 'results.json'), []) ?? [];
    const format = String(flags.format ?? 'json').toLowerCase();
    let content;
    switch (format) {
      case 'json': content = JSON.stringify(report, null, 2); break;
      case 'junit': content = junitXml(report, results); break;
      case 'md': case 'markdown': content = markdown(report, results, ctx.locale); break;
      case 'html': content = html(report, results, ctx.locale); break;
      default: fail('E_USAGE', `Unsupported report format: ${format}`);
    }
    if (flags.out) {
      const out = path.resolve(ctx.cwd, String(flags.out));
      writeText(out, content);
      return { written: out, format, bytes: Buffer.byteLength(content) };
    }
    return format === 'json' ? report : content;
  },
};
