# Coding-behavior command entries

This reference owns command-specific input, AC and close-out contracts. Methods remain in `comments.md`, `comment-cleanup.md`, `architecture-governance.md` and `constraint-ladder.md`.

## `codebase-comment-cleanup`

Input: `[path|subsystem] [dry-run]`. A `path|subsystem` narrows the pass; no token means the whole codebase. `dry-run` publishes the triage report and optional measured baseline, then stops with no edits, issue/ADR writes or claimed net change.

Otherwise publish the AC list before the first edit: every deletion justified by one of the four classes; every Excuse captured before its comment is deleted; every Decision Record has its ADR before deletion; the closing `unclassified-comment net change` is measured. Work in bounded batches; relabeling alone is not cleanup.

Close-out reports the before/after `unclassified-comment net change` per canonical code root and summed, each with command and commit, plus the count of newly added declared-prefix lines (which must be zero), then the `AC | Evidence | Result` table. No plan file, workflow row or Done is written.

## `codebase-arch-governance`

Input: `[path|subsystem] [dry-run] [rounds N]`. Resolve the budget once: positive integer `rounds N`, otherwise one batch; refuse a non-positive/non-integer value with both retries (omit it or pass a positive integer). `dry-run` performs recon and writes nothing.

Before the first edit, publish the batch AC from the closed-batch conditions: every live caller accounted for, replaced path absent, behaviour baseline observed, settled rule constrained or authorized residual recorded. One batch per round; a caller the batch cannot migrate rejects the move.

Invoking the command opts into the batches its budget allows without confirmation between them; it never authorizes merge, destructive migration or a product/architecture decision. No plan file, workflow row or Done is written by this entry.

Close-out reports each batch's move, removed parallel path/scatter/layer, caller churn, behaviour baseline, constraint/residual and stop condition, then the `AC | Evidence | Result` table. An empty round reports recon and selects no batch.
