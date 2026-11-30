import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLocale, resolveLocale, setLocale, getLocale,
  t, translateMessage, catalogKeys, SUPPORTED_LOCALES,
} from '../scripts/lib/i18n/index.js';
import { bb } from './helpers.js';

function deepKeys(object, prefix = '') {
  const out = [];
  for (const [key, value] of Object.entries(object ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) out.push(...deepKeys(value, path));
    else out.push(path);
  }
  return out.sort();
}

test('locale aliases normalize to supported locales', () => {
  assert.equal(normalizeLocale('zh'), 'zh-CN');
  assert.equal(normalizeLocale('zh_CN'), 'zh-CN');
  assert.equal(normalizeLocale('zh-Hans'), 'zh-CN');
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('C'), null);
  assert.deepEqual(SUPPORTED_LOCALES, ['en', 'zh-CN']);
});

test('resolveLocale precedence: flag, env, system, config, default', () => {
  assert.equal(resolveLocale({ flag: 'en', env: { BB_LOCALE: 'zh-CN', LANG: 'zh_CN.UTF-8' }, configLocale: 'zh-CN' }), 'en');
  assert.equal(resolveLocale({ env: { BB_LOCALE: 'zh' }, configLocale: 'en' }), 'zh-CN');
  assert.equal(resolveLocale({ env: { LANG: 'zh_CN.UTF-8' }, configLocale: 'en' }), 'zh-CN');
  assert.equal(resolveLocale({ env: { LC_ALL: 'en_US.UTF-8', LANG: 'zh_CN.UTF-8' } }), 'en');
  assert.equal(resolveLocale({ env: {}, configLocale: 'zh-CN' }), 'zh-CN');
  assert.equal(resolveLocale({ env: {} }), 'en');
  assert.throws(() => resolveLocale({ flag: 'fr', env: {} }), /Unsupported locale/);
});

test('catalogs have the same key set and locale metadata', () => {
  const en = catalogKeys('en');
  const zh = catalogKeys('zh-CN');
  assert.deepEqual(en.keys, zh.keys);
  assert.deepEqual(en.messages, zh.messages);
  assert.deepEqual(en.patterns, zh.patterns);
  assert.ok(en.keys.length > 20, 'catalogs should cover CLI/report/hook strings');
});

test('t interpolates and falls back to English then to the key', () => {
  assert.equal(t('cli.help.commands', {}, 'zh-CN'), '命令：');
  assert.equal(t('cli.unknownCommand', { command: 'foo' }, 'zh-CN'), '未知命令：foo');
  assert.equal(t('cli.help.commands', {}, 'en'), 'Commands:');
  assert.equal(t('no.such.key', {}, 'zh-CN'), 'no.such.key');
});

test('translateMessage returns English unchanged and translates known zh strings', () => {
  assert.equal(translateMessage('Unknown command: foo', 'en'), 'Unknown command: foo');
  assert.equal(translateMessage('Unknown command: foo', 'zh-CN'), '未知命令：foo');
  assert.equal(translateMessage('a message with no translation', 'zh-CN'), 'a message with no translation');
});

test('setLocale/getLocale control the default', () => {
  setLocale('zh-CN');
  assert.equal(getLocale(), 'zh-CN');
  setLocale('en');
  assert.equal(getLocale(), 'en');
});

test('bb --locale zh-CN localizes help and rejects invalid values', () => {
  const help = bb(['--locale', 'zh-CN', '--help']);
  assert.match(help, /命令：/);
  assert.match(help, /全局选项/);
  const enHelp = bb(['--locale', 'en', '--help']);
  assert.match(enHelp, /Commands:/);
  const bad = bb(['--locale', 'fr', '--help'], { expectFail: true });
  assert.equal(bad.status, 4);
  assert.match(bad.stderr, /E_USAGE|Unsupported locale/);
});
