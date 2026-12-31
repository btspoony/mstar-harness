---
name: mstar-sdd
description: "Subagent-driven development (SDD): parallel ready-task dispatch, isolated L2 worktrees, optional fresh task review, Goal Checkpoints, bounded verification and Strict Review-Once. Read under execution_mode: sdd."
---

## Load order

Read `mstar-harness-core` + `mstar-dispatch-gates` first on a `lead` startup or a `standard`-preset load; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol and uses `mstar-conventions` for paths. Direct Contract is the default; activated SDD adds no mandatory static review.

<SUBAGENT-STOP>
If dispatched as an SDD implementer or task reviewer, skip PM orchestration. Follow the Assignment and dispatch prompt only.
</SUBAGENT-STOP>

## When to use

- Plan locked; tasks mostly independent; PM orchestrates in-session.
- Assignment has **`execution_mode: sdd`**.
- **Not** for hotfix inline work (`execution_mode: inline`) or leaf self-dispatch.

## Core principle

**Direct execution first.** PM dispatches ready tasks from the plan slice (owned files, constraints, verification gate); implementers commit on their branch. Briefs, reports, packaged diffs and a progress ledger are optional aids, never ceremony. Report real command/result evidence; durable reports only when PM or a reviewer requires them.

**Default:** Direct Contract — Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` (default model) → `Review-Once`; no mandatory execution-store, plan-run or workspace commands. Fresh implementer per task. Strict Review-Once gives PR-bot repositories zero local static seats after writing and prohibits local static re-review of bot-fix deltas after PR open; no-PR-bot/offline repositories may optionally run one unified `code-reviewer`.

**Goal Checkpoints:** honor declared `## Verification Checkpoints` / `## Async Verification`; `on-track` continues, drift halts only gated dependents. Missing checkpoints or incomplete sidecars soft-land at closure; only open Steering Memos hard-stop → `mstar-verification/references/shared/evidence-contract.md`.

**Backstops:** PR CI + `mstar-inspector`; continue between tasks, stopping only for BLOCKED, ambiguity or all tasks complete.

## Decision Rules

- **Pre-flight scan:** before Task 1, scan the plan once for contradictions with Global Constraints or plan-mandated review-rubric items; batch findings for the human, else proceed silently.
- **Ready-task scheduling (PM only):** dispatch independent ready tasks concurrently after L2 worktree isolation. Each writable track has its own worktree/branch and unique absolute brief/report/diff paths. Serialize only real dependencies, overlapping ownership, a sequential sticky session or delivery merge. Only PM records progress through `mstar run track --run <id>` / `mstar planboard`. Details → **`references/ready-task-scheduling.md`**.
- **Red flags (NEVER):** never share worktree/ownership/session across parallel implementers; never paste full plans/diffs/history into prompts; never review without a diff file or use `HEAD~1` as BASE; never pre-judge, skip or fake a selected review verdict; never release dependents with uncovered selected review scope; never re-dispatch a completed task; never resume without `host_agent_id`; never let PM implement outside the bounded-lead rule.
- **Anti-accretion:** assign new tests to their single owning layer (`engine`/`commands`/`cli`/`hosts` → `mstar-coding-behavior/references/direct/test-rebalance.md`); avoid twin files and append-only pileups onto `>1500`-line test files without consolidating.
- **Fix rounds:** unverified rounds count; PM retains scoped dispatch; round ≥2 includes only relevant prior findings; honest non-convergence → re-feed or residual tracking, never silent closure.

## Workflow

**Per-task loop (PM only):** record `BASE_SHA` → lock failing contracts via `mstar verify lock-tests --paths <p1,p2,...>` for non-trivial tasks → dispatch implementer with task slice, owned Files and `task_budget` → inspect diff/evidence → if selected, dispatch a fresh read-only L2 task reviewer → author fixes → release ready dependents. Record optional progress with `mstar run track --run <id>`; never raw-write ledger state. Details → **`references/per-task-loop.md`**.

**Mid-plan checkpoints:** for `sync-checkpoint` plans, run the checkpoint pulse at each declared slice boundary or high-risk pivot; for `async-sidecar`, capture each declared CP-k before releasing dependents. Do not defer both to "After all tasks".
**After all tasks:** one bounded read-only independent `verifier` (default model) → Strict `Review-Once` → evidence-backed acceptance only when lifecycle authority is active. No L3 plan QC, dual seats, consolidated decision or local re-review after PR open. Check `mstar verify status --run <id>` and resolve memos with `mstar verify resolve-memo --run <id>`
(coordinator seat only; leaf refuses `verify.leaf-seat-forbidden`; `fixed-and-reverified` requires the latest post-failure `on-track` attempt for the same CP, `owner-waived` a non-empty `--reason` plus active Owner receipt, `plan-reopened` does not waive the CP); acceptance → `skills/pm/references/acceptance.md`; Done → `mstar-harness-core`.

## Progress ledger（Evidence）

Optional resume aid, not mandatory per-task ceremony. If `{SDD_DIR}/progress.md` exists, completed rows are DONE — never re-dispatch after compaction. Append one row per completed task: `Task N: complete (<base>..<head>, review clean, review: task-N-review.md)` after a selected L2 `Approved`, or `Task N: complete (<base>..<head>, review mode: none)` when no task review was selected. Minor findings → `## Minor`. The ledger records outcomes only; resume from the plan, run ledger and actual Git/evidence state.

## References

- **`references/ready-task-scheduling.md`** — open when scanning the plan, isolating L2 worktrees, checking the scope/credential boundary, or determining dependent readiness.
- **`references/per-task-loop.md`** — open when dispatching a task, collecting its report, selecting optional fresh task review, or running the evidence and fix loop.
- Open **`mstar-artifacts/references/plan-quality-bar.md`** when checking plan self-containment and task capacity.
