// Self-contained static HTML report: no external CSS, JS or fonts.
import { t, getLocale, normalizeLocale } from '../i18n/index.js';

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function html(report, results = [], locale = getLocale()) {
  const lang = normalizeLocale(locale) ?? 'en';
  const label = key => escapeHtml(t(key, {}, locale));
  const s = report.summary ?? {};
  const failures = report.failures ?? [];
  const rows = results.map(r => `
        <tr>
          <td>${escapeHtml(r.case_id)}</td>
          <td>${escapeHtml(r.entry_id ?? '')}</td>
          <td><span class="pill ${escapeHtml(r.verdict)}">${escapeHtml(r.verdict)}</span></td>
          <td>${Number(r.duration_ms ?? 0)} ms</td>
          <td>${escapeHtml(r.message ?? '')}</td>
        </tr>`).join('');
  const failureRows = failures.map(f => `
        <tr><td>${escapeHtml(f.case_id)}</td><td>${escapeHtml(f.verdict)}</td><td>${escapeHtml(f.triage ?? 'needs-human')}</td><td>${escapeHtml(f.message ?? '')}</td></tr>`).join('');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(t('report.pageTitle', { run_id: report.run_id }, locale))}</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 2rem auto; max-width: 68rem; padding: 0 1rem; line-height: 1.5; }
  h1 { font-size: 1.6rem; } h2 { font-size: 1.2rem; margin-top: 2rem; }
  .meta { color: #6b7280; } .stats { display: flex; flex-wrap: wrap; gap: .75rem; list-style: none; padding: 0; }
  .stats li { border: 1px solid #8886; border-radius: .5rem; padding: .5rem .9rem; }
  table { border-collapse: collapse; width: 100%; font-size: .9rem; }
  th, td { border-bottom: 1px solid #8884; padding: .45rem .6rem; text-align: left; vertical-align: top; }
  .pill { border-radius: .4rem; padding: .1rem .35rem; background: #8883; }
  .pill.pass { background: #2e7d3233; } .pill.infrastructure_error, .pill.assertion_failed, .pill.fail { background: #b3261e33; }
  code { overflow-wrap: anywhere; }
</style>
</head>
<body>
  <h1>${label('report.htmlTitle')}</h1>
  <p class="meta">${label('report.run')} <code>${escapeHtml(report.run_id)}</code> · ${label('report.environment')} <strong>${escapeHtml(report.env)}</strong> · ${label('report.status')} <strong>${escapeHtml(report.status)}</strong> · ${label('report.commit')} ${escapeHtml(report.commit ?? t('report.n/a', {}, locale))}</p>
  <ul class="stats">
    <li>${label('report.total')}: ${s.total ?? 0}</li><li>${label('report.passed')}: ${s.passed ?? 0}</li><li>${label('report.failed')}: ${s.failed ?? 0}</li>
    <li>${label('report.skipped')}: ${s.skipped ?? 0}</li><li>${label('report.duration')}: ${s.duration_ms ?? 0} ms</li>
  </ul>
  <h2>${label('report.cases')}</h2>
  <table><thead><tr><th>${label('report.case')}</th><th>${label('report.entry')}</th><th>${label('report.verdict')}</th><th>${label('report.duration')}</th><th>${label('report.message')}</th></tr></thead><tbody>${rows}
  </tbody></table>
  <h2>${label('report.failures')}</h2>
  <table><thead><tr><th>${label('report.case')}</th><th>${label('report.verdict')}</th><th>${label('report.triage')}</th><th>${label('report.message')}</th></tr></thead><tbody>${failureRows}
  </tbody></table>
</body>
</html>
`;
}
