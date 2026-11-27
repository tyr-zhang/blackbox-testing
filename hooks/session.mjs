#!/usr/bin/env node
// SessionStart / UserPromptSubmit hook. Read-only, fails open, never starts services.
import fs from 'node:fs';
import path from 'node:path';

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function findProject(cwd) {
  let dir = path.resolve(String(cwd || process.cwd()));
  for (;;) {
    if (fs.existsSync(path.join(dir, 'config.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function countEntries(project) {
  const file = path.join(project, 'catalog', 'entries.yaml');
  if (!fs.existsSync(file)) return 0;
  const text = fs.readFileSync(file, 'utf8');
  return (text.match(/^\s*-\s+id:/gm) ?? []).length;
}

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, files);
    else if (entry.name.endsWith('.yaml') || entry.name.endsWith('.yml')) files.push(abs);
  }
  return files;
}

function activeCases(project) {
  return walk(path.join(project, 'cases'))
    .filter(file => path.basename(file) !== 'meta.yaml')
    .filter(file => /^status:\s*active\s*$/m.test(fs.readFileSync(file, 'utf8')))
    .length;
}

function lastVerdict(project) {
  const reports = path.join(project, 'reports');
  if (!fs.existsSync(reports)) return 'none';
  const runs = fs.readdirSync(reports, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
    .reverse();
  for (const run of runs) {
    const file = path.join(reports, run, 'report.json');
    if (!fs.existsSync(file)) continue;
    const match = fs.readFileSync(file, 'utf8').match(/"status"\s*:\s*"([^"]+)"/);
    if (match) return match[1];
  }
  return 'none';
}

function sessionStart(event) {
  const project = findProject(event.cwd ?? process.cwd());
  if (!project) return emit({});
  const summary = `Blackbox project ${path.basename(project)}: ${countEntries(project)} entries, `
    + `${activeCases(project)} active cases, last run: ${lastVerdict(project)}.`;
  emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: summary } });
}

const SUGGESTIONS = [
  [['init', '初始化', '新建测试工程'], '/blackbox-test:init'],
  [['scan', '入口', '扫描', 'discover'], '/blackbox-test:scan'],
  [['设计场景', '场景设计', 'design', 'scenario'], '/blackbox-test:design'],
  [['生成用例', 'gen', 'generate'], '/blackbox-test:gen'],
  [['用例', 'approve', 'lint', 'cases'], '/blackbox-test:cases'],
  [['环境', 'env', 'doctor'], '/blackbox-test:env'],
  [['跑测试', '运行用例', 'run'], '/blackbox-test:run'],
  [['验证', '重写', 'verify'], '/blackbox-test:verify'],
  [['报告', '失败', '分诊', 'report', 'triage'], '/blackbox-test:report'],
];

function userPromptSubmit(event) {
  const prompt = String(event.prompt ?? '').toLowerCase();
  if (!prompt) return emit({});
  const skills = SUGGESTIONS
    .filter(([terms]) => terms.some(term => prompt.includes(term)))
    .map(([, skill]) => skill)
    .slice(0, 3);
  if (!skills.length) return emit({});
  emit({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `Relevant skills (suggestion only, not executed): ${skills.join(', ')}.`,
    },
  });
}

try {
  const event = JSON.parse((await readStdin()) || '{}');
  if (event.hook_event_name === 'SessionStart') sessionStart(event);
  else if (event.hook_event_name === 'UserPromptSubmit') userPromptSubmit(event);
  else emit({});
} catch {
  emit({});
}
