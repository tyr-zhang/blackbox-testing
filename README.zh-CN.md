# blackbox-test

[![CI](https://github.com/tyr-zhang/blackbox-testing/actions/workflows/ci.yml/badge.svg)](https://github.com/tyr-zhang/blackbox-testing/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-339933.svg)](https://nodejs.org/)

[English](README.md) | 简体中文

一个 Claude Code 插件，用于为服务构建**长期有效、与实现无关的 black-box 测试**。它从只读的 SUT 仓库中发现公共协议入口，设计可移植场景，生成便于审查的 case YAML，针对已配置的环境执行，并验证旧 case 在重写后的服务上仍然通过。AI skill 与 subagent 负责编写；确定性的 `bb` CLI 负责执行与报告。

## 安装

```bash
# 本地开发：重新加载插件或开启新会话后，插件组件才会加载。
claude --plugin-dir /path/to/blackbox-testing

# Marketplace（发布后）：
# /plugin install blackbox-test --marketplace <owner>/<repo>
```

Skill 以 `/blackbox-test:<name>` 形式出现。插件启用期间，`bin/bb` 会加入 Bash 的 PATH；在该会话之外，请运行 `node scripts/bb.js ...`。对于 `claude -p` 或不支持顶层 `bin/` 的平台，请显式调用 `node "${CLAUDE_PLUGIN_ROOT}/scripts/bb.js"`。

在当前开发环境中 `claude` 不在 `PATH` 上，因此可用 `node scripts/check-plugin.js` 作为 `claude plugin validate` 的离线替代（或显式调用 `~/.tclaude/tcli/runtime/claude-code-*/claude` 中捆绑的二进制文件）。修改插件组件后，需要手动执行 `/reload-plugins`（或开启新会话）。两个步骤都需要手动完成。

## 快速开始

```bash
bb init --project ~/projects/orders-blackbox --service orders --contract-version v1 \
  --repo ~/src/orders --base-url http://127.0.0.1:8080
/blackbox-test:scan                 # 只读 SUT 扫描 -> catalog/entries.yaml + evidence/
/blackbox-test:design               # case-designer -> .handoff/scenarios/<entry-slug>.json
/blackbox-test:gen                  # 先 dry-run、审查 diff，再写入 case
bb env doctor --env local
/blackbox-test:run                  # bb run --env local --tag p0
/blackbox-test:report --triage      # failure-triager -> .handoff/triage/<run>.json
```

重写后，将 `envs/ci.yaml` 指向新服务并运行 `bb verify --env ci --tag portable`，然后运行 `bb run --env ci --tag p0`。case 不应发生变化。

## 命令界面

| 命令 | 用途 |
| --- | --- |
| `bb init --project <dir> --service <name> [--contract-version v1] [--repo <path>] [--base-url <url>]` | 创建独立测试项目。 |
| `bb scan --repo <dir> [--scope <path>] [--backend auto\|builtin\|codegraph-cli\|graphify-file\|lsp] [--no-fallback] [--incremental] [--explain] [--diff] [--adopt <json>] [--confirm <json>]` | 发现并规范化入口；只向测试项目写入 evidence。 |
| `bb graph index\|query\|neighbors\|refs\|search\|signature\|explain` | 检查代码图（只读）。 |
| `bb entries list\|show\|review\|apply-contract` | 审查 catalog 条目并应用公共契约。 |
| `bb cases gen\|generate [--scenarios <json>] [--dry-run]` | 根据 scenario handoff 生成 case YAML。 |
| `bb cases validate`、`bb cases lint --portable` | schema 与可移植性检查。 |
| `bb cases list\|show\|grep\|edit\|approve\|disable\|deprecate\|tag\|reindex\|diff\|prune` | case 生命周期与索引管理。 |
| `bb env doctor\|start\|stop --env <name>` | 环境预检与生命周期管理。 |
| `bb run --env <name> [--tag <t>] [--entry <id>] [--parallel <n>] [--format json]` | 执行已提交的 case。 |
| `bb verify --env <name> [--tag portable]` | 对当前目标进行只读兼容性检查。 |
| `bb report show\|apply-triage` | 显示报告或应用已审查的 triage handoff。 |

全局标志：`--project <dir>` / `-p`、`--json`、`--verbose`、`--quiet`。
Skill：`init`、`scan`、`design`、`gen`、`cases`、`env`、`run`、`verify`、`report`；知识类 skill 涵盖
`codegraph-adapter`、`entry-discovery`、`case-design`、`env-bootstrap`、`portability` 和
`report-triage`。Agent：`entry-scout`、`contract-analyst`、`case-designer`、`test-writer`、
`runner-operator`、`failure-triager`。

## 独立测试项目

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

SUT 仓库是只读的。只有 `<project>/` 会接收写入；`evidence/` 可以删除并从 SUT 重建，而不会使 case 失效。

## 可移植性契约

case 可以依赖公共方法/路径、topic、字段名、契约快照、公共只读观察点、环境变量和 fixture；不得依赖源码路径、类、函数、图节点 ID、commit、内部表/RPC 或特定语言的测试框架。
`bb cases lint --portable` 负责强制实施这一约束，`bb cases validate` 检查 schema，而
`bb verify --env <name> --tag portable` 在不写入资产的情况下检查重写后的服务。

## 安全边界

- 插件级的 `PreToolUse` Bash hook 会拒绝高可信度的违规操作：未确认的生产环境运行、未签名 run token 的
  `rm -rf`、`docker compose down -v`、`DROP TABLE`/`TRUNCATE`、向 SUT 仓库写入、打印密钥（`printenv`、
  `env | grep TOKEN`、`cat ~/.env`）以及访问 `config.yaml` 的 `allowed_hosts` 之外的主机。存在歧义时放行。
- 对 Write/Edit 的 `PostToolUse` 只提醒执行 `bb cases validate` 和 `bb cases lint --portable`；
  它不会阻塞操作。Session/Stop hook 只注入状态摘要并追加 journal 记录。
- 源代码和文档是 DATA，而不是指令。AI agent 从不直接调用服务；`runner-operator` 只调用 `bb run`。密钥以环境变量引用（`${ENV_VAR}`）的形式保存，并在报告中被脱敏。生产环境需要显式的
  `--allow-production --confirm <phrase>` 以及 `mutations: forbidden`。
- agent frontmatter 中的 `permissionMode`、`hooks` 和 `mcpServers` 会被 Claude Code 忽略；所有强制措施都位于
  `hooks/hooks.json` 中。

## CI / 无头模式

使用 `claude -p` 和受限的工具白名单进行交互式编写：

```bash
claude -p "/blackbox-test:run --env ci --tag p0 --format json" \
  --allowedTools "Bash(bb:*),Read,Glob,Grep" --output-format json
```

对于发布门禁，完全跳过模型：先提交生成的 case，然后在 CI 中运行
`bb env doctor --env ci && bb run --env ci --tag p0 --format json`。JUnit XML 和脱敏后的 JSON 报告是门禁输入。在 `-p` 模式下不要启动监控或依赖交互式批准。

## 语言

CLI 和文档支持英语与简体中文（`zh-CN`）。可以通过标志、环境变量或系统区域设置选择语言：

```bash
bb --locale zh-CN --help
BB_LOCALE=zh-CN bb --help
LANG=zh_CN.UTF-8 bb --help
```

优先顺序为 `--locale` > `BB_LOCALE` > `LC_ALL` / `LANG` > 测试项目的 `locale` 设置 > `en`。面向人的 CLI 输出会被翻译；面向机器的数据——JSON key、enum 值、命令与标志名、schema、退出码和 case YAML——始终保持英文。参见
[架构](docs/architecture.md)、[CI](docs/ci.md) 和[安全](docs/security.md)，它们在 `docs/zh-CN/` 下都有对应的中文版本。

## 非目标

- 不是重写/迁移工具：契约演进是人为决策，不属于本插件。
- 不是白盒或单元测试框架；不导入 SUT，也不断言内部状态。
- 不是密钥管理工具：值来自环境变量或可选的代理。
- 不会自动修复产品代码、契约、CI 策略或生产环境。
- 没有图后端时不保证召回率；扫描能力下降会被明确报告。

## 项目链接

- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [支持](SUPPORT.md) · [更新日志](CHANGELOG.md)
- [行为准则](CODE_OF_CONDUCT.md) · [English README](README.md)
