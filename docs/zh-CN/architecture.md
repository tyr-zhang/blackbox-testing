# 架构

语言: 简体中文 | [English](../README.md) | [English: this page](../architecture.md)

刻意分为三层：

1. **交互层** —— `skills/<name>/SKILL.md`（`/blackbox-test:<name>`）解析意图、声明会修改哪些文件、调用 `bb`，并决定何时委派。`agents/*.md` 执行有边界的分析或产出 handoff JSON。六个简短的知识类 skill 承载可复用的规则。
2. **确定性 CLI 层** —— `bin/bb` → `scripts/bb.js` → `scripts/commands/*`，由 `scripts/lib/*` 支撑。它负责所有 schema 校验、case I/O、执行和报告。AI agent 从不重新实现 CLI 逻辑。
3. **数据契约层** —— `schemas/*.json` 定义 entry、evidence、case、env、report 以及五种 `.handoff/` 载荷（`bb.handoff.entries/v1`、`contract/v1`、`scenarios/v1`、`drivers/v1`、`triage/v1`）。它们全部使用 `additionalProperties: false`。

```
SUT repo (read-only) --scan--> evidence/ + catalog/entries.yaml
       |                              |
       +--agents--> .handoff/*.json --+--bb cases gen--> cases/*.yaml
                                                          |
                          envs/*.yaml --bb run--> reports/<run-id>/
                                         --bb verify--> compatibility matrix
```

Entry ID 是协议身份；源码位置只存在于 `evidence/` 中。`state/` 下的 SQLite 索引由 YAML 文件派生，可通过 `bb cases reindex` 重建。需要跨插件更新保留的缓存/索引数据应放在 `${CLAUDE_PLUGIN_DATA}` 下；插件内部路径使用 `${CLAUDE_PLUGIN_ROOT}`，并在 hook 命令中加引号。

## 插件组件

- Skill 是带有 `description` frontmatter 的 `skills/<dir>/SKILL.md`；命令名为 `/blackbox-test:<dir>`。
- Agent 是 `agents/*.md`；支持的 frontmatter 包括 `name`、`description`、`model`、`effort`、
  `maxTurns`、`tools`、`disallowedTools`、`skills`、`memory`、`background`、`omitClaudeMd`、
  `isolation`、`color`。`permissionMode`、`hooks`、`mcpServers` 和 `initialPrompt` 会被忽略。
- Hook 位于 `hooks/hooks.json`，是范围狭窄的命令 hook：SessionStart 和 UserPromptSubmit →
  `session.mjs`；PreToolUse `Bash` 与 PostToolUse `Write|Edit` → `guard.mjs`；Stop 与 SubagentStop →
  `journal.mjs`。所有脚本都是可执行的 ESM，从 stdin 读取 JSON 并向 stdout 写入 JSON。
- 插件启用期间，`bin/bb` 位于 Bash PATH 中；没有硬编码的绝对安装路径。

## 验证

`node scripts/check-plugin.js [dir]` 是 `claude plugin validate` 的离线替代方案：检查 manifest
key/字段、frontmatter（包括被忽略的 agent key）、hook 结构与引用的脚本、`bin/bb` 的 shebang/权限、
schema JSON 与 `$ref` 目标，并对每个 `.js`/`.mjs` 文件运行 `node --check`。
`node --test tests/guard.test.js tests/plugin-layout.test.js` 覆盖拒绝契约和校验器。
当环境中有 `claude` 二进制文件时，请手动运行 `claude plugin validate .` 和 `/reload-plugins`。
