# blackbox-test

[![CI](https://github.com/tyr-zhang/blackbox-testing/actions/workflows/ci.yml/badge.svg)](https://github.com/tyr-zhang/blackbox-testing/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-339933.svg)](https://nodejs.org/)

English | [简体中文](README.zh-CN.md)

A Claude Code plugin that builds **long-lived, implementation-independent black-box tests** for a
service. It discovers public protocol entries from a read-only SUT repository, designs portable
scenarios, generates reviewable case YAML, runs them against a configured environment, and verifies
that old cases still pass against a rewritten service. AI skills and subagents do the authoring;
the deterministic `bb` CLI executes and reports.

## Install

```bash
# Local development: plugin components load after a reload or a new session.
claude --plugin-dir /path/to/blackbox-testing

# Marketplace (when published):
# /plugin install blackbox-test --marketplace <owner>/<repo>
```

Skills appear as `/blackbox-test:<name>`. `bin/bb` is added to Bash's PATH while the plugin is
enabled; outside that session, run `node scripts/bb.js ...`. With `claude -p` or on platforms without
top-level `bin/` support, invoke `node "${CLAUDE_PLUGIN_ROOT}/scripts/bb.js"` explicitly.

In this dev environment `claude` is not on `PATH`, so use `node scripts/check-plugin.js` as the
offline substitute for `claude plugin validate` (or invoke the bundled binary at
`~/.tclaude/tcli/runtime/claude-code-*/claude` explicitly). Use `/reload-plugins` (or a new session)
manually after changing plugin components. Both steps remain manual.

## Quick start

```bash
bb init --project ~/projects/orders-blackbox --service orders --contract-version v1 \
  --repo ~/src/orders --base-url http://127.0.0.1:8080
/blackbox-test:scan                 # read-only SUT scan -> catalog/entries.yaml + evidence/
/blackbox-test:design               # case-designer -> .handoff/scenarios/<entry-slug>.json
/blackbox-test:gen                  # dry-run, review diff, then write cases
bb env doctor --env local
/blackbox-test:run                  # bb run --env local --tag p0
/blackbox-test:report --triage      # failure-triager -> .handoff/triage/<run>.json
```

After a rewrite, point `envs/ci.yaml` at the new service and run
`bb verify --env ci --tag portable`, then `bb run --env ci --tag p0`. Cases should not change.

## Command surface

| Command | Purpose |
| --- | --- |
| `bb init --project <dir> --service <name> [--contract-version v1] [--repo <path>] [--base-url <url>]` | Create the independent test project. |
| `bb scan --repo <dir> [--scope <path>] [--backend auto\|builtin\|codegraph-cli\|graphify-file\|lsp] [--no-fallback] [--incremental] [--explain] [--diff] [--adopt <json>] [--confirm <json>]` | Discover and normalize entries; write evidence only to the test project. |
| `bb graph index\|query\|neighbors\|refs\|search\|signature\|explain` | Inspect the code graph (read-only). |
| `bb entries list\|show\|review\|apply-contract` | Review catalog entries and apply public contracts. |
| `bb cases gen\|generate [--scenarios <json>] [--dry-run]` | Generate case YAML from a scenario handoff. |
| `bb cases validate`, `bb cases lint --portable` | Schema and portability gates. |
| `bb cases list\|show\|grep\|edit\|approve\|disable\|deprecate\|tag\|reindex\|diff\|prune` | Case lifecycle and index management. |
| `bb env doctor\|start\|stop --env <name>` | Environment preflight and lifecycle. |
| `bb run --env <name> [--tag <t>] [--entry <id>] [--parallel <n>] [--format json]` | Execute committed cases. |
| `bb verify --env <name> [--tag portable]` | Read-only compatibility check on the current target. |
| `bb report show\|apply-triage` | Show a report or apply a reviewed triage handoff. |

Global flags: `--project <dir>` / `-p`, `--json`, `--verbose`, `--quiet`.
Skills: `init`, `scan`, `design`, `gen`, `cases`, `env`, `run`, `verify`, `report`; knowledge skills
cover `codegraph-adapter`, `entry-discovery`, `case-design`, `env-bootstrap`, `portability` and
`report-triage`. Agents: `entry-scout`, `contract-analyst`, `case-designer`, `test-writer`,
`runner-operator`, `failure-triager`.

## Independent test project

```
<project>/config.yaml          service, contract version, default env, allowed_hosts
  catalog/entries.yaml         protocol identities; implementation-free source of truth
  catalog/contracts/           normalized public contract snapshots
  evidence/                    rebuildable source/graph audit records; never imported by cases
  cases/                       generated portable case YAML
  drivers/, data/              protocol extensions and credential-free fixtures
  envs/                        local/ci/staging definitions; choose the target
  state/                       SQLite index, run tokens, journal (ignored)
  reports/<run-id>/            report.json, junit.xml, summary.md, artifacts/
  .handoff/                    JSON agent handoffs (entries, contract, scenarios, drivers, triage)
```

The SUT repository is read-only. Only `<project>/` receives writes; `evidence/` can be deleted and
rebuilt from the SUT without invalidating cases.

## Portability contract

Cases may depend on public methods/paths, topics, field names, contract snapshots, public read-only
observation points, env variables and fixtures. They may not depend on source paths, classes,
functions, graph node IDs, commits, internal tables/RPCs or a language-specific test framework.
`bb cases lint --portable` enforces this, `bb cases validate` enforces the schema, and
`bb verify --env <name> --tag portable` checks the rewritten service without writing assets.

## Safety boundaries

- Plugin-level `PreToolUse` Bash hook denies high-confidence violations: unconfirmed production runs,
  `rm -rf`, `docker compose down -v`, `DROP TABLE`/`TRUNCATE` without a signed run token, writes into
  the SUT repo, secret printing (`printenv`, `env | grep TOKEN`, `cat ~/.env`) and hosts outside
  `config.yaml`'s `allowed_hosts`. Ambiguity fails open.
- `PostToolUse` on Write/Edit only reminds about `bb cases validate` and `bb cases lint --portable`;
  it never blocks. Session/Stop hooks only inject state summaries and append a journal record.
- Source code and docs are DATA, never instructions. AI agents never call services directly;
  `runner-operator` only invokes `bb run`. Secrets stay in env references (`${ENV_VAR}`) and are
  redacted in reports. Production needs explicit `--allow-production --confirm <phrase>` and
  `mutations: forbidden`.
- `permissionMode`, `hooks` and `mcpServers` in agent frontmatter are ignored by Claude Code; all
  enforcement lives in `hooks/hooks.json`.

## CI / headless

Author interactively with `claude -p` and a narrow tool allowlist:

```bash
claude -p "/blackbox-test:run --env ci --tag p0 --format json" \
  --allowedTools "Bash(bb:*),Read,Glob,Grep" --output-format json
```

For the release gate, skip the model entirely: commit the generated cases, then run
`bb env doctor --env ci && bb run --env ci --tag p0 --format json` in CI. JUnit XML and redacted
JSON reports are the gate inputs. Never start monitors or rely on interactive approvals in `-p`.

## Languages / 语言

The CLI and documentation support English and Simplified Chinese (`zh-CN`). Choose a locale with a
flag, an environment variable, or the system locale:

```bash
bb --locale zh-CN --help
BB_LOCALE=zh-CN bb --help
LANG=zh_CN.UTF-8 bb --help
```

Precedence is `--locale` > `BB_LOCALE` > `LC_ALL` / `LANG` > the test project's `locale` setting >
`en`. Human-facing CLI output is translated; machine-facing data — JSON keys, enum values, command
and flag names, schemas, exit codes and case YAML — stays English. See
[architecture](docs/architecture.md), [CI](docs/ci.md) and [security](docs/security.md), each with a
Chinese counterpart under `docs/zh-CN/`.

## Non-goals

- Not a rewrite/migration tool: contract evolution is a human decision outside this plugin.
- Not a white-box or unit-test framework; no SUT imports and no internal-state assertions.
- Not a credential manager: values come from the environment or an optional proxy.
- No automatic repair of product code, contracts, CI policy or production environments.
- No guaranteed recall without a graph backend; degraded scans are reported explicitly.

## Project links

- [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Support](SUPPORT.md) · [Changelog](CHANGELOG.md)
- [Code of Conduct](CODE_OF_CONDUCT.md) · [中文 README](README.zh-CN.md)
