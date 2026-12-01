---
category: Changed
packages: root
---

- **Live Plan-mode instructions and current-state docs no longer treat root `status.json` as a writable execution route.** The Cursor alwaysApply rule follows the plan-mode bridge: `mstar harness scaffold` plus `mstar store init` / `mstar store upgrade`, then public plan verbs and `mstar status validate` / `mstar plan show`. The Cursor bridge related-skills line and the ZCode SessionStart clause point at the ACTIVE store summary. `CONCEPTS.md` and `docs/specs/architecture/store-authority.md` state that root `status.json`, workflow snapshots, and session envelopes are read-only migration inputs, and host path classification is the landed `packages/engine/src/host-gate-paths.ts` export.
- **Plan-mode bootstrap writes the plan document before registration.** `mirror-plan` precedes `spec-register`, because `mstar workflow register` reads that document.

<!-- CN -->
- **现行 Plan mode 指令与现状文档不再把根 `status.json` 当作可写执行路线。** Cursor alwaysApply 规则与 plan-mode bridge 一致：`mstar harness scaffold` 加 `mstar store init` / `mstar store upgrade`，之后只用公共 plan 动词以及 `mstar status validate` / `mstar plan show`。Cursor bridge 的 related-skills 行与 ZCode SessionStart 条款指向 ACTIVE store 摘要。`CONCEPTS.md` 与 `docs/specs/architecture/store-authority.md` 写明根 `status.json`、workflow snapshot 与 session envelope 是只读迁移输入，宿主路径分类来自已落地的 `packages/engine/src/host-gate-paths.ts` 导出。
- **Plan mode 引导先写 plan 文档再登记。** `mirror-plan` 位于 `spec-register` 之前，因为 `mstar workflow register` 会读取该文档。
