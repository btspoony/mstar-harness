---
name: mstar-iteration
description: "Iteration lifecycle semantics — direction lock, autonomous execution with stacked layer PRs, iteration-close, whole-chain proof and Workflow Close Out — entered through the `pm-iteration` skill."
---

# mstar-iteration（迭代管理）

## Load order

Read `mstar-harness-core` first. Load only the current phase topic: paths → `mstar-conventions`; gates → `mstar-phase-gates`; implement → `mstar-sdd` + `mstar-dispatch-gates`; review → `mstar-audit` (Strict Review-Once); Git/worktree → `mstar-branch-worktree`; roadmap → `mstar-collaboration`; compound → `mstar-knowledge`; preflight → `references/command-shared-invariants.md`.

## Authority

- Primary coordinator owns all iteration rows and dispatches leaf tasks.
- `iteration run` / `plan run` auto-bind the session and auto-prepare safe rows (revisable; `plan progress` optional).
- `plan done` soft-lands Yellow gates as `recovery.warnings[]`; only open Steering Memos, safety/merge/store-integrity boundaries, unresolved blocking findings (`coordination.findings-open`), and scope mismatch (`coordination.scope-mismatch`) hard-stop (`mstar-phase-gates`).

## Phase route map

| 动作 | 必读 detail（一次一行） |
|------|------------------------|
| **start** | `mstar-prepare` + `references/phase-1-prepare.md`（§1.1–§1.6） |
| **execute / resume** | `references/phase-2-worktree-lease.md`（§2.0 五道闸、§2.1–§2.5、delivery-only 恢复） |
| **close** | `references/phase-3-iteration-close.md`（§3.0–§3.5 specs/ADR promotion） |
| **PR delivery**（PR / merge-ready） | `mstar-delivery/references/pr-delivery.md` |
| **stack** | `references/pr-stack.md`（layer PR、tracker、整链证明） |
| **Workflow Close Out** | `mstar-artifacts/references/workflow-close.md` |
| **PR helper** | `references/pr-helper-discovery.md` |

## Phase transition gates（HARD — 防跳步）

| 边界 | 门禁（细则 → `references/phase-transition-gates.md`） |
|------|------------------------------------------------------|
| **→ Phase 2** | §2.0 五道闸全过；不把 lifecycle 分支切到主 checkout |
| **→ Phase 3** | 全部 plan `Done` 且 pending publication 对账 |
| **close → delivery chain** | close-delta layer（§3.5 + `status: completed` + `end_date`）按 `mstar-delivery/references/pr-delivery.md` 交付 |
| **→ Workflow Close Out** | 整链证明已记录（squash 无法本地验时软着陆 `delivery.merge-unverified-locally`） |
| **→ 迭代交付完成** | Workflow Close Out 完成（`completed` + `ended_at`、注销、投影一致） |
| **start → delivery worktree** | §1.2.5 prototype checkpoint + §1.6 Review & Edit + `pr_merge_policy` + `status: locked` |

## 2.6 Continuous execution + push 纪律（execute → whole-chain close 通用 SSOT）

execute → close 全程连续编排，不做例行 yes/no check-in；仅合法 STOP 升级用户。CI/AI review 波次未结束时不 push。细则 → `references/continuous-execution-and-push.md`；共享 preflight → `references/command-shared-invariants.md`。

## Decision Rules

- 一次迭代 = 一条有序 PR 链；开 PR 或单层 merge ≠ 迭代交付完成；`delivered` 投影仅由 Workflow Close Out 在整链证明后写入。
- 不缺「Merge authorization」时 merge；不跳过 thread 清零/waive 或 plan Done 后 compound；不在 delivery worktree/主 checkout 改产品代码。完整清单 → `references/iteration-not-to-do.md`；总览 → `references/lifecycle-overview.md`。

## 产物存储位置

SSOT → `mstar-conventions/references/artifact-storage-paths.md`（`{ITERATION_DIR}/<iteration-id>/`）。Compass 模板 → `references/iteration-compass-template.md`。

## Workflow

`start` → `Autonomous Execute`（分支 → 实现 → QC → PM Acceptance → merge → Done → compound；并行发 layer PR）→ `iteration-close` → 整链证明 → `Workflow Close Out`。

## Evidence

交付完成 = 整链证明（compass `PR stack` + final accepted content 在 `branch.target`）且 Workflow Close Out 完成；Phase 3 完成 = `status: completed` + `end_date` + §3.5 全 `[x]`。

## References

- Open `references/lifecycle-overview.md` when orienting on the lifecycle diagram
- Open `references/phase-transition-gates.md` when crossing phase boundaries or running `mstar iteration next`
- Open `references/continuous-execution-and-push.md` when checking the STOP list or PR wave push cadence
- Open `references/iteration-not-to-do.md` when reviewing iteration-level forbidden shortcuts
- Open `references/phase-1-prepare.md` when running Phase 1 start / Review & Edit
- Open `references/phase-2-worktree-lease.md` when entering Phase 2 execute / lease
- Open `references/phase-3-iteration-close.md` when running Phase 3 iteration-close
- Open `references/pr-stack.md` when splitting layer PRs, tracking or recording whole-chain proof
- Open `references/pr-helper-discovery.md` when discovering PR helpers at entry
- Open `references/autonomous-direction-lock.md` when running §1.2 autonomous direction lock
- Open `references/iteration-artifact-boundaries.md` when checking Phase 1 package/knowledge boundaries
- Open `references/iteration-corpus-hygiene.md` when checking §1.6 specs hygiene
- Open `references/command-shared-invariants.md` when checking entry-shared invariants or preflight
- Open `mstar-knowledge` when capturing knowledge after `Done`; `mstar-roles/references/_shared/leaf-executor-core.md` when checking shared anti-recursion red lines
