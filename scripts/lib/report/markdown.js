// Markdown summary suitable for PR comments.
import { t, getLocale } from '../i18n/index.js';

const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function markdown(report, results = [], locale = getLocale()) {
  const s = report.summary ?? {};
  const lines = [
    `# ${t('report.title', { run_id: report.run_id }, locale)}`,
    '',
    `- ${t('report.environment', {}, locale)}: ${cell(report.env)}`,
    `- ${t('report.status', {}, locale)}: **${cell(report.status)}**`,
    `- ${t('report.commit', {}, locale)}: ${cell(report.commit ?? t('report.n/a', {}, locale))}`,
    `- ${t('report.duration', {}, locale)}: ${s.duration_ms ?? 0} ms`,
    '',
    `| ${t('report.total', {}, locale)} | ${t('report.passed', {}, locale)} | ${t('report.failed', {}, locale)} | ${t('report.skipped', {}, locale)} | ${t('report.quarantined', {}, locale)} |`,
    '| ---: | ---: | ---: | ---: | ---: |',
    `| ${s.total ?? 0} | ${s.passed ?? 0} | ${s.failed ?? 0} | ${s.skipped ?? 0} | ${s.quarantined ?? 0} |`,
    '',
  ];
  if (report.entry_coverage) {
    lines.push(t('report.entryCoverage', { covered: report.entry_coverage.covered, entries: report.entry_coverage.entries }, locale), '');
  }
  const failed = (report.failures ?? []).length ? report.failures : results.filter(r => r.verdict === 'fail' || r.verdict === 'assertion_failed' || r.verdict === 'infrastructure_error').map(r => ({ case_id: r.case_id, verdict: r.verdict, message: r.message }));
  if (failed.length) {
    lines.push(`## ${t('report.failures', {}, locale)}`, '', `| ${t('report.case', {}, locale)} | ${t('report.verdict', {}, locale)} | ${t('report.triage', {}, locale)} | ${t('report.message', {}, locale)} |`, '| --- | --- | --- | --- |');
    for (const failure of failed) lines.push(`| ${cell(failure.case_id)} | ${cell(failure.verdict)} | ${cell(failure.triage ?? 'needs-human')} | ${cell(failure.message)} |`);
    lines.push('');
  } else {
    lines.push(t('report.noFailures', {}, locale), '');
  }
  return lines.join('\n');
}
