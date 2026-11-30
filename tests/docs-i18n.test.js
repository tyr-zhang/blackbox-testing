import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_DOCS = ['README', 'CONTRIBUTING', 'SECURITY', 'CODE_OF_CONDUCT', 'CHANGELOG', 'SUPPORT'];
const GUIDE_DOCS = ['architecture', 'ci', 'security'];

function exists(relativePath) {
  return fs.existsSync(path.join(ROOT, relativePath));
}

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('each English root document has a Chinese counterpart and vice versa', () => {
  for (const name of ROOT_DOCS) {
    assert.ok(exists(`${name}.md`), `missing English document: ${name}.md`);
    assert.ok(exists(`${name}.zh-CN.md`), `missing Chinese document: ${name}.zh-CN.md`);
  }
  const chineseFiles = fs.readdirSync(ROOT).filter(name => name.endsWith('.zh-CN.md'));
  for (const chinese of chineseFiles) {
    const english = chinese.replace(/\.zh-CN\.md$/, '.md');
    assert.ok(exists(english), `no English counterpart for ${chinese}`);
  }
});

test('root document pairs contain reciprocal language links', () => {
  for (const name of ROOT_DOCS) {
    const english = read(`${name}.md`);
    const chinese = read(`${name}.zh-CN.md`);
    assert.match(english, /\[简体中文\]\([^)]*\.zh-CN\.md\)/, `${name}.md has no Chinese link`);
    assert.match(chinese, /\[English\]\([^)]*\.md\)/, `${name}.zh-CN.md has no English link`);
    assert.match(english, /\[[^\]]+\]\(README\.zh-CN\.md\)/, `${name}.md has no README.zh-CN.md link`);
    assert.match(chinese, /\[[^\]]+\]\(README\.md\)/, `${name}.zh-CN.md has no README.md link`);
  }
});

test('English root documents advertise the language links', () => {
  for (const name of ROOT_DOCS) {
    const english = read(`${name}.md`);
    assert.match(english, /^(?:Language:|English \|)/m, `${name}.md has no language line`);
    assert.match(english, /简体中文/, `${name}.md does not mention 简体中文`);
  }
});

test('docs have Chinese counterparts with reciprocal links', () => {
  for (const name of GUIDE_DOCS) {
    const englishPath = `docs/${name}.md`;
    const chinesePath = `docs/zh-CN/${name}.md`;
    assert.ok(exists(englishPath), `missing ${englishPath}`);
    assert.ok(exists(chinesePath), `missing ${chinesePath}`);

    const english = read(englishPath);
    const chinese = read(chinesePath);
    assert.match(english, /^Language:/m, `${englishPath} has no language line`);
    assert.match(english, new RegExp(`\\[简体中文\\]\\((?:\\.\\./)?README\\.zh-CN\\.md\\)`));
    assert.ok(english.includes(`](zh-CN/${name}.md)`), `${englishPath} has no link to its Chinese page`);
    assert.ok(chinese.includes(`](../${name}.md)`), `${chinesePath} has no link to its English page`);
    assert.ok(chinese.includes('../README.md'), `${chinesePath} has no link to the English README`);
    assert.match(chinese, /^语言:/m, `${chinesePath} has no language line`);
  }
});

test('both READMEs document locale selection, badges and project links', () => {
  const english = read('README.md');
  const chinese = read('README.zh-CN.md');
  for (const text of [english, chinese]) {
    for (const value of ['--locale zh-CN', 'BB_LOCALE=zh-CN', 'LANG=zh_CN.UTF-8']) {
      assert.ok(text.includes(value), `missing locale example: ${value}`);
    }
    assert.ok(text.includes('blackbox-testing/actions/workflows/ci.yml/badge.svg'));
    assert.ok(text.includes('license-MIT-blue.svg'));
    assert.ok(text.includes('Node-%3E%3D20'));
    for (const link of ['CONTRIBUTING.md', 'SECURITY.md', 'SUPPORT.md', 'CHANGELOG.md']) {
      assert.ok(text.includes(`](${link})`), `missing project link: ${link}`);
    }
  }
  assert.match(english, /machine-facing[\s\S]*stays English/);
  assert.match(chinese, /面向机器[\s\S]*英文/);
});

test('governance documents cover the required contributor and security guidance', () => {
  const contributing = [read('CONTRIBUTING.md'), read('CONTRIBUTING.zh-CN.md')];
  for (const text of contributing) {
    for (const command of ['npm ci', 'npm test', 'npm run test:e2e', 'npm run validate:plugin', 'claude plugin validate --strict']) {
      assert.ok(text.includes(command), `missing contributor command: ${command}`);
    }
    assert.ok(text.includes('scripts/lib/i18n/locales/en.json'));
    assert.ok(text.includes('scripts/lib/i18n/locales/zh-CN.json'));
    assert.match(text, /Pull request checklist|PR 检查清单/);
  }

  for (const name of ['SECURITY.md', 'SECURITY.zh-CN.md']) {
    const text = read(name);
    assert.ok(text.includes('github.com/tyr-zhang/blackbox-testing/security/advisories/new'));
    assert.match(text, /Supported versions|支持版本/);
    assert.match(text, /Response expectations|响应预期/);
    assert.match(text, /PreToolUse/);
    assert.match(text, /redact|脱敏/);
  }
});
