# Black-box test project

Language: English | [简体中文](README.zh-CN.md)

This directory is the template for an **independent black-box test project**. `bb init --project <dir> --service <name>` copies it to `<dir>`; all later work happens in that generated project. The SUT (system under test) repository is read-only input: never write into it, never start its services by hand, and never call it directly with curl or another client.

## Layout of the generated project

```
<project>/
├── config.yaml                 service, contract version, scan.repo pointer, allowed_hosts
├── catalog/
│   ├── entries.yaml            protocol-level entry IDs and their contract versions
│   └── contracts/              public contract snapshots used by generation
├── cases/
│   ├── api/                    generated HTTP/gRPC/GraphQL/WebSocket cases
│   ├── msg/                    generated message/schedule/CLI cases
│   └── meta.yaml               case metadata
├── envs/
│   ├── local.yaml              local test environment definition
│   └── ci.yaml                 shared-test/CI environment definition
├── evidence/entry-evidence.yaml  rebuildable source locations, graph nodes, commits (not used by cases)
├── data/seed-basic.yaml        reusable data fixtures with placeholders
├── drivers/                    project-level protocol drivers, added only after approval
├── state/                      derived index and short-lived run tokens (gitignored, rebuildable)
├── reports/<run-id>/           run reports, summary, JUnit XML and redacted artifacts (gitignored)
└── .handoff/                   intermediate agent JSON payloads (gitignored, regenerable)
```

`config.yaml` identifies the service and its contract version; `scan.repo` is only a pointer to the SUT for read-only scanning, not a place to store test assets. `envs/<name>.yaml` chooses the target, variables, fixtures, concurrency and mutation policy. Cases never hard-code addresses and resolve secrets only as `${ENV_VAR}` references at runtime. Production environments must set `mutations: forbidden` and `allow_auto_start: false` and require explicit confirmation.

## Portable contract

A case may depend only on protocol facts: method + path, topic + event type, field names, public read-only observation points, `catalog/contracts/` snapshots, env variables, data fixtures and `depends_on_contract`. It must not depend on source paths, class/function names, framework names, graph node IDs, commits, line numbers, internal tables/RPCs or SUT imports. `bb cases validate` checks the schema; `bb cases lint --portable` enforces the portability contract. Entry IDs are protocol identities — source locations belong only in `evidence/`, and deleting `evidence/` must not break cases.

## Where to run `bb` commands

`bin/bb` is on the Bash PATH while the plugin is enabled. Run commands from the generated test project root, or pass the global `--project <dir>` / `-p` flag from another directory. Typical order:

```bash
bb init --project <dir> --service <name>
bb scan --repo <dir>
bb entries list --json
bb cases gen --scenarios <project>/.handoff/scenarios/<entry-slug>.json --dry-run
bb cases validate
bb cases lint --portable
bb env doctor --env local
bb run --env local
bb report show --run <run-id>
bb verify --env ci --tag portable
```

Agents never call the service directly: `runner-operator` only invokes `bb run`, and intermediate results are passed as `.handoff/` JSON files or saved reports. Keep secret values out of YAML, handoff files, logs and chat.
