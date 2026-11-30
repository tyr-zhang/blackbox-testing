# Security Policy

Language: [English](SECURITY.md) · [简体中文](SECURITY.zh-CN.md) · [中文 README](README.zh-CN.md)

blackbox-test discovers protocol entries from a read-only SUT repository and runs an independent
test project. This policy describes the guarantees the plugin actually makes and where they stop.

## Supported versions

Only the **latest released version** receives security fixes; older releases do not get backports.
Builds from `main` are development snapshots and are not supported releases.

## Reporting a vulnerability

**Do not open a public issue for a suspected vulnerability.** Public reports can expose users
before a fix exists.

Report privately through GitHub Security Advisories:

<https://github.com/tyr-zhang/blackbox-testing/security/advisories/new>

Please include:

- the affected version or commit, Node version, operating system/architecture, and the environment
  class (`local` / `shared-test`, never production);
- a description of the impact and the trust boundary you believe is crossed;
- minimal reproduction steps, with commands and identifiers shown as placeholders;
- any relevant redacted CLI output, `bb` exit codes and error codes.

Do **not** include real credentials, tokens, `.env` contents, SUT source or docs, unredacted
reports, handoff files or run logs. Keep the discussion private until a fix or mitigation is
coordinated. Non-vulnerability questions are welcome through the channels in [SUPPORT.md](SUPPORT.md).

## Response expectations

We aim to acknowledge a private report within three business days and provide an update at least
every five business days while it is being investigated. Timing depends on severity and
reproducibility; these are targets, not a guarantee. For accepted reports we coordinate a fix, a
release and disclosure with the reporter.

## Scope of the plugin-level guardrails

`PreToolUse` in `hooks/guard.mjs` tokenizes `Bash` argv and denies only high-confidence violations:

| Pattern | Decision |
| --- | --- |
| `bb run --env production` without both `--allow-production` and `--confirm` | deny |
| `rm -rf`, `docker compose down -v`, `DROP TABLE`, `TRUNCATE` without a current signed `--token` | deny |
| Writes into the repo from `config.yaml`'s `scan.repo` | deny |
| `printenv`, `env \| grep TOKEN`, `cat ~/.env` and similar secret reads | deny |
| `curl`/`wget`/`nc` to a host absent from `config.yaml`'s `allowed_hosts` | deny |
| Everything else, including malformed hook input | no decision (fail open) |

`PostToolUse` only adds a validation reminder and never blocks a write; Session/Stop hooks only
inject summaries and journal records. Because agent-frontmatter `permissionMode`, `hooks` and
`mcpServers` are ignored by Claude Code, the plugin-level hooks are the enforcement boundary.
Static argv checks cannot prove semantic safety: a crafted shell function or a permitted host with
a destructive path can evade them. Keep tool allowlists narrow, review generated cases, and run the
release gate without a model in the loop. See [docs/security.md](docs/security.md) for the full
threat model.

## Explicitly out of scope

- Malware running as the **same operating-system user**, or an attacker who already controls that
  account; such code can read process memory and replace binaries.
- Pre-existing defects in product code, contracts or production environments. Contract evolution
  is a human decision and is not repaired automatically by this plugin.
- Interactive approvals or hook summaries relied on as a security control in `-p` mode.

For Code of Conduct concerns, use the private contact in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
instead of a public issue.
