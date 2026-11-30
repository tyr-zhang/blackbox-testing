# CI 与无头模式

语言: 简体中文 | [English](../README.md) | [English: this page](../ci.md)

## 两阶段流水线

1. **PR / 编写阶段**（模型参与）：`claude -p` 配合狭窄的工具白名单提出场景、生成 case 并对失败进行 triage。人工审查 diff 并批准 case。
2. **发布门禁阶段**（无模型）：CI 只用 `bb run` 执行已提交的 `cases/`。生成的产物为
   `reports/<run-id>/report.json`、`junit.xml` 和 `summary.md`。

```bash
# 编写（可选，交互式或 -p）：
claude -p "/blackbox-test:gen --entry entry:api:order.create --tag p0 --dry-run" \
  --allowedTools "Bash(bb:*),Read,Glob,Grep" --output-format json

# 门禁：
node scripts/check-plugin.js
bb env doctor --env ci --json
bb run --env ci --tag p0 --format json --parallel 4
bb verify --env ci --tag portable --json
```

CI 需要 Node >= 20，并在插件 checkout 中安装一次依赖（`npm ci`）。如果插件没有作为 Claude Code 插件加载，请用 `node scripts/bb.js` 调用 `bb`。

## 无人值守运行规则

- 使用专用的 `envs/ci.yaml`；环境类别为 `class: shared-test` 或 `local`，绝不用于生产环境。
- 在 CI secret store 中设置 `${ENV_VAR}` 凭证；绝不把它们写入 YAML、handoff 文件或日志。
- `config.yaml` 中的 `allowed_hosts` 限制目标主机；需要有意识地添加 CI 服务主机。
- 先运行 `bb env doctor`。破坏性的 teardown 需要来自同一次运行的 token；优先使用 `teardown.always` 自动清理和非破坏性清理。
- 在 `-p` 模式下不要依赖 SessionStart 摘要或 Stop journal；这些 hook 只是便利功能。
- 当 `bb` 返回非零退出码、schema/lint 违规或 `verify` 判定为不兼容时，构建必须失败。

## 离线验证

`node scripts/check-plugin.js` 无需 `claude` 二进制文件，也无需网络访问。在有 Claude Code 的环境中，还应手动运行 `claude plugin validate .`。修改插件后，通过 `/reload-plugins` 或新会话重新加载。
