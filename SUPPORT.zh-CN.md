# 支持

语言: [English](SUPPORT.md) · [简体中文](SUPPORT.zh-CN.md) · [English README](README.md)

感谢使用 blackbox-test。本项目以尽力而为的方式维护，请先搜索已有讨论，并保持问题聚焦、可复现。

## 提问渠道

- **问题、使用帮助与想法：** [GitHub Discussions](https://github.com/tyr-zhang/blackbox-testing/discussions)。
- **Bug 报告与具体功能请求：** [GitHub Issues](https://github.com/tyr-zhang/blackbox-testing/issues)。请先检查是否重复。
- **疑似漏洞：** **不要**使用 Discussions 或公开 Issues。请按 [SECURITY.md](SECURITY.md) 通过 GitHub Security Advisories 私下报告。
- **行为准则相关问题：** 使用 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 中的私下渠道。

## 报告时应提供的信息

提交 bug 报告时请提供：

1. `bb --version` 输出、Node 版本，以及安装或加载插件的方式。
2. 操作系统与架构，以及环境类别（`local` 或 `shared-test`——绝不使用生产环境）。相关的 `envs/*.yaml` 配置中 `${ENV_VAR}` 的值请保留为占位符。
3. 你执行的具体命令和复现步骤，其中 SUT 路径、标识符和敏感值均替换为占位符。**不要粘贴凭证、token、`.env` 内容、SUT 源码或未脱敏的报告。**
4. 相关的脱敏 CLI 输出（优先使用 `--format json`）以及 `bb` 退出码；可以省略不愿分享的内容。
5. 预期行为与实际行为，包括 `bb cases lint --portable` 或 `bb verify` 的判定结果。
6. 如果已生成报告，请提供 `reports/<run-id>/` 下经过脱敏的片段。

对于使用问题，请描述你想完成的任务（例如用 `/blackbox-test:gen` 编写 case、在 CI 中运行发布门禁，或用 `--locale` 选择语言），并只包含非敏感信息。

## 响应预期

Issues 和 Discussions 以尽力而为的方式答复，没有保证的响应时间。请留出几天等待回复，并请将新增诊断信息补充到已有讨论中，而不是重复开帖。安全报告按 [SECURITY.md](SECURITY.md) 中的预期单独处理。
