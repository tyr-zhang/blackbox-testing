import { caseFiles, readCase } from '../../lib/cases/store.js';
import { transitionCase } from '../../lib/cases/state.js';
import { validate } from '../../lib/schema/registry.js';
import { flagsOf, targetId } from './flags.js';

const APPROVABLE = new Set(['draft', 'review-needed', 'stale', 'quarantined']);

export const spec = {
  path: ['cases', 'approve'],
  description: 'Approve drafted or stale cases into active status.',
  async run(ctx, { tokens = [], flags } = {}) {
    const f = flagsOf(ctx, flags);
    const project = ctx.requireProject();
    const targets = f.all
      ? caseFiles(project).filter(item => APPROVABLE.has(item.data.status))
      : [readCase(project, targetId(ctx, tokens, f))];
    const approved = [];
    const skipped = [];
    for (const item of targets) {
      if (!APPROVABLE.has(item.data.status)) {
        skipped.push({ id: item.id, reason: `status ${item.data.status} is not approvable` });
        continue;
      }
      const schema = validate('case', item.data);
      if (!schema.ok) {
        skipped.push({ id: item.id, reason: `schema violation: ${schema.errors.map(e => e.message).join('; ')}` });
        continue;
      }
      const result = transitionCase(project, item.id, 'active', 'approved');
      approved.push({ id: item.id, from: result.before, to: result.after });
    }
    return { approved, skipped, count: approved.length };
  },
};
