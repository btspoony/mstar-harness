---
category: Added
packages: root, engine
---

- Seeded a plugin-free **`corpus-discovery` retrieval skill**: scaffolding now writes `.agents/skills/corpus-discovery/SKILL.md` at the repository's main worktree root through `writeIfAbsent`, so a repository with no Morning Star installation still tells a coding agent how to locate and apply its knowledge, specs, ADR and `CONCEPTS.md` material with plain file and Git reads. The body is static, `.mstarc`-aware, bounded at 40–60 lines and under 2.5 KB, and retrieval-only — no CLI, store or plugin dependency, no authoring schema or template.
- Documented the seeded read-side contract, its non-authoring boundary and its evidence-bounded host support in `docs/specs/architecture/document-corpus.md`, and taught the `mstar-knowledge` Capture Discoverability step to treat the seeded skill as the plugin-free discovery path while root instruction-file edits keep requiring consent.

<!-- CN -->
- 新增**不依赖插件的 `corpus-discovery` 检索技能**：scaffold 现在通过 `writeIfAbsent` 在仓库主 worktree 根写入 `.agents/skills/corpus-discovery/SKILL.md`，因此没有安装 Morning Star 的仓库也能让编码 agent 用纯文件与 Git 读取定位并应用其 knowledge、specs、ADR 与 `CONCEPTS.md` 内容。正文为静态文本、识别 `.mstarc`、限制在 40–60 行且小于 2.5 KB，并且只做检索——不依赖 CLI、store 或插件，也不复制任何书写 schema 或模板。
- 在 `docs/specs/architecture/document-corpus.md` 记录该 seeded 读侧契约、非书写边界与证据有界的宿主支持，并让 `mstar-knowledge` Capture 的 Discoverability 步骤把 seeded 技能视为免插件的发现路径，同时 root 指令文件编辑仍需用户同意。
