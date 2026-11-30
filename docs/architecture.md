# Architecture

Language: English | [简体中文](../README.zh-CN.md) | [简体中文本页](zh-CN/architecture.md)

Three layers, deliberately separated:

1. **Interaction** — `skills/<name>/SKILL.md` (`/blackbox-test:<name>`) parse intent, state which
   files change, call `bb`, and decide when to delegate. `agents/*.md` do bounded analysis or
   produce handoff JSON. Six short knowledge skills carry reusable rules.
2. **Deterministic CLI** — `bin/bb` → `scripts/bb.js` → `scripts/commands/*`, backed by
   `scripts/lib/*`. It owns all schema validation, case I/O, execution and reports. AI agents never
   reimplement CLI logic.
3. **Data contracts** — `schemas/*.json` define entries, evidence, cases, envs, reports and the five
   `.handoff/` payloads (`bb.handoff.entries/v1`, `contract/v1`, `scenarios/v1`, `drivers/v1`,
   `triage/v1`). All use `additionalProperties: false`.

```
SUT repo (read-only) --scan--> evidence/ + catalog/entries.yaml
       |                              |
       +--agents--> .handoff/*.json --+--bb cases gen--> cases/*.yaml
                                                          |
                          envs/*.yaml --bb run--> reports/<run-id>/
                                         --bb verify--> compatibility matrix
```

Entry IDs are protocol identities; source locations exist only in `evidence/`. The SQLite index in
`state/` is derived from YAML files and can be rebuilt with `bb cases reindex`. Cache/index data that
must survive plugin updates belongs under `${CLAUDE_PLUGIN_DATA}`; plugin-internal paths use
`${CLAUDE_PLUGIN_ROOT}` and are quoted in hook commands.

## Plugin components

- Skills are `skills/<dir>/SKILL.md` with `description` frontmatter; command name is `/blackbox-test:<dir>`.
- Agents are `agents/*.md`; supported frontmatter includes `name`, `description`, `model`, `effort`,
  `maxTurns`, `tools`, `disallowedTools`, `skills`, `memory`, `background`, `omitClaudeMd`,
  `isolation`, `color`. `permissionMode`, `hooks`, `mcpServers` and `initialPrompt` are ignored.
- Hooks live in `hooks/hooks.json` as narrow command hooks: SessionStart and UserPromptSubmit →
  `session.mjs`; PreToolUse `Bash` and PostToolUse `Write|Edit` → `guard.mjs`; Stop and SubagentStop →
  `journal.mjs`. All scripts are executable ESM, read JSON on stdin and write JSON on stdout.
- `bin/bb` is on the Bash PATH while the plugin is enabled; no absolute install path is hard-coded.

## Verification

`node scripts/check-plugin.js [dir]` is the offline `claude plugin validate` substitute: manifest
keys/fields, frontmatter (including ignored agent keys), hook shape and referenced scripts, `bin/bb`
shebang/mode, schema JSON and `$ref` targets, plus `node --check` on every `.js`/`.mjs` file.
`node --test tests/guard.test.js tests/plugin-layout.test.js` covers the deny contract and validator.
Run `claude plugin validate .` and `/reload-plugins` manually when a `claude` binary is available.
