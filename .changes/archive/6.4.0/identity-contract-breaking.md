---
category: Breaking
packages: root, engine, cli
---

- **Entry inventory `Closure` token rename (`packages/engine/src/domains/lint/task-packs.ts`):** non-pack Layer 0 thin entries (`orche`, `mgr`, `pm`, `pm-iteration`) now use the `Closure` column value `layer0` instead of `lead`; `lead` is no longer an accepted `Closure` value and fails with `taskpack.inventory.malformed`. Upgrade: change the `Closure` column from `lead` to `layer0` for Layer 0 rows in `entry-inventory.md` (these rows still declare no `Closure:` line; the `Mode` column is unchanged).
- **CLI `ALL_ROLES` no longer includes the `orchestrator` overlay (`packages/cli/src/constants.ts`):** `ALL_ROLES` is now `[...CANONICAL_ROLE_IDS]` (the 12 canonical leaf roles only) and the OpenCode primary overlay key is exported separately as `ORCHESTRATOR_OVERLAY_KEY` (`"orchestrator"`). Upgrade: import `ORCHESTRATOR_OVERLAY_KEY` (or write the `"orchestrator"` overlay key explicitly) wherever you previously relied on `ALL_ROLES` containing `"orchestrator"`, and iterate `ALL_ROLES` only for leaf roles.

<!-- CN -->
- **入口清单 `Closure` 标识更名（`packages/engine/src/domains/lint/task-packs.ts`）：** 非 pack 的 Layer 0 薄入口（`orche`、`mgr`、`pm`、`pm-iteration`）的 `Closure` 列值由 `lead` 改为 `layer0`；`lead` 不再是合法 `Closure` 值，会报 `taskpack.inventory.malformed`。升级指引：将 `entry-inventory.md` 中 Layer 0 行的 `Closure` 列由 `lead` 改为 `layer0`（这些行仍不声明 `Closure:` 行；`Mode` 列不变）。
- **CLI `ALL_ROLES` 不再包含 `orchestrator` overlay（`packages/cli/src/constants.ts`）：** `ALL_ROLES` 现为 `[...CANONICAL_ROLE_IDS]`（仅 12 个规范叶角色），OpenCode primary overlay 键单独导出为 `ORCHESTRATOR_OVERLAY_KEY`（`"orchestrator"`）。升级指引：原先依赖 `ALL_ROLES` 包含 `"orchestrator"` 来读取 overlay 键的位置，改为导入 `ORCHESTRATOR_OVERLAY_KEY`（或显式写 `"orchestrator"` overlay 键）；仅将 `ALL_ROLES` 用于遍历叶角色。
