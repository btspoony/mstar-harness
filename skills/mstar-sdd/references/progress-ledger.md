# SDD progress ledger

## Progress ledger（Evidence）

PM at start: `cat {SDD_DIR}/progress.md`. Tasks marked complete are DONE — do not re-dispatch after compaction.

PM appends exactly one row per completed task, under one of two conditions: a selected L2 returned `Approved` → `Task N: complete (<base>..<head>, review clean, review: task-N-review.md)`; the round's selection was `taskReview: none` → `Task N: complete (<base>..<head>, review mode: none)`, with no L2 verdict to await. The `complete` line alone marks a verified unit; a task review report is an evidence pointer, never the only verification input. The row clause follows that round's selection; `mstar sdd resume --task-review <selected|none>` defaults to **per-round**: omitted, each ledger row verifies its unit by its own clause, while explicit `selected` accepts only `review clean, review:` rows and explicit `none` only `review mode: none` rows (a mixed ledger reads completely under the omitted default; explicit policies stay strict).

Minor findings → `## Minor (for plan QC)` section in same file.

> **Engine check:** engine `readProgressLedger` to read the ledger above (no CLI form yet). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
