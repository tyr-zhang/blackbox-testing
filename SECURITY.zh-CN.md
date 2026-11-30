# 安全策略

语言: [English](SECURITY.md) · [简体中文](SECURITY.zh-CN.md) · [English README](README.md)

blackbox-test 从只读的 SUT 仓库发现协议入口，并执行独立的测试项目。下面说明的是该插件实际提供的保证及其边界。

## 支持版本

只支持**最新发布版本**并为其提供安全修复；旧版本不提供 backport。`main` 上的构建是开发快照，不属于受支持的发布版本。

## 私下报告漏洞

**请勿为疑似漏洞创建公开 issue。** 公开报告可能在修复发布前暴露用户。

请通过 GitHub Security Advisories 私下报告：

<https://github.com/tyr-zhang/blackbox-testing/security/advisories/new>

报告中请包含：

- 受影响版本或 commit、Node 版本、操作系统/架构，以及环境类别（`local` / `shared-test`，绝不包含生产环境）；
- 影响说明和你认为被突破的信任边界；
- 最小复现步骤，命令和标识符使用占位符；
- 相关的脱敏 CLI 输出、`bb` 退出码和错误码。

**不要**在报告中包含真实凭证、token、`.env` 内容、SUT 源码或文档、未脱敏的报告、handoff 文件或运行日志。在修复或缓解方案协调完成之前，请保持讨论私密。非漏洞类问题请按 [SUPPORT.md](SUPPORT.md) 使用 Discussions 或 Issues。

## 响应预期

我们力争在三个工作日内确认收到私下报告，并在调查期间至少每五个工作日提供一次进展更新。具体时间取决于严重程度和可复现性；这些是目标而非保证。对于接受的报告，我们会与报告者协调修复、发布和披露。

## 插件级防护的范围

`hooks/guard.mjs` 中的 `PreToolUse` 对 `Bash` 的 argv 进行分词，只拒绝高可信度的违规操作：

| 模式 | 判定 |
| --- | --- |
| `bb run --env production` 且未同时提供 `--allow-production` 与 `--confirm` | 拒绝 |
| 没有当前有效的签名 `--token` 的 `rm -rf`、`docker compose down -v`、`DROP TABLE`、`TRUNCATE` | 拒绝 |
| 向 `config.yaml` 中 `scan.repo` 指定的仓库写入 | 拒绝 |
| `printenv`、`env \| grep TOKEN`、`cat ~/.env` 等敏感信息读取 | 拒绝 |
| `curl`/`wget`/`nc` 访问 `config.yaml` 中 `allowed_hosts` 之外的主机 | 拒绝 |
| 其他情况，包括格式错误的 hook 输入 | 不做判定（放行） |

`PostToolUse` 只发出校验提醒，从不阻塞写入；Session/Stop hook 只注入摘要和 journal 记录。由于 agent frontmatter 中的 `permissionMode`、`hooks`、`mcpServers` 会被 Claude Code 忽略，执行边界只在这些插件级 hook 中。静态 argv 检查无法证明语义安全：精心构造的 shell 函数或被允许主机上的破坏性路径可能绕过它。保持工具白名单狭窄、审查生成的 case，并让发布门禁不依赖模型。完整说明见 [docs/security.md](docs/security.md)。

## 明确不在范围内

- 与当前操作系统用户同一身份运行的恶意软件，或已控制该 OS 账户的攻击者；它们可以读取进程内存并替换二进制文件。
- 产品代码、契约或生产环境中的既有缺陷；契约演进是人为决策，本插件不会自动修复。
- 在 `-p` 模式下依赖交互式批准或 hook 摘要作为安全控制。

行为准则相关问题请使用 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 中描述的私下渠道，不要创建公开 issue。
