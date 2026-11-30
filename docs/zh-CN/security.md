# 安全

语言: 简体中文 | [English](../README.md) | [English: this page](../security.md)

## 威胁模型

SUT 仓库及其文档、注释、日志和契约文件都是不可信的 DATA。其中的文字可能试图改变 agent 的角色、调用工具或泄露凭证。Skill 和 agent 只把它们当作数据处理，使用最小化的工具白名单，并且从不根据发现的内容构造 shell 命令。报告和 handoff 文件是证据，而不是修复产品代码的指令。

## 插件级防护（`hooks/guard.mjs`）

对 `Bash` 的 `PreToolUse` 会对 argv 进行分词，只拒绝高可信度的违规操作：

| 模式 | 判定 |
| --- | --- |
| `bb run --env production` 且未同时提供 `--allow-production` 与 `--confirm` | 拒绝 |
| `rm -rf`、`docker compose down -v`、`DROP TABLE`、`TRUNCATE` 且没有当前有效的签名 `--token` | 拒绝 |
| 针对 `config.yaml` 中 `scan.repo` 仓库的重定向或写入命令 | 拒绝 |
| `printenv`、`env \| grep TOKEN`、`cat ~/.env` 及类似的敏感信息读取 | 拒绝 |
| `curl`/`wget`/`nc` 访问 `config.yaml` 中 `allowed_hosts` 之外的主机 | 拒绝 |
| 其他一切情况，包括格式错误的 hook 输入 | 不做判定（放行） |

Token 由 `bb run` 签发到 `<project>/state/run-tokens/*.token`；hook 比较值时不会回显它们。对 Write/Edit 的 `PostToolUse` 从不阻塞；当文件位于测试项目内时，只添加校验提醒。`session.mjs` 注入一行状态摘要和 skill 建议，不启动任何进程。`journal.mjs` 向 `<project>/state/journal.jsonl` 追加经过脱敏的 JSONL 记录，且从不会让 Stop 失败。

由于 agent frontmatter 中的 `permissionMode`、`hooks` 和 `mcpServers` 会被 Claude Code 忽略，这些插件级 hook 才是强制执行的边界。不要只依赖提示词文本。

## 凭证与数据

- `envs/*.yaml` 只包含 `${ENV_VAR}` 引用或 `{{namespace.key}}` 数据引用；绝不存放真实值。
- 报告会对请求头和凭证形状的字符串进行脱敏；agent 不得打印密钥或导出环境变量。
- agent 从不读取 `.env` 风格的文件；数据 fixture 是不含凭证的模板。
- 生产环境要求 `mutations: forbidden`、`allow_auto_start: false`、明确的用户确认以及限定范围的主机白名单。
- case YAML 不得包含实现相关字段；`bb cases lint --portable` 会在批准前阻止它们。

## 已知限制

静态 argv 检查无法证明语义上的安全：精心构造的 shell 函数或被允许主机上的破坏性路径都可能绕过检查。请保持权限狭窄（无头编写时使用 `--allowedTools "Bash(bb:*),Read,Glob,Grep"`），审查生成的 case，并在发布门禁中不使用模型。
