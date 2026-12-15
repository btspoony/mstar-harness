---
category: Changed
packages: root
---

- Renamed the maintainer routing evaluation skill to `.agents/skills/skills-routing-eval/` and replaced its 23 KB manual with a compact three-entry card covering lead (`pm` + `pm-iteration`), direct (`drt` + `/amazing-*`/`/codebase-*` packs) and coordination (`orche`) routing, corpus scoring, the `scripts/skill-eval` split, and validation/exit conditions.
- Trimmed `assets/routing-evals.json` to 30 mode-aware cases aligned to the lead/direct/coordination entries, including `pm-iteration` mode routing; QC defaults to the single `qc-specialist` seat with tri-review only as an explicit `--tri` override.
- Synchronized hard path references in `AGENTS.md`, `.markdownlint-cli2.jsonc`, `scripts/drift-lint.ts`, `scripts/drift-lint.test.ts` and `scripts/skill-eval/README.md`.

<!-- CN -->
- 将维护用路由评估 skill 重命名为 `.agents/skills/skills-routing-eval/`，并以精简的三入口卡片取代 23 KB 手册，覆盖 lead（`pm` + `pm-iteration`）、direct（`drt` + `/amazing-*`/`/codebase-*` packs）与 coordination（`orche`）路由、场景集评分、`scripts/skill-eval` 分工以及验证/退出条件。
- 将 `assets/routing-evals.json` 精简为对齐 lead/direct/coordination 入口的 30 条模式感知场景（含 `pm-iteration` 模式路由）；QC 默认单席 `qc-specialist`，三审仅在显式 `--tri` override 时出现。
- 同步更新 `AGENTS.md`、`.markdownlint-cli2.jsonc`、`scripts/drift-lint.ts`、`scripts/drift-lint.test.ts` 与 `scripts/skill-eval/README.md` 中的硬路径引用。
