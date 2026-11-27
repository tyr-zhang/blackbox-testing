// Oracle evaluation: closed ORACLE_TYPES enum, clear expected/actual messages,
// within_ms polling and full-window absence assertions.
import fs from 'node:fs';
import path from 'node:path';
import { ORACLE_TYPES } from '../constants.js';
import { AssertionFailure } from './sdk.js';
import { simpleGet } from '../env/provision.js';
import { Ajv2020 } from '../deps.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
const show = value => { try { return JSON.stringify(value); } catch { return String(value); } };

function compare(actual, oracle, { exists = true } = {}) {
  let expected = oracle.equals;
  if (oracle.not_equals !== undefined) expected = `not ${show(oracle.not_equals)}`;
  else if (oracle.contains !== undefined) expected = `contains ${show(oracle.contains)}`;
  else if (oracle.pattern) expected = `matches /${oracle.pattern}/`;
  else if (oracle.absent) expected = 'absent';
  else if (oracle.equals !== undefined) expected = show(oracle.equals);
  else expected = exists ? 'exists' : expected;

  let ok;
  if (oracle.absent) ok = actual === undefined || actual === null || actual === '' || actual === 0 || (Array.isArray(actual) && actual.length === 0);
  else if (oracle.not_equals !== undefined) ok = show(actual) !== show(oracle.not_equals);
  else if (oracle.equals !== undefined) ok = show(actual) === show(oracle.equals);
  else if (oracle.contains !== undefined) {
    ok = typeof actual === 'string' ? actual.includes(String(oracle.contains))
      : Array.isArray(actual) ? actual.some(item => show(item).includes(String(oracle.contains)))
        : show(actual).includes(String(oracle.contains));
  } else if (oracle.pattern) {
    try { ok = new RegExp(oracle.pattern).test(String(actual)); } catch { ok = false; }
  } else ok = exists && actual !== undefined && actual !== null;
  return { ok, expected, actual };
}

function sourceJson(oracle, ctx) {
  if (oracle.ref === 'state' || oracle.target && ctx.snapshot?.observed) return ctx.snapshot?.observed?.json ?? ctx.snapshot?.observed;
  if (oracle.ref === 'baseline') return ctx.snapshot?.baseline?.json ?? ctx.snapshot?.baseline;
  return ctx.response?.json;
}

function structuralSchema(json, expected) {
  if (!expected || typeof expected !== 'object') return { ok: json !== null && json !== undefined };
  if (Array.isArray(expected)) return { ok: Array.isArray(json) && json.length === expected.length };
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false };
  return { ok: Object.entries(expected).every(([key, type]) => {
    if (type === 'array') return Array.isArray(json[key]);
    if (type === 'object') return json[key] !== null && typeof json[key] === 'object' && !Array.isArray(json[key]);
    return typeof json[key] === type;
  }) };
}

async function evaluateOne(oracle, ctx) {
  const response = ctx.response ?? {};
  const snapshot = ctx.snapshot ?? {};
  const observed = snapshot.observed ?? {};
  switch (oracle.type) {
    case 'status':
      return compare(response.status, oracle);
    case 'header': {
      const name = String(oracle.path ?? '');
      const headers = response.headers ?? {};
      const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase());
      return compare(key ? headers[key] : undefined, oracle);
    }
    case 'jsonpath':
      return compare(simpleGet(sourceJson(oracle, ctx), oracle.path ?? '$'), oracle);
    case 'schema': {
      let check;
      if (oracle.ref) {
        const file = path.resolve(ctx.dc?.project ?? process.cwd(), oracle.ref);
        if (!fs.existsSync(file)) return { ok: false, expected: `schema ${oracle.ref}`, actual: 'missing' };
        const schema = JSON.parse(fs.readFileSync(file, 'utf8'));
        const ajv = new (Ajv2020())({ strict: false, allErrors: true });
        const validate = ajv.compile(schema);
        const value = sourceJson(oracle, ctx);
        check = { ok: Boolean(validate(value)), expected: `schema ${oracle.ref}`, actual: validate.errors?.map(e => `${e.instancePath} ${e.message}`).join('; ') ?? show(value) };
      } else {
        const structural = structuralSchema(sourceJson(oracle, ctx), oracle.expect);
        check = { ok: structural.ok, expected: show(oracle.expect ?? 'object'), actual: show(sourceJson(oracle, ctx)) };
      }
      return check;
    }
    case 'body-contains':
      return compare(String(response.text ?? response.body ?? ''), oracle);
    case 'state': {
      const value = oracle.path && oracle.path.startsWith('$')
        ? simpleGet(observed.json, oracle.path)
        : (oracle.query ? simpleGet(observed.json, oracle.query) : (observed.json ?? observed.text));
      return compare(value, oracle);
    }
    case 'no-effect': {
      const pathSpec = oracle.path;
      const before = pathSpec ? simpleGet(snapshot.baseline?.json, pathSpec) : snapshot.baseline?.json;
      const after = pathSpec ? simpleGet(observed.json, pathSpec) : observed.json;
      return { ok: show(before) === show(after), expected: `unchanged (${show(before)})`, actual: show(after) };
    }
    case 'no-publish': {
      const count = Number(snapshot.messages?.count ?? 0);
      return compare(count, { ...oracle, absent: oracle.absent ?? (oracle.equals === undefined && oracle.not_equals === undefined) });
    }
    case 'dlq': {
      const count = Number(snapshot.dlq?.count ?? 0);
      return compare(count, { ...oracle, absent: oracle.absent ?? (oracle.equals === undefined && oracle.not_equals === undefined) });
    }
    case 'exit-code':
      return compare(response.exit_code ?? response.code, { ...oracle, equals: oracle.equals ?? 0 });
    case 'stdout':
      return compare(String(response.stdout ?? response.text ?? ''), oracle);
    case 'stderr':
      return compare(String(response.stderr ?? ''), oracle);
    case 'frames': {
      const frames = response.frames ?? [];
      const wanted = oracle.expect ?? oracle.equals;
      const check = oracle.pattern
        ? frames.some(frame => new RegExp(oracle.pattern).test(String(frame)))
        : oracle.contains !== undefined
          ? frames.some(frame => show(frame).includes(String(oracle.contains)))
          : show(frames) === show(wanted);
      return { ok: oracle.absent ? !check : check, expected: oracle.absent ? `no frame matching ${show(wanted)}` : show(wanted), actual: show(frames) };
    }
    case 'grpc-code': {
      const actual = response.code_name ?? response.code;
      const wanted = oracle.equals ?? 'OK';
      const expected = typeof wanted === 'number' ? wanted : String(wanted);
      const ok = oracle.equals === undefined ? response.code === 0 : response.code === expected || actual === expected;
      return { ok, expected: show(expected), actual: show(actual) };
    }
    case 'graphql-errors': {
      const errors = response.errors ?? [];
      const check = { ...oracle, absent: oracle.absent ?? (oracle.equals === undefined && oracle.contains === undefined && oracle.pattern === undefined) };
      return compare(oracle.contains ? errors.map(e => e.message).join('\n') : errors.length, check);
    }
    default:
      throw new Error(`Unsupported oracle type: ${oracle.type}`);
  }
}

function isNegative(oracle) {
  return Boolean(oracle.absent) || oracle.not_equals !== undefined
    || oracle.type === 'no-publish' || oracle.type === 'dlq' || oracle.type === 'no-effect';
}

export async function evaluateOracles(oracles = [], ctx = {}) {
  const checks = [];
  const failures = [];
  for (const oracle of oracles) {
    if (!ORACLE_TYPES.includes(oracle.type)) throw new Error(`Unsupported oracle type: ${oracle.type}`);
    const timeout = Number(oracle.within_ms ?? 0);
    const interval = Math.max(1, Number(oracle.interval_ms ?? 100));
    const deadline = Date.now() + timeout;
    let last = null;
    for (;;) {
      if (ctx.refresh) await ctx.refresh(oracle);
      last = await evaluateOne(oracle, ctx);
      if (last.ok && !isNegative(oracle)) break;
      if (Date.now() >= deadline) break;
      await sleep(Math.min(interval, Math.max(1, deadline - Date.now())));
    }
    const check = { type: oracle.type, ok: last.ok, expected: last.expected, actual: last.actual };
    checks.push(check);
    if (!check.ok) {
      const prefix = oracle.message ? `${oracle.message}: ` : '';
      failures.push({ type: oracle.type, message: `${prefix}${oracle.type} expected ${check.expected}, got ${check.actual}`, expected: check.expected, actual: check.actual });
    }
  }
  if (failures.length) {
    throw new AssertionFailure(failures.map(f => f.message).join('; '), { checks, failures });
  }
  return { checks };
}

export { compare as compareOracle };
