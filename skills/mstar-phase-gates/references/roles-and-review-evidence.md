# Roles, iteration-level activities, and review evidence

## 角色职责

- `@project-manager`
  - 负责门禁判定与 Assignment front matter 中的 `phase_gate_checklist`。
  - 在 `Status Update` 汇报当前 gate 状态。
- 开发角色（`@frontend-dev` / `@fullstack-dev` / `@fullstack-dev-2`）
  - 仅在 Execute gate 放行后开始实现。
  - 发现新约束时先回报并请求回写 plan。
- `project-manager` owns L4 PM Acceptance for every route → `mstar-roles/references/project-manager/acceptance.md`; independent QC remains unchanged.

## 迭代级活动

迭代启动提供共享准备输入；各 plan 仍分别过门。以下活动只由 PM 在**迭代层面**管理：

- **迭代启动**（`mstar-iteration` § Phase 1）：锁定迭代范围、**显式 branch policy**（`iteration_base_branch` / `target_branch`）、产出 compass。
- **迭代驱动**（`mstar-iteration` § Phase 2 Autonomous Execute）：per-plan 派发循环（分支→实现→QC→**PM Acceptance**→Done→合并），跨 plan 进度追踪，更新 compass 中各 plan 状态。
- **迭代收口**（`mstar-iteration` § Phase 3 iteration-close）：迭代内所有 plan Done 后，执行 specs/ADR 语料提升（**`mstar-doc-corpus`** 契约），标记迭代完成。

per-plan Done 是 per-plan 的闭环终点；compound 是每个 **development plan** `Done` 后的交付尾义务（迭代行与独立 plan 相同），不影响该判定。迭代收口只做 specs/ADR 提升；语义权威 → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`。

> **Engine check:** run `mstar iteration next --workflow <id> --compass <delivery-compass.md>` (engine `evaluatePhaseGate`) to evaluate the iteration phase-transition gate (the execute-to-close transition) against the ACTIVE execution authority when iteration-level activities above are reached — per-plan Prepare/Execute gate judgment stays prompt. On `fail` (gate-blocking violations), do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Plan 目录与审查证据（启用 `{PLAN_DIR}` 时）

- 进入 `InReview` 后，QC/PM Acceptance 原始过程报告默认落入 `{SDD_DIR}/review/`（**SDD 默认单席** `qc1` + 必需的 `qc-consolidated`；具名 risk 追加 lens 席位，tri 为显式 override；**inline** 单席 `qc.md`）。**fix 后默认 targeted re-review**。SDD per-task review 仅在选中时于 implement 波次内完成（`mstar-sdd` task reviewer）。PM 将 durable gate summary 回写主 plan / store.db-backed plan 行（经 `mstar plan progress` 等公共动词），而不是把 raw reports 作为默认 git 产物。
- 非阻断项与后续技术债：PM 汇总后经 `mstar plan issue-add`（计划内）/ `mstar issue add` 捕获到仓库 collaboration issue store；关闭用 `mstar plan issue-close` / `mstar issue close | waive | duplicate | supersede`。project register 仅迁移历史，不是写入目标。捕获契约 → **`mstar-collaboration`「Issue capture」**；severity 词表 → **`mstar-artifacts/references/status-and-residuals.md`**「Residual findings：severity」。
