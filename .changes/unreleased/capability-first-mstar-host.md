---
category: Changed
packages: root, cli, commands, dsh, omp
---

- Replaced the 23 static per-host files under `skills/mstar-host/` with a 3-file capability-first adapter (`SKILL.md`, `references/host-quirks.md`, `references/plan-mode-bridge.md`, ~90% smaller) that relies on live tool-schema introspection plus a compact non-inferable quirks catalog.
- Migrated all external `mstar-host/references/*` pointers across `skills/`, `rules/mstar-cursor-plan-mode.mdc`, `codex/agents/*.toml`, and `docs/`, and added `docs/adr/implemented/architecture/2026-12-06-capability-first-host-adapter.md`.
- Removed instructions to invoke host Todo tools (`update_steps`, `TodoWrite`, `TodoList`, `TaskCreate`, `update_plan`, composer todos) across Morning Star skills and rules; progress is tracked in Morning Star's own `store.db`, `planboard.md`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md` (`update_steps` and `TodoWrite` remain passive `detectHost` signals only).

<!-- CN -->
- 将 `skills/mstar-host/` 下 23 份静态宿主百科精简为 3 份能力优先适配文档（`SKILL.md`、`references/host-quirks.md`、`references/plan-mode-bridge.md`，体积缩减约 90%），基于实时工具 schema 自省与不可推断陷阱清单驱动宿主适配。
- 迁移 `skills/`、`rules/mstar-cursor-plan-mode.mdc`、`codex/agents/*.toml` 与 `docs/` 中所有外部 `mstar-host/references/*` 引用，并新增架构决策记录 `docs/adr/implemented/architecture/2026-12-06-capability-first-host-adapter.md`。
- 移除 Morning Star skills 与规则中调用宿主 Todo 工具（`update_steps`、`TodoWrite`、`TodoList`、`TaskCreate`、`update_plan`、composer todos）的指令，进度统一由 Morning Star 自有 `store.db`、`planboard.md`、`{PLAN_DIR}` 与 `{SDD_DIR}/progress.md` 维护（`update_steps` 与 `TodoWrite` 仅保留作 `detectHost` 被动识别信号）。
