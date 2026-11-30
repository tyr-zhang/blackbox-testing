# 黑盒测试工程

语言: 简体中文 | [English](README.md)

本目录是**独立黑盒测试工程**的模板。`bb init --project <dir> --service <name>` 会把它复制到 `<dir>`；后续所有工作都发生在生成的工程中。SUT（被测系统）仓库是只读输入：绝不写入 SUT，绝不手动启动其服务，绝不使用 curl 或其他客户端直接调用它。

## 生成工程的布局

```
<project>/
├── config.yaml                 服务、契约版本、scan.repo 指针、allowed_hosts
├── catalog/
│   ├── entries.yaml             协议级 entry ID 及其契约版本
│   └── contracts/               供生成使用的公开契约快照
├── cases/
│   ├── api/                     生成的 HTTP/gRPC/GraphQL/WebSocket case
│   ├── msg/                     生成的消息/定时任务/CLI case
│   └── meta.yaml                case 元数据
├── envs/
│   ├── local.yaml               本地测试环境定义
│   └── ci.yaml                  shared-test/CI 环境定义
├── evidence/entry-evidence.yaml 可重建的源码位置、图节点、commit（case 不使用）
├── data/seed-basic.yaml         带占位符的可复用数据 fixtures
├── drivers/                     工程级协议 driver，仅在批准后添加
├── state/                       派生索引与短期运行令牌（gitignore，可重建）
├── reports/<run-id>/            运行报告、摘要、JUnit XML 与脱敏产物（gitignore）
└── .handoff/                    agent 中间 JSON 载荷（gitignore，可重新生成）
```

`config.yaml` 标识服务及其契约版本；`scan.repo` 只是只读扫描时指向 SUT 的指针，不是存放测试资产的位置。`envs/<name>.yaml` 决定目标、变量、fixtures、并发度和变更策略。case 绝不硬编码地址，密钥只在运行时作为 `${ENV_VAR}` 引用解析。生产环境必须设置 `mutations: forbidden` 和 `allow_auto_start: false`，并要求明确确认。

## 可移植性契约

case 只能依赖协议事实：方法与路径、主题 + 事件类型、字段名、公开只读观察点、`catalog/contracts/` 快照、环境变量、数据 fixtures 和 `depends_on_contract`。它不得依赖源码路径、类/函数名、框架名称、图节点 ID、commit、行号、内部表/RPC 或对 SUT 的 import。`bb cases validate` 检查 schema；`bb cases lint --portable` 强制执行可移植性契约。Entry ID 是协议身份 —— 源码位置只属于 `evidence/`，删除 `evidence/` 不得导致 case 失效。

## 在哪里运行 `bb` 命令

插件启用时，`bin/bb` 位于 Bash PATH 中。请在生成的工程根目录下运行命令，或者从其他目录使用全局标志 `--project <dir>` / `-p`。典型顺序如下：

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

agent 绝不直接调用服务：`runner-operator` 只调用 `bb run`，中间结果通过 `.handoff/` JSON 文件或保存的报告传递。切勿把密钥值写入 YAML、handoff 文件、日志或对话中。
