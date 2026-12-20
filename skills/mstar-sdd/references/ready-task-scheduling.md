# Pre-flight plan scan and ready-task scheduling

## Pre-flight plan scan

Before Task 1, scan the plan once for tasks contradicting Global Constraints and plan-mandated items a review rubric would flag as defects. Batch all findings for the human in one message; if clean, proceed silently.

## Ready-task scheduling (PM only · Decision Rules)

Dispatch independent ready tasks concurrently after L2 worktree isolation. Keep one canonical per-plan SDD root; the primary coordinator alone records row state through public plan verbs against the ACTIVE store.db-backed authority, never raw state edits. Each writable track has its own worktree/branch and immutable task-specific absolute brief/report/diff paths; subdirectories are namespaces, not another SDD root. Parallel leaves consume supplied paths directly, never shared-context helpers or mutable checkout selectors; do not share a writable session or `implementer-session.json`. Use fresh parallel implementers; serialize only actual dependencies, overlapping ownership, sticky sessions or delivery merges.

**Rescheduling trigger:** a running background task never stops scheduling. Re-run this check at the Phase-2 rescheduling triggers named in **`mstar-iteration/references/phase-2-worktree-lease.md` §2.4** — that file owns the five trigger names — and start every authorized independent ready task before waiting on an unrelated task. Waiting is valid only when nothing useful is ready: state the wait reason once.

**Scope and credential boundary:** each dispatch carries the inherited plan id and absolute SDD/report/diff paths. Leaves receive no coordinator session file, token/revision, operation id or lifecycle authority. The primary coordinator addresses rows for ordinary progress and direct complete; own current context may be derived while explicit constraints stay checked.

**Dependent-task readiness:** review approval alone does not make a prerequisite available. PM serially integrates reviewed prerequisite commits, then creates/updates the idle dependent worktree from that state before recording its `BASE_SHA` and dispatching. Record `git -C "$FEATURE_CWD" merge-base --is-ancestor <prerequisite-sha> <BASE_SHA>` exit 0 for each required commit; a missing commit blocks only that dependent task. Never move an active task's base; independent ready tasks continue concurrently.
