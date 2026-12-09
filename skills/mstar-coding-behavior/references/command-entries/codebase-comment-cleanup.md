# `codebase-comment-cleanup` command entry

The method remains in `mstar-coding-behavior/references/comment-cleanup.md`.

Input: `[path|subsystem] [dry-run]`. A `path|subsystem` narrows the pass; no token means the whole codebase. `dry-run` publishes the triage report and optional measured baseline, then stops with no edits, issue/ADR writes or claimed net change.

Otherwise publish the AC list before the first edit: every deletion justified by one of the four classes; every Excuse captured before its comment is deleted; every Decision Record has its ADR before deletion; the closing `unclassified-comment net change` is measured. Work in bounded batches; relabeling alone is not cleanup.

Close-out reports the before/after `unclassified-comment net change` per canonical code root and summed, each with command and commit, plus the count of newly added declared-prefix lines (which must be zero), then the `AC | Evidence | Result` table. No plan file, workflow row or Done is written.

## Direct stop path

A direct writable unit cannot capture collaboration issues or load lifecycle core. When a branch's mandatory preservation needs capture, keep the comment and its evidence, stop that item, and return a capture handoff for the caller/lead (path:line, reason, proposed issue text); lead capture is unchanged and may proceed.
