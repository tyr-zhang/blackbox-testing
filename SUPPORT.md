# Support

Language: [English](SUPPORT.md) · [简体中文](SUPPORT.zh-CN.md) · [中文 README](README.zh-CN.md)

Thanks for using blackbox-test. This project is maintained on a best-effort basis, so please search
existing threads first and keep questions focused and reproducible.

## Where to ask

- **Questions, usage help and ideas:** [GitHub Discussions](https://github.com/tyr-zhang/blackbox-testing/discussions).
- **Bug reports and concrete feature requests:** [GitHub Issues](https://github.com/tyr-zhang/blackbox-testing/issues). Check for duplicates first.
- **Suspected vulnerabilities:** do **not** use Discussions or public Issues. Follow [SECURITY.md](SECURITY.md) and report privately through GitHub Security Advisories.
- **Code of Conduct concerns:** use the private contact in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## What to include

For a bug report, please provide:

1. The `bb --version` output, your Node version, and how you installed or loaded the plugin.
2. Operating system and architecture, and the environment class (`local` or `shared-test` — never production). Include the relevant `envs/*.yaml` settings with all `${ENV_VAR}` values left as placeholders.
3. The exact command you ran and the steps to reproduce, with SUT paths, identifiers and any sensitive values replaced by placeholders. **Never paste credentials, tokens, `.env` contents, SUT source or unredacted reports.**
4. Relevant redacted CLI output (`--format json` is preferred) and the `bb` exit code; omit anything you do not want to share.
5. What you expected to happen and what happened instead, including any `bb cases lint --portable` or `bb verify` verdicts.
6. A redacted excerpt of the report under `reports/<run-id>/` if one was produced.

For usage questions, describe what you are trying to do (for example, authoring cases with
`/blackbox-test:gen`, running a release gate in CI, or choosing a locale with `--locale`) and include
only non-sensitive details.

## Response expectations

Issues and discussions are answered on a best-effort basis; there is no guaranteed response time.
Please allow a few days for a reply and add new diagnostic information to the existing thread rather
than opening duplicates. Security reports are handled separately with the targets described in
[SECURITY.md](SECURITY.md).
