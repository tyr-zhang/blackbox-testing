# 贡献指南

语言: [English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md) · [English README](README.md)

感谢你帮助改进 blackbox-test。本插件的契约是：case 保持可移植且与实现无关；只有独立的测试项目会被写入；任何密钥或 SUT 数据都不会泄漏到生成的产物中。请让每一项改动都遵守这些边界。

## 开发环境

- **Node 20 或更高版本**（`package.json` 中的 `engines.node` 为 `>=20`）。
- 使用 lockfile 安装依赖并运行检查：

  ```bash
  npm ci
  npm test                # node --test tests/*.test.js
  npm run test:e2e        # 对捆绑的 demo service 运行自测
  npm run validate:plugin # 离线检查 manifest/frontmatter/hook/schema
  ```

- 如果有 `claude` 二进制文件，还请手动运行 `claude plugin validate --strict`（例如
  `claude plugin validate . --strict`），然后用 `/reload-plugins` 或新会话重新加载插件组件。
  `node scripts/check-plugin.js` 是离线替代方案。
- 不要针对真实 SUT 或生产环境运行测试。SUT 仓库是只读的；写入只允许发生在生成的测试项目
  （`<project>/`）中。不要提交凭证、`.env` 文件、token、运行 journal 或未脱敏的报告；粘贴示例输出到 commit message 或 PR 之前请先脱敏。

## 提交 PR 前的检查

| 命令 | 覆盖范围 |
| --- | --- |
| `npm test` | 单元与集成测试，包括 i18n 和文档配对检查。 |
| `npm run test:e2e` | 使用捆绑 fixture 的端到端自测。 |
| `npm run validate:plugin` | 插件布局、frontmatter、hook、脚本与 schema。 |
| `claude plugin validate --strict` | 可选，手动执行 Claude Code 插件校验。 |

请说明本地未能验证的平台或命令。保持 PR 聚焦；在可行时把行为改动与纯翻译改动分开。

## 参与翻译

英语是规范源语言，简体中文（`zh-CN`）是翻译后的语言。面向机器的数据——JSON key、enum 值、命令与标志名、schema、退出码、handoff 载荷和 case YAML——**一律不翻译**。

1. 面向人的文本位于 `scripts/lib/i18n/locales/en.json` 和 `scripts/lib/i18n/locales/zh-CN.json`。
   `en.json` 中的每个 key 必须在 `zh-CN.json` 中有完全相同的 key，反之亦然；`tests/i18n.test.js`
   会比较两个 catalog。修改英文措辞会生成新的 key，因此必须同时更新两个 catalog。
2. 精确保留 `{name}` 等占位符，以及原文中的反引号命令、路径、环境变量和字面值。
3. 修改面向贡献者的文档时，保持每组双语文档（`README.md` / `README.zh-CN.md`、根目录治理文档、
   `docs/*.md` / `docs/zh-CN/*.md`）同步，并保留双向语言链接。
4. 任何翻译改动后都运行 `node --test tests/i18n.test.js tests/docs-i18n.test.js` 和 `npm test`。
   新增 key 或新文档时请添加或更新测试。

## 安全相关改动

对 `hooks/guard.mjs`、执行流程、报告脱敏、凭证或可移植性门禁的改动都属于安全相关改动。请勿削弱拒绝规则、为敏感信息读取或 SUT 写入添加绕过，也不要翻译面向机器的 token。发现的漏洞请按
[SECURITY.md](SECURITY.md) 私下报告，绝不要创建公开 issue。

## PR 检查清单

- [ ] `npm ci`、`npm test`、`npm run test:e2e` 和 `npm run validate:plugin` 均通过。
- [ ] 有 `claude` 二进制文件时运行了可选的 `claude plugin validate --strict`。
- [ ] 翻译 catalog 的 key 一致，双语文档同步更新。
- [ ] 不包含密钥、SUT 写入、真实客户数据或未脱敏的报告。
- [ ] PR 说明了问题、行为变化、测试方式和后续工作。
