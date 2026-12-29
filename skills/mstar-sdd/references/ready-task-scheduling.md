# Ready-task scheduling

## Pre-flight plan scan

Before Task 1, scan the plan once for tasks contradicting Global Constraints or plan-mandated items a review rubric would flag. Batch all findings for the human in one message; if clean, proceed silently.

## L2 worktree isolation

Dispatch independent ready tasks concurrently only after each writable track has an isolated L2 worktree/branch and disjoint ownership. Keep one canonical per-plan `{SDD_DIR}`; task-specific subdirectories are namespaces, not another root. Pin immutable absolute brief/report/diff paths in each Assignment. Parallel leaves consume only dispatched paths, never shared-context helpers or mutable checkout selectors; never share a writable session or `implementer-session.json`.

**Rescheduling trigger:** a running background task never stops scheduling. At the Phase-2 triggers in `mstar-iteration/references/phase-2-worktree-lease.md`, start every authorized independent ready task before waiting on unrelated work. Wait only when nothing useful is ready; state the reason once.

**Scope and credential boundary:** each dispatch carries the inherited plan/run ids and absolute worktree/report/diff paths. Leaves receive no coordinator session file, token/revision, operation id or lifecycle authority.

**Dependent-task readiness:** review approval alone does not make a prerequisite available. Serially integrate reviewed prerequisite commits, then update the idle dependent worktree before recording `BASE_SHA` and dispatching. Record `git -C "$FEATURE_CWD" merge-base --is-ancestor <prerequisite-sha> <BASE_SHA>` exit 0 for each required commit. A missing commit blocks only that dependent task; never move an active task's base. PM alone records progress via `mstar run track --run <id>` / `mstar planboard`; independent ready tasks continue concurrently.
