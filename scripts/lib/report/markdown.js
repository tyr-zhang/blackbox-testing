// Markdown summary suitable for PR comments.
const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function markdown(report, results = []) {
  const s = report.summary ?? {};
  const lines = [
    `# Black-box test report: ${cell(report.run_id)}`,
    '',
    `- Environment: ${cell(report.env)}`,
    `- Status: **${cell(report.status)}**`,
    `- Commit: ${cell(report.commit ?? 'n/a')}`,
    `- Duration: ${s.duration_ms ?? 0} ms`,
    '',
    '| Total | Passed | Failed | Skipped | Quarantined |',
    '| ---: | ---: | ---: | ---: | ---: |',
    `| ${s.total ?? 0} | ${s.passed ?? 0} | ${s.failed ?? 0} | ${s.skipped ?? 0} | ${s.quarantined ?? 0} |`,
    '',
  ];
  if (report.entry_coverage) {
    lines.push(`Entry coverage: ${report.entry_coverage.covered}/${report.entry_coverage.entries}`, '');
  }
  const failed = (report.failures ?? []).length ? report.failures : results.filter(r => r.verdict === 'fail' || r.verdict === 'assertion_failed' || r.verdict === 'infrastructure_error').map(r => ({ case_id: r.case_id, verdict: r.verdict, message: r.message }));
  if (failed.length) {
    lines.push('## Failures', '', '| Case | Verdict | Triage | Message |', '| --- | --- | --- | --- |');
    for (const failure of failed) lines.push(`| ${cell(failure.case_id)} | ${cell(failure.verdict)} | ${cell(failure.triage ?? 'needs-human')} | ${cell(failure.message)} |`);
    lines.push('');
  } else {
    lines.push('No failures.', '');
  }
  return lines.join('\n');
}
