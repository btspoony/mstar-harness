# SDD progress ledger

## Progress ledger（Evidence）

The ledger is an **optional resume aid**, not mandatory per-task ceremony. When `{SDD_DIR}/progress.md` exists, tasks marked complete are DONE — do not re-dispatch after compaction.

If using the ledger, append one row per completed task under one of two conditions: a selected L2 returned `Approved` → `Task N: complete (<base>..<head>, review clean, review: task-N-review.md)`; or no task review was selected (`taskReview: none`) → `Task N: complete (<base>..<head>, review mode: none)`. `mstar sdd resume --task-review <selected|none>` defaults to per-round (omitted: each row verifies by its own clause; explicit policies stay strict). Minor findings → `## Minor (for plan QC)` in the same file. Engine `readProgressLedger` reads these rows when present (no CLI form yet).
