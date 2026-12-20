---
name: mstar-iteration
description: "Iteration lifecycle semantics — direction lock, autonomous execution with stacked layer PRs, iteration-close, whole-chain proof and Workflow Close Out — entered through the `pm-iteration` skill."
---

# mstar-iteration（迭代管理）

## Load order

Read `mstar-harness-core` first. Load only the current phase: paths → `mstar-conventions`; gates → `mstar-phase-gates`; implement → `mstar-sdd` + `mstar-dispatch-gates`; QC → `mstar-review-qc`; Git/worktree → `mstar-branch-worktree`; roadmap/milestone → `mstar-collaboration`; compound → `mstar-knowledge`; Phase 1 invoke preflight → `references/command-shared-invariants.md`.

Phase detail follows the **Phase route map**; never preload every phase reference.

## Authority

- The primary coordinator owns all iteration rows and dispatches leaf tasks.
- `iteration run` / `plan run` **auto-bind** the caller's session and **auto-prepare** safe plan rows: no mandatory separate `workflow resume` → `plan prepare` → `direction-lock` pre-steps. Row configuration stays revisable; `plan progress` is optional unless state changes; direct progression/`complete` are supported.
- `plan done` soft-lands Yellow gates (advisory QC / PM Acceptance reports, plan-quality lints, compass header mismatches) as `recovery.warnings[]`; only unresolved open Steering Memos and safety/merge/store-integrity boundaries hard-stop (`mstar-phase-gates` § Decision Rules). `pm-iteration` takes free-text intent, never command flags, and never broadens scope silently.

## Phase route map（唯一路由表 — 按当前动作加载）

| 当前动作 | 必读 detail（按需加载，勿通读） |
|---------|--------------------------------|
| **start** (new iteration / reopen direction lock) | **`mstar-prepare`** with **`references/phase-1-prepare.md`** (§1.1–§1.6: context → direction → §1.2.5 prototype → formal compass/plans/specs → registration with auto-bind/auto-prepare → selected Review & Edit). Interactive requires current-design HTML confirmation; explicit autonomous opt-in retains a reasoned prototype disposition. |
| **execute / resume**（推进或恢复 per-plan 循环） | **`references/phase-2-worktree-lease.md`**（§2.0 五道闸、§2.1–§2.5 loop/dispatch、delivery worktree checklist）；execute 期可按层发布；全部 row `Done` 但仍有未发布 reviewed range 时，先按 §2.0「Resume with every row Done」做 delivery-only 恢复再 close |
| **close**（全部 plan Done 后收口迭代） | **`references/phase-3-iteration-close.md`**（§3.0–§3.5：entry checklist、specs/ADR promotion、roadmap、完成标记、exit checklist + commit） |
| **PR delivery**（每层 PR 的发布、push cadence、review 面、merge-ready、merge 授权与核实） | **`mstar-roles/references/project-manager/pr-delivery.md`**（`## Publish the PR`、`## Push cadence`、`## Merge-ready checklist`、`## Merge authorization`、`## Unresolved conversation gate`） |
| **stack**（层级切分与命名、tracker、landing/propagation、整链证明） | **`references/pr-stack.md`**（`iteration-stack/<workflow-id>/sNN` 命名、sizing、opening、tracking、landing、propagation、compass `PR stack` 记录与整链证明） |
| **Workflow Close Out**（整链证明后关闭 lifecycle） | **`mstar-roles/references/project-manager/workflow-close.md`**（Entry → Terminal write → Unregister → Projection reconciliation → Cleanup handoff：`mstar worktree cleanup`，dry-run 默认，`--apply` 才变更） |
| **PR helper discovery**（仅 entry 层按需） | **`references/pr-helper-discovery.md`**（babysit / greploop 发现） |

一次只加载当前 route 一行；phase 切换按 **Phase transition gates** 走。

## Phase transition gates（HARD — 防跳步）

| 边界 | 门禁 / 必须 / 禁止（细则 → `references/phase-transition-gates.md`） |
|------|-------------------------------------------------------------------|
| **→ Phase 2** | §2.0 五道闸全过；继续 Autonomous Execute；不把 lifecycle 分支切到主 checkout |
| **→ Phase 3** | 全部 plan `Done` 且 pending publication 对账；`## PR stack` 容忍 `Plan` / `Accountable plan` 表头，缺失本地 layer ref 仅警告；按 `references/phase-3-iteration-close.md` §3.0→§3.5 在 delivery worktree 收口 |
| **close → delivery chain** | 仅约束 close-delta layer（§3.5 exit checklist + `status: completed` + `end_date`）；逐层按 `mstar-roles/references/project-manager/pr-delivery.md` |
| **→ Workflow Close Out** | 整链证明已记录（compass `PR stack` + final accepted content 在 `branch.target`）；本地 squash 合并导致本地证明不匹配时软着陆为 `recovery.warnings[]`（`delivery.merge-unverified-locally`，记目标分支与观察到的 HEAD SHA）；按 `mstar-roles/references/project-manager/workflow-close.md` 执行 |
| **→ 迭代交付完成** | Workflow Close Out 完成（workflow `completed` + `ended_at`、DB 根 register 注销、投影一致） |
| **start → delivery worktree** | §1.2.5 prototype checkpoint + §1.6 Review & Edit + `pr_merge_policy` + `status: locked` |

## 2.6 Continuous execution + push 纪律（execute → whole-chain close 通用 SSOT）

execute 全程不做例行 yes/no check-in；autonomous stop point 是每层「Merge authorization」之后的 merge；下一条必须是 dispatch 或下一 gate 动作；未知先读 `mstar-*`，仅 `Blocked` / secrets / 不可逆范围缺口 / branch metadata 缺失 / 多轮无法 merge-ready 才升级用户；本地可提前修，禁止在该 PR 的 CI / AI review 波次未结束时 push。完整 STOP 清单、allow-residual / zero-residual 与 dispatch channel 规则 → **`references/continuous-execution-and-push.md`**；共享 preflight → **`references/command-shared-invariants.md`**。

## Decision Rules

**关键定位**（完整图与说明 → **`references/lifecycle-overview.md`**）：一次迭代 = 一条有序 PR 链；PR delivery 与执行并行；开 layer PR 或 merge-ready ≠ 迭代交付完成；iteration-close 只在 delivery worktree 的 `delivery.head_ref` 收口 specs/ADR；`delivered` 投影只在整链证明后由 Workflow Close Out 写入；close 后终态行由 promotion 前置校验的 `mstar workflow cleanup` 删除（不替代物理 cleanup）。

**NOT to do**：不要把开 layer PR / 单层 merge-ready / 单层 merge 当作迭代交付完成或生命周期终点；不要在缺「Merge authorization」时 merge；未解决的 review thread 须先清零或逐条 waive；不要在 delivery worktree 或主 checkout 上直接编辑产品代码；不要缺 `iteration_base_branch` / `target_branch` 时默认 `main`/`master`；不要在 plan Done 后跳过 compound disposition。完整清单 → **`references/iteration-not-to-do.md`**。

## 产物存储位置

**SSOT**: `mstar-conventions/references/artifact-storage-paths.md`. Iteration package → `{ITERATION_DIR}/<iteration-id>/`: `prototypes/` is retained design context created before formal `delivery-compass.md`, `guides/` and `specs/`; optional package/root README prose.

迭代 compass 模板 → `references/iteration-compass-template.md`。

## Workflow

lifecycle 总览见 **`references/lifecycle-overview.md`**。执行时按 **Phase route map** 选当前动作的一行 detail：`start`（范围 + compass + §1.6 Review & Edit 链）→ `Autonomous Execute`（五道闸 → §2.4 per-plan 循环：分支 → 实现 → QC → PM Acceptance → 串行 merge → Done → compound；其间按层发布 PR、跟踪并落地 ready prefix）→ `iteration-close`（§3.1–§3.5 specs/ADR promotion）→ `whole-chain proof`（`references/pr-stack.md`）→ `Workflow Close Out`（Terminal write → Unregister → Projection reconciliation → Cleanup handoff）。每波用 §2.1 Progress tracking 设护栏防范围漂移；action 切换以 **Phase transition gates** 为准。

## Evidence

迭代交付完成 = 整链证明（compass `PR stack` 逐项 merge 证据 + final accepted content 在 `branch.target`）**且 Workflow Close Out 完成**（workflow `completed` + `ended_at`、根 register 注销、投影一致；`workflow-close.md`）。Phase 3 完成标志 = compass frontmatter `status: completed` + `end_date`（§3.4）+ §3.5 exit checklist。close 证据保留在 compass / plans / specs；执行 metadata 在 store.db，文档本身在 Git，不要求单独迭代审查报告。

## References

- Open **`references/lifecycle-overview.md`** when orienting on the lifecycle diagram and PR delivery / stack / close positioning.
- Open **`references/phase-transition-gates.md`** when crossing a phase boundary, checking the gates table, `mstar iteration next`, or per-plan/branch state SSOT.
- Open **`references/continuous-execution-and-push.md`** when checking the execution STOP list or push cadence in a PR wave.
- Open **`references/iteration-not-to-do.md`** when reviewing iteration-level traps and forbidden shortcuts.
- Open **`references/phase-1-prepare.md`** when running start / Review & Edit.
- Open **`references/phase-2-worktree-lease.md`** when entering execute / lease.
- Open **`references/phase-3-iteration-close.md`** when running iteration-close.
- Open **`references/pr-stack.md`** when splitting/stacking layer PRs, tracking, landing/propagation, or whole-chain proof; **`references/pr-helper-discovery.md`** when discovering PR helpers at entry.
- Open **`references/autonomous-direction-lock.md`** when running §1.2 autonomous direction lock; **`references/iteration-artifact-boundaries.md`** for Phase 1 package/knowledge boundaries; **`references/iteration-corpus-hygiene.md`** for §1.6 specs hygiene; **`references/command-shared-invariants.md`** for entry-shared invariants/preflight.
- Open **`mstar-knowledge`** when capturing knowledge after a plan `Done`; **`mstar-roles/references/_shared/leaf-executor-core.md`** when checking shared anti-recursion red lines.
