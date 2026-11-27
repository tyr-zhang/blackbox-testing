// Regex/convention rules. No third-party parser: every rule is deterministic and
// returns both a protocol identity and the source location that produced it.

const HTTP_METHODS = { get: 'GET', post: 'POST', put: 'PUT', delete: 'DELETE', patch: 'PATCH' };

export function lineOf(text, index = 0) {
  return text.slice(0, Math.max(0, index)).split('\n').length;
}

function quoted(arg = '') {
  const match = String(arg).match(/["'`]([^"'`]+)["'`]/);
  return match ? match[1] : null;
}

function followingSymbol(text, index, limit = 240) {
  const tail = text.slice(index, index + limit);
  const match = tail.match(/\b(?:public|private|protected|async|def|func|fn)?\s*[\w<>[ \]：:?]+\s+(\w+)\s*\(/);
  return match ? match[1] : null;
}

function joinPath(prefix, suffix) {
  const a = String(prefix ?? '').replace(/\/$/, '');
  const b = String(suffix ?? '').replace(/^\//, '');
  if (!a) return `/${b}`;
  if (!b) return a;
  return `${a}/${b}`;
}

function base({ kind, transport, identity, rule, framework, source, symbol, path, method, topic, broker, group, url, service, operation, schedule, command, detail, signals }) {
  const detection = {
    kind, transport, identity, rule, framework,
    source: { file: source.file, line: source.line },
    symbol: symbol ?? null,
    signals: { graph: 1, annotation: 1, contract: 0, runtime: 0, ...(signals ?? {}) },
    rule_evidence: [{ rule, at: `${source.file}:${source.line}`, ...(detail ? { detail } : {}) }],
  };
  if (method) detection.method = method;
  if (path) detection.path = path;
  if (topic) detection.topic = topic;
  if (broker) detection.broker = broker;
  if (group) detection.consumer_group = group;
  if (url) detection.url = url;
  if (service) detection.service = service;
  if (operation) detection.operation = operation;
  if (schedule) detection.schedule = schedule;
  if (command) detection.command = command;
  return detection;
}

function javaRules(text, source, out) {
  const classIndex = text.search(/\b(?:public\s+|abstract\s+)?(?:class|interface)\s+\w+/);
  let prefix = '';
  for (const match of text.matchAll(/@RequestMapping\s*\(([^)]*)\)/g)) {
    if (classIndex >= 0 && match.index > classIndex) continue;
    if (/method\s*=/.test(match[1])) continue;
    const value = quoted(match[1]);
    if (value) prefix = value;
  }

  for (const match of text.matchAll(/@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(([^)]*)\))?/g)) {
    const method = HTTP_METHODS[match[1].toLowerCase()];
    const suffix = quoted(match[2] ?? '') ?? '';
    const path = joinPath(prefix, suffix);
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'api', transport: 'http', identity: `${method} ${path}`, rule: 'spring-requestmapping',
      framework: 'spring', source: { file: source.file, line }, symbol: followingSymbol(text, match.index),
      method, path,
    }));
  }

  for (const match of text.matchAll(/@RequestMapping\s*\(([^)]*)\)/g)) {
    if (classIndex >= 0 && match.index < classIndex) continue;
    const methodMatch = match[1].match(/RequestMethod\.(GET|POST|PUT|DELETE|PATCH)/i);
    if (!methodMatch) continue;
    const method = methodMatch[1].toUpperCase();
    const path = joinPath(prefix, quoted(match[1]) ?? '');
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'api', transport: 'http', identity: `${method} ${path}`, rule: 'spring-requestmapping',
      framework: 'spring', source: { file: source.file, line }, symbol: followingSymbol(text, match.index),
      method, path,
    }));
  }

  for (const match of text.matchAll(/@KafkaListener\s*\(([^)]*)\)/g)) {
    const args = match[1];
    const topicArg = args.match(/topics\s*=\s*(?:"([^"]+)"|\{([^}]*)\})/);
    const topicsRaw = topicArg ? (topicArg[1] ?? topicArg[2] ?? '') : '';
    const group = (args.match(/groupId\s*=\s*["']([^"']+)["']/) ?? [])[1] ?? null;
    const line = lineOf(text, match.index);
    const symbol = followingSymbol(text, match.index);
    for (const topic of topicsRaw.split(',').map(t => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean)) {
      out.push(base({
        kind: 'msg', transport: 'kafka', identity: `kafka:${topic}`, rule: 'spring-kafka-listener',
        framework: 'spring-kafka', source: { file: source.file, line }, symbol,
        topic, broker: 'kafka', group,
      }));
    }
  }

  for (const match of text.matchAll(/@Scheduled\s*(?:\(([^)]*)\))?/g)) {
    const detail = (match[1] ?? '').trim() || null;
    const line = lineOf(text, match.index);
    const symbol = followingSymbol(text, match.index) ?? `scheduled-${line}`;
    out.push(base({
      kind: 'schedule', transport: 'scheduler', identity: `schedule:${symbol}`, rule: 'spring-scheduled',
      framework: 'spring', source: { file: source.file, line }, symbol,
      schedule: symbol, detail: detail ? `@Scheduled(${detail})` : null,
    }));
  }

  for (const match of text.matchAll(/@ServerEndpoint\s*\(\s*["']([^"']+)["']/g)) {
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'websocket', transport: 'websocket', identity: `WS ${match[1]}`, rule: 'jakarta-server-endpoint',
      framework: 'jakarta-websocket', source: { file: source.file, line }, symbol: followingSymbol(text, match.index),
      path: match[1], method: 'WS',
    }));
  }
}

function pythonRules(text, source, out) {
  for (const match of text.matchAll(/@(?:app|api|router|bp|blueprint)\.(get|post|put|delete|patch)\s*\(\s*(["'])(.*?)\2/gi)) {
    const method = HTTP_METHODS[match[1].toLowerCase()];
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'api', transport: 'http', identity: `${method} ${match[3]}`, rule: 'python-http-decorator',
      framework: /fastapi|flask/i.test(text) ? 'python-web' : 'python-web',
      source: { file: source.file, line }, symbol: followingSymbol(text, text.indexOf('\n', match.index) + 1),
      method, path: match[3],
    }));
  }
  for (const match of text.matchAll(/@(?:app|api|router|bp|blueprint)\.route\s*\(\s*(["'])(.*?)\1([^)]*)\)/gi)) {
    const methods = match[3].match(/["'](GET|POST|PUT|DELETE|PATCH)["']/gi) ?? ['GET'];
    const line = lineOf(text, match.index);
    for (const methodRaw of methods) {
      const method = methodRaw.toUpperCase();
      out.push(base({
        kind: 'api', transport: 'http', identity: `${method} ${match[2]}`, rule: 'python-route-decorator',
        framework: 'flask', source: { file: source.file, line },
        method, path: match[2],
      }));
    }
  }
  for (const match of text.matchAll(/@(?:app|celery)\.task\b[^\n]*\n\s*(?:async\s+)?def\s+(\w+)/g)) {
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'schedule', transport: 'scheduler', identity: `schedule:${match[1]}`, rule: 'python-task',
      framework: 'celery', source: { file: source.file, line }, symbol: match[1], schedule: match[1],
    }));
  }
  for (const match of text.matchAll(/schedule\s*\(\s*(["'])(.*?)\1/gi)) {
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'schedule', transport: 'scheduler', identity: `schedule:${match[2]}`, rule: 'python-schedule',
      framework: 'schedule', source: { file: source.file, line }, symbol: match[2], schedule: match[2],
    }));
  }
}

function nodeRules(text, source, out) {
  for (const match of text.matchAll(/\b(?:app|router|server|api|routes)\.(get|post|put|delete|patch)\s*\(\s*(["'`])(.*?)\2/gi)) {
    const method = HTTP_METHODS[match[1].toLowerCase()];
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'api', transport: 'http', identity: `${method} ${match[3]}`, rule: 'node-http-route',
      framework: /express/i.test(text) ? 'express' : 'node-http',
      source: { file: source.file, line }, method, path: match[3],
    }));
  }
  for (const match of text.matchAll(/socket\.on\s*\(\s*(["'])(connection|connect)\1/gi)) {
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'websocket', transport: 'websocket', identity: `WS /${match[2]}`, rule: 'socket-connection',
      framework: 'socket.io', source: { file: source.file, line }, path: `/${match[2]}`, method: 'WS',
    }));
  }
  for (const match of text.matchAll(/registerWebSocketHandlers\s*\(\s*(["'])([^"']+)\1/gi)) {
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'websocket', transport: 'websocket', identity: `WS ${match[2]}`, rule: 'register-websocket-handlers',
      framework: 'websocket-handler', source: { file: source.file, line }, path: match[2], method: 'WS',
    }));
  }
  for (const match of text.matchAll(/\.command\s*\(\s*(["'`])([^"'`]+)\1/g)) {
    const command = match[2].trim().split(/\s+/)[0];
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'cli', transport: 'cli', identity: `CLI ${command}`, rule: 'cli-command',
      framework: /yargs/i.test(text) ? 'yargs' : 'commander',
      source: { file: source.file, line }, command, detail: match[2],
    }));
  }
}

function goRules(text, source, out) {
  for (const match of text.matchAll(/\b(?:r|router|engine|group|e|api|v1|g)\.(GET|POST|PUT|DELETE|PATCH)\s*\(\s*(["'])(.*?)\2/gi)) {
    const line = lineOf(text, match.index);
    out.push(base({
      kind: 'api', transport: 'http', identity: `${match[1].toUpperCase()} ${match[3]}`, rule: 'go-gin-route',
      framework: 'gin', source: { file: source.file, line }, method: match[1].toUpperCase(), path: match[3],
    }));
  }
}

function protoRules(text, source, out) {
  for (const service of text.matchAll(/service\s+(\w+)\s*\{([\s\S]*?)\}/g)) {
    for (const rpc of service[2].matchAll(/rpc\s+(\w+)\s*\(\s*(?:stream\s+)?([\w.]+)\s*\)\s*returns\s*\(\s*(?:stream\s+)?([\w.]+)\s*\)/g)) {
      const line = lineOf(text, service.index + rpc.index);
      out.push(base({
        kind: 'grpc', transport: 'grpc', identity: `grpc:${service[1]}/${rpc[1]}`, rule: 'proto-rpc',
        framework: 'protobuf', source: { file: source.file, line }, symbol: rpc[1],
        service: service[1], operation: rpc[1], url: `${service[1]}/${rpc[1]}`,
        detail: `${rpc[2]} -> ${rpc[3]}`,
      }));
    }
  }
}

function graphqlRules(text, source, out) {
  for (const type of text.matchAll(/type\s+(Query|Mutation|Subscription)\s*\{([\s\S]*?)\}/g)) {
    for (const field of type[2].matchAll(/(?:^|\n)\s*(\w+)\s*(?:\([^)]*\))?\s*:\s*([A-Za-z_[][\w[\]!]*)/g)) {
      const line = lineOf(text, type.index + field.index);
      const operation = `${type[1]}.${field[1]}`;
      out.push(base({
        kind: 'graphql', transport: 'graphql', identity: `GRAPHQL ${operation}`, rule: 'graphql-sdl-field',
        framework: 'graphql-sdl', source: { file: source.file, line }, symbol: field[1],
        operation, service: type[1], detail: field[2], signals: { graph: 1, annotation: 0, contract: 1, runtime: 0 },
      }));
    }
  }
}

const TEXT_RULES = [javaRules, pythonRules, nodeRules, goRules, protoRules, graphqlRules];

export function applyTextRules(repo, rel, text) {
  const source = { file: rel };
  const out = [];
  for (const rule of TEXT_RULES) rule(text, source, out);
  // A rule that explicitly supplies its own signals (e.g. an SDL contract) wins.
  return out;
}

export function configSignals(repo, rel, text) {
  const weak = [];
  const name = rel.toLowerCase();
  if (!/(?:^|\/)(serverless\.ya?ml|application\.ya?ml|application\.properties)$/.test(name)) return weak;
  for (const match of text.matchAll(/(?:\/[\w.{}\-]+){2,}/g)) {
    weak.push({ file: rel, value: match[0], rule: 'config-weak-signal' });
  }
  return weak;
}
