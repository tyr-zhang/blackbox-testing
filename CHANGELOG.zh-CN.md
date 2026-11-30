# 更新日志

语言: [English](CHANGELOG.md) · [简体中文](CHANGELOG.zh-CN.md) · [English README](README.md)

本文件记录本项目所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，本项目遵循
[Semantic Versioning](https://semver.org/spec/v2.0.0.html)。

## [未发布]

### 新增

- `bb` CLI 面向人的文本支持英语和简体中文（`zh-CN`），可通过 `--locale`、`BB_LOCALE` 或系统
  `LC_ALL` / `LANG` 设置选择。面向机器的数据（JSON key、enum 值、命令与标志名、schema、退出码和 case YAML）保持英文。
- 以英语为主的开源文档：`README.md` 和 `docs/{architecture,ci,security}.md` 添加双向语言链接，
  `README.zh-CN.md` 与 `docs/zh-CN/` 提供完整的简体中文版本，以及双语的贡献、安全、支持、行为准则和更新日志文档。
- 用于校验双语文档配对和双向语言链接的文档测试。

### 变更

- 文档现在以英语为主要语言，并指向中文版本，而不是在单个文件中重复两种语言的正文。

## [0.1.0] - P0–P6

### 新增

- P0：插件 manifest、`bin/bb` 入口、独立测试项目脚手架（`bb init`）、JSON schema、离线插件校验和基于 Node 的测试。
- P1：只读 SUT 扫描与可插拔的图后端、代码图检查命令、evidence 记录，以及规范化的
  `catalog/entries.yaml` 与公共契约快照。
- P2：入口审查与契约应用、来自设计 agent 的 scenario handoff，以及可审查的可移植 case YAML 生成（`bb cases gen` / `generate`）。
- P3：case 生命周期与索引命令、环境 doctor/start/stop、脱敏报告下的 case 执行和 triage handoff。
- P4：可移植性门禁（`bb cases lint --portable`、`bb cases validate`）以及针对重写后服务的只读兼容性验证（`bb verify`）。
- P5：插件级 `PreToolUse` / `PostToolUse` 防护、会话摘要与 journal；破坏性操作和生产环境运行需要签名 run token。
- P6：捆绑的 demo 与 golden 仓库、端到端自测、并行运行，以及支持发现、设计、执行和 triage 的 skill/agent。
