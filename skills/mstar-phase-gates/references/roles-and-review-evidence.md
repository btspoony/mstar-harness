# Roles, iteration-level activities, and review evidence

## 角色职责

- `@pm`: 负责门禁判定并记录于 `Status Update` / 正文；激活时拥有 PM Acceptance（`skills/pm/references/acceptance.md`）；Direct Contract 不强制该仪式。
- 开发角色（`@frontend-dev` / `@fullstack-dev` / `@fullstack-dev-2`）: Execute 放行后实现；发现新约束先回报并请求回写 plan。

## 迭代级活动

迭代启动提供共享准备输入；各 plan 仍分别过门。PM 在迭代层面管理：

- **启动**（`mstar-iteration` Phase 1）：锁定范围、显式 branch policy（`iteration_base_branch` / `target_branch`）并产出 compass。
- **驱动**（Phase 2）：per-plan 循环（分支→实现→verifier→Strict Review-Once→（激活时）PM Acceptance→Done→合并）、跨 plan 进度与 compass 状态同步。
- **收口**（Phase 3）：所有 plan Done 后执行 specs/ADR 提升（`mstar-doc-corpus`），标记迭代完成。

per-plan Done 是闭环终点；compound 是每个 development plan `Done` 后的交付尾义务（迭代行与独立 plan 相同）。收口语义 → `mstar-artifacts/references/plan-files-and-reports.md`「Run Close Out」。

> **Transition check:** 迭代级活动到达时，迭代 transition 由 PM 按本 skill 检查清单与 `mstar-phase-gates` Red/Yellow 分类判定，不由已退役的生命周期子命令裁决：用 `mstar run status --run <id>` 读 run ledger / live Git / open Steering Memos 摘要，`mstar worktree verify --entry --run <id>` 核对入口分支与主检出 residency，`mstar pr checks --pr <n>` 核对 PR required checks 与 review bot 状态；Red 项或必要 CI 未过不得推进，修复后重核。`mstar-inspector` 与 Steering Memo 兜底。

## Plan 目录与审查证据（启用 `{PLAN_DIR}` 时）

 - 启用生命周期时，可选统一审查与已激活 PM Acceptance 原始报告落入 `{SDD_DIR}/review/`。PR bot 仓库写后本地 0 席且 PR 开启后禁止本地静态重审 bot 修复 delta；无 PR bot/离线仓库仅可选一轮 `code-reviewer`。不存在额外 plan 级静态审查席、dual seats 或 consolidated 波次。PM 将 durable summary 回写主 plan（track 状态经 `mstar run track` 更新），不把 raw reports 当默认 git 产物。
 - **Plan 收口软着陆**：可选审查 / acceptance 报告缺失或不完美写 `recovery.warnings[]`；CI + `mstar-inspector` + Steering Memo 兜底。未处置 memo（`coordination.steering-unresolved`）仍硬停。
- 非阻断项与后续技术债：PM 汇总后经 `mstar issue add` 捕获到 collaboration issue store；关闭用 `mstar issue close | waive | duplicate | supersede`。契约 → `mstar-collaboration`「Issue capture」；severity → `mstar-artifacts/references/severity-and-findings.md`「Cross-chain vocabulary」。
