---
name: mstar-sdd
description: "Subagent-driven development (SDD): file handoff, per-task implementer, selected task review (L2), progress ledger, review package for plan QC (L3), fresh or sticky session. Read under execution_mode: sdd."
---

## Load order

Read `mstar-harness-core` + `mstar-dispatch-gates` first on a `lead` startup or a `standard`-preset load; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol and uses `mstar-conventions` for paths and `mstar-review-qc` for plan QC.

<SUBAGENT-STOP>
If you were dispatched as an SDD implementer or task reviewer, skip PM orchestration sections. Follow your dispatch prompt only.
</SUBAGENT-STOP>

## When to use

- Plan locked; tasks mostly independent; PM orchestrates in-session
- Assignment has **`execution_mode: sdd`**
- **Not** for hotfix inline work (`execution_mode: inline`) or leaf self-dispatch

## Core principle

**Default:** fresh implementer per ready task; one plan QC pass over the **integrated deliverable** and directly affected interfaces. A task-scoped review is selected by a declared handoff or protected risk (`mstar review seats`). Execution scope → **`mstar-harness-core`** § 定向执行与验证边界.

**Optional:** **`sdd_implementer_session: sticky`** — same implementer subagent across sequential tasks on one plan/branch; **a selected task reviewer stays fresh**. SSOT → **`references/sticky-implementer-session.md`**.

> **Engine check:** engine `implementerSessionStickyRules` to validate the sticky resume decision above (no CLI form yet). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

**Narration:** at most one short line between tool calls — ledger and file paths carry the record.

**Continuous execution:** do not check in with the human between tasks. Stop only for BLOCKED, genuine ambiguity, or all tasks complete. When a plan declares `verification_cadence: sync-checkpoint` (`## Verification Checkpoints`), a planned Verification Checkpoint pulse gates only its dependent downstream tasks; unrelated ready work continues in parallel, and `on-track` proceeds with zero human interruption (contract and recovery → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints).

## Decision Rules

- **Pre-flight scan**: before Task 1, scan the plan once for tasks contradicting Global Constraints or plan-mandated items a review rubric would flag; batch all findings for the human in one message, else proceed silently.
- **Ready-task scheduling (PM only)**: dispatch independent ready tasks concurrently after L2 worktree isolation; the primary coordinator alone updates `context.json`/`progress.md` and records row state through public plan verbs against the ACTIVE store.db-backed authority; each writable track has its own worktree/branch and unique absolute brief/report/diff paths; peers consume supplied paths directly; serialize only actual dependencies, overlapping ownership, a sticky session or delivery merge. Rescheduling trigger list → `mstar-iteration/references/phase-2-worktree-lease.md` §2.4. Scope/credential boundary and dependent-task readiness (`merge-base --is-ancestor` gate) → **`references/ready-task-scheduling.md`**.
- **Red flags (NEVER)**: never share a worktree/ownership/session across parallel implementers; never paste plan/diff/history into dispatch prompts; never dispatch a reviewer without a diff file or use `HEAD~1` as review BASE; never pre-judge a reviewer, skip a selected task review, accept a missing verdict, or mark complete while a selected L2 review scope is uncovered; never re-dispatch a ledger-complete task; never let PM implement outside the bounded-lead rule; never sticky-resume a task reviewer or resume an implementer without `host_agent_id`. Full list → **`references/red-flags-and-cli.md`**.
- **Fix rounds**: unverified rounds count; PM retains the complete ledger and scoped dispatch; round ≥2 attaches only relevant prior findings; honest non-convergence → re-feed or transfer to residual tracking, never silently close. Detail → **`references/after-all-tasks.md`**.

## Workflow

**Per-task loop (PM only)**: record `BASE_SHA` → `mstar sdd workspace` → `mstar sdd task-brief` → dispatch implementer with `task_budget` in Assignment front matter (fresh default; sticky after writing `{SDD_DIR}/implementer-session.json` with `host_agent_id`) → on `DONE` run `mstar sdd review-package BASE HEAD` → if selected (`--handoffs` or protected risk) dispatch a **fresh** `code-reviewer` L2 with `review_package_path` + `review_report_path = {SDD_DIR}/task-N-review.md`, else `taskReview: none` → fix loop → append one progress row then record via ordinary `mstar plan progress` → release dependents only after prerequisite commits are in their assigned base. Full step detail, implementer statuses, reviewer ⚠️ items and engine checks → **`references/per-task-loop.md`**.

**After all tasks**: branch `mstar sdd review-package MERGE_BASE HEAD` → `{SDD_DIR}/review/` → dispatch **plan QC (L3)** with seats from `mstar review seats` and consolidated decision → fix Critical/Important findings by ownership/dependency, targeted re-review → PM Acceptance and direct complete per declared route proof. Full procedure → **`references/after-all-tasks.md`**; layer ownership → **`mstar-review-qc/references/review-responsibility-boundaries.md`**; Done rules → `mstar-harness-core` and `mstar-roles/references/project-manager/acceptance.md`.

**CLI**: `mstar sdd workspace|task-brief|review-package|check-context|exec`（引擎 CLI，`MSTAR_CONTROL_ROOT` / `SDD_DIR` honored，`MSTAR_HARNESS_DIR` retired）；usage and evidence rule → **`references/red-flags-and-cli.md`**。

## Progress ledger（Evidence）

PM at start: `cat {SDD_DIR}/progress.md`; tasks marked complete are DONE — never re-dispatch after compaction. PM appends exactly one row per completed task: `review clean, review: task-N-review.md` after a selected L2 `Approved`, or `review mode: none` when the round's selection was `taskReview: none`. `mstar sdd resume --task-review` defaults to per-round (mixed ledger passes omitted; explicit policies strict). Minor findings → `## Minor (for plan QC)`. Full ledger and resume contract → **`references/progress-ledger.md`**.

## References

- Open **`references/ready-task-scheduling.md`** when scanning the plan before Task 1, scheduling ready tasks, or checking scope/credential/dependent-task readiness.
- Open **`references/per-task-loop.md`** when running per-task loop steps 1–9, handling implementer statuses, or reading reviewer ⚠️ items and engine checks.
- Open **`references/after-all-tasks.md`** when dispatching plan QC, running the fix loop, or recording PM Acceptance.
- Open **`references/progress-ledger.md`** when appending progress ledger rows, recording minor findings, or checking resume policy.
- Open **`references/red-flags-and-cli.md`** when checking the red flags (NEVER) or `mstar sdd` CLI usage.
- Open **`references/file-handoffs.md`** when passing PM↔implementer artifacts as files, writing `context.json` / `progress.md`, or recording fix-loop evidence.
- Open **`references/sticky-implementer-session.md`** when choosing fresh vs sticky, checking the ledger, host resume, or micro-batch fallback.
- Open **`references/implementer-prompt.md`**, **`references/implementer-continuation-prompt.md`**, or **`references/task-reviewer-prompt.md`** when dispatching the matching role.
- Open **`mstar-artifacts/references/plan-quality-bar.md`** when checking plan self-containment and task capacity before dispatch.
