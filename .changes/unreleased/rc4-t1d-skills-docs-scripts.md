---
category: Changed
packages: root
---

- Slimmed the seven oversized `mstar-*` `SKILL.md` files (`mstar-dispatch-gates`, `mstar-branch-worktree`, `mstar-iteration`, `mstar-phase-gates`, `mstar-knowledge`, `mstar-audit`, `mstar-sdd`) to under 10 KB each by moving detailed matrices and procedures into `references/`, and lowered their `scripts/skill-budgets.manifest.json` ceilings.
- Repaired unresolved script comment pointers and stale `packages/judgment` / OpenCode v1 references in `scripts/`, cleared historical knowledge-record version pins through the documented observed-environment exemption, and trimmed the active-doc rows of `scripts/version-pin-baseline.json` while preserving immutable ADR and migration-5.0 history.
- Aligned `docs/commands.md`, `docs/runtime-reference.md`, the store and collaboration authority specs, and affected `mstar-*` skill references to the 6.0 store/CLI clean cut (no file-era migration, activation, retirement or `--discard-legacy` verbs), and added a missing-file check for version-pin baseline rows.

<!-- CN -->
- 将七个超大的 `mstar-*` `SKILL.md`（`mstar-dispatch-gates`、`mstar-branch-worktree`、`mstar-iteration`、`mstar-phase-gates`、`mstar-knowledge`、`mstar-audit`、`mstar-sdd`）通过把详细矩阵与流程移入 `references/` 压缩到每个 10 KB 以下，并同步降低 `scripts/skill-budgets.manifest.json` 中对应上限。
- 修复 `scripts/` 中未解析的注释指针及过时的 `packages/judgment` / OpenCode v1 引用，通过既有的 observed-environment 豁免清理历史知识记录中的版本钉住，并在保留不可变 ADR 与 migration-5.0 历史的同时缩减 `scripts/version-pin-baseline.json` 中的活跃文档行。
- 将 `docs/commands.md`、`docs/runtime-reference.md`、store/collaboration authority specs 及相关 `mstar-*` skill references 对齐到 6.0 store/CLI clean cut（移除 file-era migration、activation、retirement 与 `--discard-legacy` 动词），并增加 version-pin baseline 行的缺失文件检查。
