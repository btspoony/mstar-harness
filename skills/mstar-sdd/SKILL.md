---
name: mstar-sdd
description: "Subagent-driven development (SDD): direct per-task implementer dispatch, file handoffs when useful, optional task review (L2), Goal Checkpoints, plan QC (L3). Read under execution_mode: sdd."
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

**Direct execution first.** PM dispatches ready tasks directly from the plan task slice (owned files, Global Constraints, verification gate) and lets the implementer commit on its assigned branch. `mstar sdd workspace|task-brief|review-package`, progress rows, report files and diff packages are **optional helpers** — never mandatory ceremony before or after every task. Report the real command/result evidence; a report file is needed only when PM requests durable evidence or a reviewer needs an input.

**Default:** fresh implementer per ready task; one plan QC pass over the **integrated deliverable** and directly affected interfaces. A task-scoped review is selected by a declared handoff or protected risk (`mstar review seats`). Execution scope → **`mstar-harness-core`** § 定向执行与验证边界; gate classification → **`mstar-phase-gates`** § Decision Rules.

**Optional sticky implementer** (`{SDD_DIR}/implementer-session.json`, not an Assignment frontmatter key): same implementer across sequential tasks on one plan/branch; a selected task reviewer stays fresh → **`references/sticky-implementer-session.md`**.

**Goal Checkpoints:** honor the plan's Goal Contract and declared `## Verification Checkpoints` (or `## Async Verification` sidecar). Run the declared probe at each CP; `on-track` continues without interruption, drift halts only gated dependents. Missing checkpoints or incomplete sidecar evidence soft-lands at `plan done` as `recovery.warnings[]` (`verification.incomplete`); only unresolved open Steering Memos hard-stop. Contract → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints.

**Backstops:** PR CI and `mstar-inspector` review (with Steering Memos) are the quality safety net — do not add local ceremony gates beyond Red lines. Continuous execution: no human check-in between tasks; stop only for BLOCKED, genuine ambiguity, or all tasks complete.

## Decision Rules

- **Pre-flight scan**: before Task 1, scan the plan once for tasks contradicting Global Constraints or plan-mandated items a review rubric would flag; batch all findings for the human in one message, else proceed silently.
- **Ready-task scheduling (PM only)**: dispatch independent ready tasks concurrently after L2 worktree isolation; only PM records row state through public plan verbs against the ACTIVE store.db-backed authority; each writable track has its own worktree/branch and unique absolute brief/report/diff paths; serialize only actual dependencies, overlapping ownership, a sticky session or delivery merge. Details → **`references/ready-task-scheduling.md`**.
- **Red flags (NEVER)**: never share a worktree/ownership/session across parallel implementers; never paste plan/diff/history into dispatch prompts; never dispatch a reviewer without a diff file or use `HEAD~1` as review BASE; never pre-judge a reviewer, skip a selected task review, accept a missing verdict, or mark complete while a selected L2 review scope is uncovered; never re-dispatch a completed task; never let PM implement outside the bounded-lead rule; never sticky-resume a task reviewer or resume an implementer without `host_agent_id`. Full list → **`references/red-flags-and-cli.md`**.
- **Anti-accretion**: assign new tests to their single owning layer (`engine`/`commands`/`cli`/`hosts` → `mstar-coding-behavior/references/direct/test-rebalance.md`), avoiding twin files and append-only pileups onto `>1500`-line test files without consolidating.
- **Fix rounds**: unverified rounds count; PM retains scoped dispatch; round ≥2 attaches only relevant prior findings; honest non-convergence → re-feed or residual tracking, never silently close. Detail → **`references/after-all-tasks.md`**.

## Workflow

**Per-task loop (PM only)**: record `BASE_SHA` → lock failing contracts via `mstar verify lock-tests --paths <p1,p2,...>` (audited `mstar verify unlock-tests --paths <path>|--all --reason <text>`, `hooks/mstar-write-gate.mjs`, and `mstar lint --type locked-paths --diff-base <ref>`) for non-trivial tasks → dispatch implementer with owned Files and optional brief (`mstar sdd task-brief`) → inspect diff (`review-package BASE HEAD`) → if selected (`--handoffs` or protected risk), dispatch fresh `code-reviewer` L2 → fix loop → release dependents. Detail → **`references/per-task-loop.md`**.

**After all tasks**: build the branch diff package `mstar sdd review-package MERGE_BASE HEAD` → `{SDD_DIR}/review/` → dispatch **plan QC (L3)** with seats from `mstar review seats` and consolidated decision → fix Critical/Important findings, targeted re-review → PM Acceptance per declared route. Full procedure → **`references/after-all-tasks.md`**; layer ownership → **`mstar-review-qc/references/review-responsibility-boundaries.md`**; Done rules → `mstar-harness-core` and `skills/pm/references/acceptance.md`.

**CLI**: `mstar sdd workspace|task-brief|review-package|check-context|exec` 为可选引擎助手（`MSTAR_CONTROL_ROOT` / `SDD_DIR` honored，`MSTAR_HARNESS_DIR` retired）；usage and evidence rule → **`references/red-flags-and-cli.md`**。

## Progress ledger（Evidence）

Optional resume aid, not mandatory per-task ceremony: if `{SDD_DIR}/progress.md` exists, tasks marked complete are DONE — never re-dispatch after compaction. When used, append one row per completed task (`review clean, review: task-N-review.md` after a selected L2 `Approved`, or `review mode: none` when no task review was selected); `mstar sdd resume --task-review` defaults to per-round. Minor findings → `## Minor (for plan QC)`. Full ledger and resume contract → **`references/progress-ledger.md`**.

## References

- Open **`references/ready-task-scheduling.md`** when scanning the plan, scheduling ready tasks, or checking scope/credential/dependent-task readiness.
- Open **`references/per-task-loop.md`** when running per-task loop steps, implementer statuses, or reviewer ⚠️ items.
- Open **`references/after-all-tasks.md`** when dispatching plan QC, running fix rounds, or recording PM Acceptance.
- Open **`references/progress-ledger.md`** when using a progress ledger, recording minor findings, or checking resume policy.
- Open **`references/red-flags-and-cli.md`** when checking red flags (NEVER) or `mstar sdd` CLI usage.
- Open **`references/file-handoffs.md`** when passing artifacts as files, writing `context.json` / `progress.md`, or recording fix-loop evidence.
- Open **`references/sticky-implementer-session.md`** when choosing fresh vs sticky, ledger, host resume, or micro-batch fallback.
- Open **`references/implementer-prompt.md`**, **`references/implementer-continuation-prompt.md`**, or **`references/task-reviewer-prompt.md`** when dispatching the matching role.
- Open **`mstar-artifacts/references/plan-quality-bar.md`** when checking plan self-containment and task capacity.
