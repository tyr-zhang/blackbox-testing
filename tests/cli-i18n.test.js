import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bb, tempDir, writeJson, ROOT } from './helpers.js';

const GUARD = path.join(ROOT, 'hooks', 'guard.mjs');
const SESSION = path.join(ROOT, 'hooks', 'session.mjs');

function projectFixture(t) {
  const dir = tempDir('bb-i18n-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  bb(['init', '--service', 'orders'], { cwd: dir });
  return { dir, project: path.join(dir, 'blackbox-project') };
}

function runHook(script, event, { cwd, env = {} } = {}) {
  const result = spawnSync(process.execPath, [script], {
    input: JSON.stringify(event), encoding: 'utf8', cwd,
    env: { ...process.env, BB_LOCALE: 'en', ...env },
  });
  assert.equal(result.status, 0, `hook failed: ${result.stderr}`);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

function seedReport(project) {
  const runId = 'run-i18n';
  writeJson(path.join(project, 'reports', runId, 'report.json'), {
    run_id: runId, env: 'local', status: 'fail', commit: 'abc1234',
    summary: { total: 2, passed: 1, failed: 1, skipped: 0, quarantined: 0, duration_ms: 12 },
    entry_coverage: { entries: 2, covered: 1, uncovered: ['entry:api:y'] },
    failures: [{ case_id: 'TC-API-0002', verdict: 'assertion_failed', triage: 'needs-human', message: 'expected 422' }],
  });
  writeJson(path.join(project, 'reports', runId, 'results.json'), [
    { case_id: 'TC-API-0002', entry_id: 'entry:api:x', verdict: 'assertion_failed', duration_ms: 12, message: 'expected 422' },
  ]);
  return runId;
}

test('bb --locale zh-CN helps translate command descriptions while commands stay literal', () => {
  const zh = bb(['--locale', 'zh-CN', '--help']);
  assert.match(zh, /命令：/);
  assert.match(zh, /按 id 显示一个用例文件/);
  assert.match(zh, /从模板创建独立的黑盒测试工程/);
  assert.match(zh, /bb cases gen/);
  assert.match(zh, /--project <dir>/);
  const en = bb(['--locale', 'en', '--help']);
  assert.match(en, /Commands:/);
  assert.match(en, /Show one case asset by id\./);
});

test('bb --locale=zh-CN errors are Chinese with unchanged JSON error keys', t => {
  const { project } = projectFixture(t);
  const usage = bb(['--json', '--locale=zh-CN', '--project', project, 'cases', 'show'], { expectFail: true });
  assert.equal(usage.status, 4);
  const usageJson = JSON.parse(usage.stderr);
  assert.deepEqual(Object.keys(usageJson).sort(), ['command', 'error', 'ok']);
  assert.deepEqual(Object.keys(usageJson.error).sort(), ['code', 'details', 'message']);
  assert.equal(usageJson.error.code, 'E_USAGE');
  assert.match(usageJson.error.message, /必须提供用例 id/);

  const missing = bb(['--json', '--locale=zh-CN', '--project', project, 'cases', 'show', 'TC-API-4242'], { expectFail: true });
  assert.equal(missing.status, 1);
  const missingJson = JSON.parse(missing.stderr);
  assert.equal(missingJson.error.code, 'E_NOT_FOUND');
  assert.match(missingJson.error.message, /未找到用例：TC-API-4242/);
  assert.deepEqual(Object.keys(missingJson.error).sort(), ['code', 'details', 'message']);
});

test('report show renders Chinese markdown/html with the requested locale', t => {
  const { project } = projectFixture(t);
  const runId = seedReport(project);
  const base = ['--json', '--project', project, 'report', 'show', '--run', runId];

  const md = bb([...base, '--locale', 'zh-CN', '--format', 'md']);
  assert.match(md.data, /黑盒测试报告：run-i18n/);
  assert.match(md.data, /失败详情/);
  assert.match(md.data, /\| 总数 \| 通过 \| 失败 \| 跳过 \| 隔离 \|/);
  assert.match(md.data, /入口覆盖：/);
  assert.match(md.data, /expected 422/);

  const page = bb([...base, '--locale', 'zh-CN', '--format', 'html']);
  assert.match(page.data, /<html lang="zh-CN">/);
  assert.match(page.data, /黑盒测试报告/);
  assert.match(page.data, /<style>/);
  assert.match(page.data, /失败详情/);
  assert.match(page.data, /expected 422/);

  const enPage = bb([...base, '--locale', 'en', '--format', 'html']);
  assert.match(enPage.data, /<html lang="en">/);
  assert.match(enPage.data, /Black-box test report/);
});

test('guard.mjs emits Chinese deny reasons and keeps literal bb commands', t => {
  const { project } = projectFixture(t);
  const deny = runHook(GUARD, {
    hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: project,
    tool_input: { command: 'bb run --env production' },
  }, { cwd: project, env: { BB_LOCALE: 'zh-CN' } });
  assert.equal(deny.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /生产/);
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /--allow-production/);
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /--confirm/);

  const fromCommand = runHook(GUARD, {
    hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: project,
    tool_input: { command: 'bb --locale zh-CN run --env production' },
  }, { cwd: project });
  assert.match(fromCommand.hookSpecificOutput.permissionDecisionReason, /生产/);

  const post = runHook(GUARD, {
    hook_event_name: 'PostToolUse', tool_name: 'Write', cwd: project,
    tool_input: { file_path: path.join(project, 'cases', 'api', 'TC-API-0001.yaml') },
  }, { cwd: project, env: { BB_LOCALE: 'zh-CN' } });
  const context = post.hookSpecificOutput?.additionalContext ?? '';
  assert.match(context, /已写入测试工程文件/);
  assert.match(context, /bb cases validate/);
  assert.match(context, /bb cases lint --portable/);
});

test('session.mjs localizes the summary and suggestion prefix', t => {
  const { project } = projectFixture(t);
  fs.writeFileSync(path.join(project, 'cases', 'TC-API-0001.yaml'), 'status: active\n');
  const summary = runHook(SESSION, { hook_event_name: 'SessionStart', cwd: project }, { cwd: project, env: { BB_LOCALE: 'zh-CN' } });
  assert.match(summary.hookSpecificOutput.additionalContext, /黑盒工程/);
  assert.match(summary.hookSpecificOutput.additionalContext, /active 用例/);

  const suggestion = runHook(SESSION, {
    hook_event_name: 'UserPromptSubmit', cwd: project, prompt: 'run the test cases',
  }, { cwd: project, env: { BB_LOCALE: 'zh-CN' } });
  assert.match(suggestion.hookSpecificOutput.additionalContext, /相关技能（仅建议，不会执行）/);
  assert.match(suggestion.hookSpecificOutput.additionalContext, /\/blackbox-test:run/);
});

test('LANG fallback selects Chinese without --locale; --locale en stays English', () => {
  const fromLang = bb(['--help'], { env: { BB_LOCALE: '', LC_ALL: '', LANG: 'zh_CN.UTF-8' } });
  assert.match(fromLang, /命令：/);
  assert.match(fromLang, /按 id 显示一个用例文件/);
  const explicitEn = bb(['--locale', 'en', '--help'], { env: { BB_LOCALE: 'zh-CN', LANG: 'zh_CN.UTF-8' } });
  assert.match(explicitEn, /Commands:/);
  assert.doesNotMatch(explicitEn, /命令：/);
});
