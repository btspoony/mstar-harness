# Roles, iteration-level activities, and review evidence

## 角色职责

- `@project-manager`: 负责门禁判定并记录于 `Status Update` / 正文；拥有 L4 PM Acceptance（`mstar-roles/references/project-manager/acceptance.md`）；独立 QC 不变。
- 开发角色（`@frontend-dev` / `@fullstack-dev` / `@fullstack-dev-2`）: Execute 放行后实现；发现新约束先回报并请求回写 plan。

## 迭代级活动

迭代启动提供共享准备输入；各 plan 仍分别过门。PM 在迭代层面管理：

- **启动**（`mstar-iteration` Phase 1）：锁定范围、显式 branch policy（`iteration_base_branch` / `target_branch`）并产出 compass。
- **驱动**（Phase 2）：per-plan 循环（分支→实现→QC→PM Acceptance→Done→合并）、跨 plan 进度与 compass 状态同步。
- **收口**（Phase 3）：所有 plan Done 后执行 specs/ADR 提升（`mstar-doc-corpus`），标记迭代完成。

per-plan Done 是闭环终点；compound 是每个 development plan `Done` 后的交付尾义务（迭代行与独立 plan 相同）。语义权威 → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`。

> **Engine check:** run `mstar iteration next --iteration <id> [--target <branch>] [--delivery-head <ref>]` (engine `evaluatePhaseGate`) to evaluate the iteration phase-transition gate against the ACTIVE execution authority when iteration-level activities above are reached. On `fail` (gate-blocking violations), do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Plan 目录与审查证据（启用 `{PLAN_DIR}` 时）

- `InReview` 后，QC / PM Acceptance 原始报告默认落入 `{SDD_DIR}/review/`（SDD：`--pr-bot` + `risks: []` 为 0 席，无 PR bot 默认单席 `qc1` + `qc-consolidated`；具名 risk 追加 lens，dual 为显式 override；inline 单席 `qc.md`）。fix 后默认 targeted re-review。PM 将 durable gate summary 回写主 plan / store.db-backed plan 行（经公共动词），不把 raw reports 当默认 git 产物。
- **`plan done` 软着陆**：本地 QC / PM Acceptance 报告属 advisory —— 提供时如实记录元数据，缺失或 lint 不完美时写 `recovery.warnings[]` 而非拒绝，由 PR CI + `mstar-inspector` + Steering Memo 兜底；未处置的 open Steering Memo（`coordination.steering-unresolved`）仍是硬停止。
- 非阻断项与后续技术债：PM 汇总后经 `mstar plan issue-add` / `mstar issue add` 捕获到 collaboration issue store；关闭用 `mstar plan issue-close` / `mstar issue close | waive | duplicate | supersede`。契约 → `mstar-collaboration`「Issue capture」；severity → `mstar-artifacts/references/status-and-residuals.md`「Residual findings：severity」。
