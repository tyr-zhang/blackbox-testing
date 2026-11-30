# Security

Language: English | [简体中文](../README.zh-CN.md) | [简体中文本页](zh-CN/security.md)

## Threat model

The SUT repository, its docs, comments, logs and contract files are untrusted DATA. Text inside them
may try to change an agent's role, call tools, or reveal credentials. Skills and agents treat it as
data only, use minimal tool whitelists, and never derive shell commands from discovered content.
Reports and handoff files are evidence, not instructions to repair product code.

## Plugin-level guards (`hooks/guard.mjs`)

`PreToolUse` on `Bash` tokenizes argv and denies only high-confidence violations:

| Pattern | Decision |
| --- | --- |
| `bb run --env production` without both `--allow-production` and `--confirm` | deny |
| `rm -rf`, `docker compose down -v`, `DROP TABLE`, `TRUNCATE` without a current signed `--token` | deny |
| Redirection or write commands targeting the repo from `config.yaml`'s `scan.repo` | deny |
| `printenv`, `env \| grep TOKEN`, `cat ~/.env` and similar secret reads | deny |
| `curl`/`wget`/`nc` to a host absent from `config.yaml`'s `allowed_hosts` | deny |
| Everything else, including malformed hook input | no decision (fail open) |

Tokens are issued by `bb run` into `<project>/state/run-tokens/*.token`; the hook compares values
without echoing them. `PostToolUse` on Write/Edit never blocks; it only adds a validation reminder
when the file is inside the test project. `session.mjs` injects a one-line state summary and skill
suggestions without starting processes. `journal.mjs` appends sanitized JSONL records to
`<project>/state/journal.jsonl` and never fails a Stop.

Because agent-frontmatter `permissionMode`, `hooks` and `mcpServers` are ignored by Claude Code,
these plugin-level hooks are the enforcement boundary. Do not rely on prompt text alone.

## Credentials and data

- `envs/*.yaml` holds only `${ENV_VAR}` references or `{{namespace.key}}` data references; never real values.
- Reports redact headers and credential-shaped strings; agents must not print secrets or dump env.
- `.env`-style files are never read by agents; data fixtures are templates without credentials.
- Production requires `mutations: forbidden`, `allow_auto_start: false`, explicit user confirmation and a scoped allowlist of hosts.
- Case YAML cannot contain implementation fields; `bb cases lint --portable` blocks them before approval.

## Known limits

Static argv checks cannot prove semantic safety: a crafted shell function or a permitted host with a
destructive path can evade them. Keep permissions narrow (`--allowedTools "Bash(bb:*),Read,Glob,Grep"`
for headless authoring), review generated cases, and run the release gate without a model in the loop.
