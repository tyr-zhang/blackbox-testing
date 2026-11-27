// JUnit XML output for CI systems.
const escapeXml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

export function junitXml(report, results = []) {
  const failed = results.filter(r => ['fail', 'assertion_failed', 'infrastructure_error', 'timeout', 'error', 'incompatible'].includes(r.verdict));
  const skipped = results.filter(r => r.verdict === 'skipped' || r.verdict === 'quarantined');
  const seconds = value => (Number(value ?? 0) / 1000).toFixed(3);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites tests="${results.length}" failures="${failed.length}" errors="0" skipped="${skipped.length}" time="${seconds(report.summary?.duration_ms)}" name="blackbox">`,
    `  <testsuite name="${escapeXml(report.env)}" tests="${results.length}" failures="${failed.length}" errors="0" skipped="${skipped.length}" time="${seconds(report.summary?.duration_ms)}" timestamp="${escapeXml(report.started_at)}">`,
  ];
  for (const result of results) {
    const time = ` time="${seconds(result.duration_ms)}"`;
    if (result.verdict === 'skipped' || result.verdict === 'quarantined') {
      lines.push(`    <testcase name="${escapeXml(result.case_id)}" classname="${escapeXml(result.entry_id ?? '')}"${time}><skipped message="${escapeXml(result.message ?? result.verdict)}"/></testcase>`);
      continue;
    }
    lines.push(`    <testcase name="${escapeXml(result.case_id)}" classname="${escapeXml(result.entry_id ?? '')}"${time}>`);
    if (failed.includes(result)) {
      lines.push(`      <failure type="${escapeXml(result.verdict)}" message="${escapeXml(result.message ?? 'test failed')}">${escapeXml(result.message ?? '')}</failure>`);
    }
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>', '</testsuites>', '');
  return lines.join('\n');
}
