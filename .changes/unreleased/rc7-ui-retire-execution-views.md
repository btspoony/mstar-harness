---
category: Removed
packages: root, engine, commands, cli, dsh
---

- Retired all 6 execution screens (`Runtime`, `Workflows`, `WorkflowDetail`, `Iterations`, `IterationDetail`, `Focus`), their view-models, exports, and locale keys from `@mstar-harness/ui`.
- Removed the false execution-projection freshness warning banner from `Overview`.
- Simplified standalone `mstar dashboard` and the DSH panel to 3 collaboration tabs (`Overview`, `Issues`, `Milestones`), normalizing retired URL hashes cleanly to `#overview` and retiring `/api/runtime`, `/api/workflows`, `/api/iterations`, and their detail routes.
- Pared engine `DashboardView` to `overview`, `issues`, `issue-detail`, `issue-flow`, and `milestones` with zero execution-store dependency (removing dead `gateStepOf`, `Leases.worktreePath` projection, and compass calendar projections).
- Synchronized `packages/ui/design-system/prototype.html`, `packages/ui/design-system/snapshot.json`, `DESIGN.md`, and `packages/ui/scripts/responsive-sweep.sh` to the 3-tab collaboration-only baseline.

<!-- CN -->
- 从 `@mstar-harness/ui` 退役全部 6 个执行态视图（`Runtime`、`Workflows`、`WorkflowDetail`、`Iterations`、`IterationDetail`、`Focus`）、对应 view-model、导出与语言包键。
- 移除 `Overview` 上失真的执行投影新鲜度警告横幅。
- 将独立 `mstar dashboard` 与 DSH 面板精简为 3 个协作标签页（`Overview`、`Issues`、`Milestones`），退役的 URL hash 统一规范化回 `#overview`，并移除 `/api/runtime`、`/api/workflows`、`/api/iterations` 及其详情路由。
- 将 engine `DashboardView` 精简为 `overview`、`issues`、`issue-detail`、`issue-flow` 与 `milestones`，解除对执行存储的依赖（移除废弃的 `gateStepOf`、`Leases.worktreePath` 投影及罗盘日历投影）。
- 同步更新 `packages/ui/design-system/prototype.html`、`packages/ui/design-system/snapshot.json`、`DESIGN.md` 与 `packages/ui/scripts/responsive-sweep.sh` 至 3 标签页纯协作基线。
