---
category: Changed
packages: root
---

- **Migrated the repository to the four-corpus contract**: `.mstarc` declares `decisions_dir=docs/decisions`; `docs/decisions/` carries `principles.md`, `goals.md`, `autonomy.md`, the precedents guide and three active boundary precedents; the retired `.agents/skills/{design-principles,project-goals}/` skills are deleted and `.agents/skills/project-decision/SKILL.md` is the fixed static router.
- **Updated runtime skills and docs** (`mstar-doc-corpus` plus new `references/decisions.md`, `mstar-prepare`, `mstar-wish`, `mstar-conventions`, `mstar-knowledge`, `mstar-use-cli`, `mstar-audit`, `mstar-iteration`, `document-corpus.md`, ADR, `docs/runtime-reference.md`) to reference `project-decision`, `{DECISIONS_DIR}`, `lint --type decisions` and `skill-draft promote --to`; refreshed the root `AGENTS.md` repo-skills index and bumped `verify-mstar` `sync_commit`.

<!-- CN -->
- **迁移到四语料契约**：`.mstarc` 声明 `decisions_dir=docs/decisions`；`docs/decisions/` 承载 `principles.md`、`goals.md`、`autonomy.md`、precedents 指南与三条 active 边界先例；删除已退役的 `.agents/skills/{design-principles,project-goals}/`，并以 `.agents/skills/project-decision/SKILL.md` 作为固定静态路由器。
- **更新运行时技能与文档**（`mstar-doc-corpus` 及新增 `references/decisions.md`、`mstar-prepare`、`mstar-wish`、`mstar-conventions`、`mstar-knowledge`、`mstar-use-cli`、`mstar-audit`、`mstar-iteration`、`document-corpus.md`、ADR、`docs/runtime-reference.md`）以引用 `project-decision`、`{DECISIONS_DIR}`、`lint --type decisions` 与 `skill-draft promote --to`；刷新根 `AGENTS.md` 的 repo-skills 索引并更新 `verify-mstar` 的 `sync_commit`。
