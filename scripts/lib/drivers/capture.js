// Failure-only evidence capture. All headers and known secret values are
// redacted before anything is written to disk.
import path from 'node:path';
import { ensureDir, writeJson } from '../project/fsutil.js';
import { redact, redactHeaders, scrub } from '../redact.js';

function safeName(value) {
  return String(value ?? 'unknown').replace(/[^A-Za-z0-9_.-]/g, '_');
}

export function evidenceObject({ testCase = {}, prepared = {}, response = {}, snapshot = {}, error, logs = [] } = {}) {
  const evidence = {
    correlation_id: snapshot.correlation_id,
    request: redact({
      protocol: prepared.protocol ?? testCase.request?.protocol,
      url: prepared.url,
      method: prepared.method,
      headers: redactHeaders(prepared.headers ?? {}),
      body: prepared.body,
      topic: prepared.topic,
      key: prepared.key,
      rpc: prepared.rpc,
      command: prepared.command,
      args: prepared.args,
    }),
    response: redact({
      status: response.status,
      headers: redactHeaders(response.headers ?? {}),
      body: response.text ?? response.body,
      json: response.json,
      frames: response.frames,
      exit_code: response.exit_code ?? response.code,
      stdout: response.stdout,
      stderr: response.stderr,
      code_name: response.code_name,
      error_message: response.error_message,
    }),
    observed: redact(snapshot.observed ?? null),
    messages: redact(snapshot.messages?.messages ?? snapshot.messages ?? null),
    dlq: redact(snapshot.dlq?.messages ?? snapshot.dlq ?? null),
    log_excerpt: logs.slice(-20).join('\n'),
    trace_id: snapshot.correlation_id,
  };
  if (error) {
    evidence.error = { name: error.name, message: error.message, retryable: Boolean(error.retryable) };
    if (error.details?.failures) evidence.assertions = redact(error.details.failures);
  }
  return evidence;
}

export function captureFailure({ project, runId, testCase = {}, prepared = {}, response = {}, snapshot = {}, error, logs = [], secrets = [] }) {
  const rel = path.join('reports', safeName(runId), 'artifacts', safeName(testCase.id));
  const abs = path.join(project, rel);
  ensureDir(abs);
  const evidence = evidenceObject({ testCase, prepared, response, snapshot, error, logs });
  const serialized = scrub(JSON.stringify(evidence, null, 2), secrets);
  writeJson(path.join(abs, 'evidence.json'), JSON.parse(serialized));
  writeJson(path.join(abs, 'request.json'), JSON.parse(scrub(JSON.stringify(evidence.request, null, 2), secrets)));
  writeJson(path.join(abs, 'response.json'), JSON.parse(scrub(JSON.stringify(evidence.response, null, 2), secrets)));
  return { dir: rel, evidence };
}

export function writeArtifacts(project, runId, caseId, files = {}) {
  const rel = path.join('reports', safeName(runId), 'artifacts', safeName(caseId));
  const abs = path.join(project, rel);
  ensureDir(abs);
  for (const [name, value] of Object.entries(files)) {
    if (typeof value === 'string') writeJson(path.join(abs, name), value);
    else writeJson(path.join(abs, name), redact(value));
  }
  return rel;
}
