# Contributing to blackbox-test

Language: [English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md) · [中文 README](README.zh-CN.md)

Thanks for helping improve blackbox-test. The plugin's contract is that tests stay portable and
implementation-independent, that only the independent test project is written, and that no secret
or SUT data leaks into generated artifacts. Keep these boundaries in mind for every change.

## Development setup

- **Node 20 or newer** (`engines.node` is `>=20` in `package.json`).
- Install dependencies from the lockfile and run the checks:

  ```bash
  npm ci
  npm test                # node --test tests/*.test.js
  npm run test:e2e        # self-test against the bundled demo service
  npm run validate:plugin # offline manifest/frontmatter/hook/schema checks
  ```

- When a `claude` binary is available, also run `claude plugin validate --strict` (for example
  `claude plugin validate . --strict`) manually, then reload plugin components with
  `/reload-plugins` or a new session. `node scripts/check-plugin.js` is the offline substitute.
- Do not run tests against a real SUT or a production environment. The SUT repository is read-only;
  writes belong only under the generated test project (`<project>/`). Never commit credentials,
  `.env` files, tokens, run journals or unredacted reports. Redact sample output before pasting it
  into a commit message or pull request.

## Checks before opening a pull request

| Command | What it covers |
| --- | --- |
| `npm test` | Unit and integration tests, including i18n and documentation pairs. |
| `npm run test:e2e` | End-to-end self-test with the bundled fixtures. |
| `npm run validate:plugin` | Plugin layout, frontmatter, hooks, scripts and schemas. |
| `claude plugin validate --strict` | Optional, manual Claude Code plugin validation. |

Mention any platform or command you could not verify locally. Keep pull requests focused; separate
behavioral changes from translation-only changes where practical.

## Contributing translations

English is the canonical source language and Simplified Chinese (`zh-CN`) is the translated locale.
Machine-facing data — JSON keys, enum values, command and flag names, schemas, exit codes, handoff
payloads and case YAML — is **never translated**.

1. Human-facing strings live in `scripts/lib/i18n/locales/en.json` and
   `scripts/lib/i18n/locales/zh-CN.json`. Every key in `en.json` must have the exact same key in
   `zh-CN.json`, and vice versa; the catalogs are compared by `tests/i18n.test.js`. Changing English
   wording creates a new key, so update both catalogs together.
2. Preserve placeholders such as `{name}`, backticked commands, paths, environment variables and
   literal values exactly as they appear in the source string.
3. Keep every bilingual document pair (`README.md` / `README.zh-CN.md`, root governance documents,
   `docs/*.md` / `docs/zh-CN/*.md`) in sync when you change contributor-facing documentation. Each
   pair keeps reciprocal language links.
4. Run `node --test tests/i18n.test.js tests/docs-i18n.test.js` and `npm test` after any
   translation change. Add or update tests for new keys or new documents.

## Security-sensitive changes

Changes to `hooks/guard.mjs`, execution, report redaction, credentials or portability gates are
security-sensitive. Do not weaken the deny rules, add a bypass for secret reads or SUT writes, or
translate machine-facing tokens. Report discovered vulnerabilities privately as described in
[SECURITY.md](SECURITY.md), never in a public issue.

## Pull request checklist

- [ ] `npm ci`, `npm test`, `npm run test:e2e` and `npm run validate:plugin` pass.
- [ ] Optional `claude plugin validate --strict` was run when a `claude` binary was available.
- [ ] Translation catalog keys are in parity and bilingual document pairs are updated together.
- [ ] No secrets, SUT writes, real customer data or unredacted reports are included.
- [ ] The PR describes the problem, the behavior change, how it was tested and any follow-up work.
