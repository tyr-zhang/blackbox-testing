export const SCHEMA_VERSION = 1;

export const ENTRY_KINDS = ['api', 'grpc', 'graphql', 'websocket', 'msg', 'schedule', 'cli'];
export const ENTRY_STATUSES = ['draft', 'review-needed', 'active', 'deprecated'];
export const CASE_STATUSES = ['draft', 'review-needed', 'active', 'stale', 'quarantined', 'deprecated'];
export const ENV_CLASSES = ['local', 'shared-test', 'staging', 'production'];
export const ORACLE_TYPES = [
  'status', 'header', 'jsonpath', 'schema', 'body-contains',
  'no-effect', 'state', 'no-publish', 'dlq', 'exit-code',
  'stdout', 'stderr', 'frames', 'grpc-code', 'graphql-errors',
];

// Fields that may never appear in a case file: implementation coupling.
export const FORBIDDEN_CASE_FIELDS = new Set([
  'source', 'graph_node', 'graph_nodes', 'class', 'file', 'line', 'commit',
  'source_file', 'symbol', 'import', 'imports', 'framework', 'annotation',
  'handler', 'node_id', 'repo_commit',
]);

export const EXIT_CODES = {
  ok: 0,
  validation: 1,
  unsafe: 2,
  run: 3,
  usage: 4,
  conflict: 5,
};

export const ERROR_CODES = {
  E_USAGE: EXIT_CODES.usage,
  E_SCHEMA: EXIT_CODES.validation,
  E_VALIDATION: EXIT_CODES.validation,
  E_UNSAFE: EXIT_CODES.unsafe,
  E_RUN: EXIT_CODES.run,
  E_NOT_FOUND: EXIT_CODES.validation,
  E_CONFLICT: EXIT_CODES.conflict,
  E_INFRA: EXIT_CODES.run,
};

export const CASE_ID_PREFIX = {
  api: 'API', grpc: 'GRPC', graphql: 'GQL', websocket: 'WS',
  msg: 'MSG', schedule: 'TASK', cli: 'CLI',
};
