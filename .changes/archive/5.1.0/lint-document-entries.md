---
category: Added
packages: root, engine, commands, cli
---

- Added two published `mstar lint` types. `--type knowledge` walks the resolved knowledge corpus (a `.mstarc` `knowledge_dir` or the documented candidate chain, never created) and validates every `**/*.md` with the knowledge schema, skipping a basename `README.md`; catalog completeness is a `store.db` query and stays out of it, and a FILE target refuses in favour of `mstar compound validate`. `--type markdown` resolves every link and heading anchor of the tracked Markdown under a named directory against the checkout's whole tracked set, reporting `lint.markdown.link-missing-target`, `link-escapes-root`, `link-invalid-encoding`, `link-unreadable`, `anchor-missing` and `anchor-unsupported-fragment`, each row carrying a 1-based `line`.
- Paragraph wrapping is opt-in: `--wrap` (off by default) adds `lint.markdown.paragraph-wrapped` for a paragraph that spans more than one physical line.
- Moved the Markdown link/anchor scanner and the paragraph-anchoring guard into `@mstar-harness/engine` (`checkMarkdownLinks`, `readTrackedMarkdown`, `checkParagraphAnchoring`), together with the seven runtime dependencies they import, so a consumer install ships them; `scripts/drift-lint.ts` keeps this repository's own generated-mirror and CHANGELOG exclusions as an adapter argument to the engine module, which itself excludes nothing.

<!-- CN -->
- 新增两个已发布的 `mstar lint` 类型。`--type knowledge` 遍历解析出的 knowledge 语料（`.mstarc` 的 `knowledge_dir` 或文档化的候选链，绝不创建），对每个 `**/*.md` 校验 knowledge schema，并跳过 basename 为 `README.md` 的文件；catalog 完整性属 `store.db` 查询，不在该类型内，FILE 目标会被拒绝并指向 `mstar compound validate`。`--type markdown` 在指定目录下把受版本控制的 Markdown 的每个链接与标题锚点对照 checkout 的完整 tracked 集合解析，报出 `lint.markdown.link-missing-target`、`link-escapes-root`、`link-invalid-encoding`、`link-unreadable`、`anchor-missing` 与 `anchor-unsupported-fragment`，每行带 1-based 的 `line`。
- 段落折行为显式 opt-in：`--wrap`（默认关闭）为跨越多个物理行的段落追加 `lint.markdown.paragraph-wrapped`。
- 把 Markdown 链接/锚点扫描器与段落锚定守卫迁入 `@mstar-harness/engine`（`checkMarkdownLinks`、`readTrackedMarkdown`、`checkParagraphAnchoring`），连同它们导入的七个运行时依赖，使消费方安装即可用；`scripts/drift-lint.ts` 仍把本仓库自己的生成镜像与 CHANGELOG 排除集作为适配器参数传给引擎模块，引擎模块自身不排除任何文件。
