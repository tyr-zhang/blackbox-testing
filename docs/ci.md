# CI and headless usage

Language: English | [简体中文](../README.zh-CN.md) | [简体中文本页](zh-CN/ci.md)

## Two-stage pipeline

1. **PR / authoring** (model in the loop): `claude -p` with a narrow allowlist proposes scenarios,
   generates cases and triages failures. Humans review the diff and approve cases.
2. **Release gate** (no model): CI executes only committed `cases/` with `bb run`. Generated artifacts
   are `reports/<run-id>/report.json`, `junit.xml` and `summary.md`.

```bash
# Authoring (optional, interactive or -p):
claude -p "/blackbox-test:gen --entry entry:api:order.create --tag p0 --dry-run" \
  --allowedTools "Bash(bb:*),Read,Glob,Grep" --output-format json

# Gate:
node scripts/check-plugin.js
bb env doctor --env ci --json
bb run --env ci --tag p0 --format json --parallel 4
bb verify --env ci --tag portable --json
```

CI needs Node >= 20 and the plugin's dependencies installed once (`npm ci` in the plugin checkout).
`bb` is invoked as `node scripts/bb.js` if the plugin is not loaded as a Claude Code plugin.

## Rules for unattended runs

- Use a dedicated `envs/ci.yaml`; `class: shared-test` or `local`, never production.
- Set `${ENV_VAR}` credentials in the CI secret store; never write them into YAML, handoff files or logs.
- `allowed_hosts` in `config.yaml` restricts targets; add the CI service host deliberately.
- Run `bb env doctor` first. Destructive teardown needs a token from the same run; prefer automatic
  teardown with `teardown.always` and non-destructive cleanup.
- Do not depend on SessionStart summaries or Stop journaling in `-p`; those hooks are convenience only.
- Fail the build on non-zero `bb` exit, schema/lint violations, or a `verify` verdict of incompatible.

## Offline validation

`node scripts/check-plugin.js` runs without a `claude` binary and without network access. In an
environment that has Claude Code, also run `claude plugin validate .` manually. Reload plugin changes
with `/reload-plugins` or a fresh session.
