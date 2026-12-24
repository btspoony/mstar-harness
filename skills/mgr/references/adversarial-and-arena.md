# Adversarial proof-by-run, blind arena, and TSV decision trail

Optional `mgr` orchestration modes for high-signal non-delivery evidence and synthesis. All three preserve Layer 0 boundaries (no product branch edits, no `store.db` or development execution rows, no merge/`Done` approval → `mstar-dispatch-gates` § Layer 0 identity × permission matrix) and use one bounded unit per `drt` seat with zero second-level dispatch.

## 1. Adversarial proof-by-run verification

Adapted to stress-test claimed bugs with executable reproduction rather than speculation. Complements static QC (`mstar-review-qc`) instead of replacing it.

- **Workflow:**
  1. Freeze the target revision (commit SHA or detached checkout path) and the list of claims, suspects, or diff areas to interrogate.
  2. Dispatch isolated command-authorized `drt` executor seats (`fullstack-dev`, `ops-engineer`) against detached validation worktrees (`../<repo>.worktrees/val-<id>-*`, removed per `mgr/references/async-shadow-verification.md` (Validation worktrees)) or `.tmp/` scratch probes — keep product checkouts read-only and exclude read-only review/judgment seats (`code-reviewer`, `qc-specialist*`, `verifier`) that forbid running commands. Each claim requires proof-by-run evidence: exact command, fixture or input, observed output or exit status, and expected behavior.
  3. `mgr` independently re-runs every reported reproduction command against the target revision (or clean scratch reproducer) before accepting it into the digest.
  4. Return one consolidated digest with summary counts (`N verified, M dropped`), split into **Verified findings** (reproduced by `mgr`, with command and observed output) and **Dropped claims** (with explicit drop reason: irreproducible, baseline mismatch, out-of-contract, or stale path). Capture confirmed findings via `mstar-collaboration` (`--actor mgr`) when issue tracking is requested.
- **Boundary guard:** workers keep product checkouts read-only and isolate disposable repros outside product branches; `mgr` leaves fixes and execution rows to an authorized delivery seat (→ `mstar-dispatch-gates` § Layer 0 identity × permission matrix).
- **Settling test:** every verified finding reproduces identically on `mgr`'s independent re-run with exact command and output attached, every dropped claim records a concrete drop reason, summary counts match the listed items, and product branch refs remain unchanged.

## 2. Multi-candidate Arena & Hand-Graft

Use when exploring competing architectures or implementations before committing a delivery seat to one approach.

- **Workflow:**
  1. Before any fan-out, write and lock a hidden 3–6 criterion rubric (for example correctness, minimal surface, failure recovery, testability, maintenance cost, or task-specific axes) with concrete pass/fail anchors. Withhold the rubric from candidate builders so candidates optimize for the problem rather than grading cues.
  2. Dispatch N isolated `drt` candidates (typically 2–4) in separate disposable scratch workspaces (detached checkouts or gitignored copies under `.tmp/` or `{NOTES_DIR}/YYYY-MM-DD/<slug>/candidates/`).
  3. Collect candidate outputs and strip builder identity, run metadata, and dispatch order; assign opaque labels (`Candidate A`, `Candidate B`, ...).
  4. Dispatch independent fresh blind `drt` judges (freshness, anonymization, and contamination hygiene from `mstar-verification` blind-review conventions) with the locked rubric and anonymized artifacts. Require criterion-by-criterion scoring backed by concrete code or run evidence.
  5. Select the cleanest maintainable base plus 1–2 first-principles ideas from losing candidates worth hand-grafting. Package the rubric scorecard, winning base diff, and explicit graft notes into one synthesis handoff for an authorized delivery seat (`pm` or `drt`) or the Owner.
- **Boundary guard:** candidates work strictly inside disposable scratch workspaces; judges stay blind to builder identity; `mgr` hands off the synthesis and graft plan instead of editing product branches or writing `store.db` rows (→ `mstar-dispatch-gates` § Layer 0 identity × permission matrix).
- **Settling test:** the locked rubric predates all candidate dispatches, blind judges cite anonymized labels and concrete evidence for every criterion, the recommendation names one base plus 1–2 hand-graft ideas, and zero product branches changed.

## 3. Append-only TSV Decision Trail

Optional scratch or artifact log for multi-step `mgr` runs where decision lineage matters (adversarial triage, arena rounds, or long cross-repo research).

- **Schema:** tab-separated file (for example `{NOTES_DIR}/YYYY-MM-DD/<slug>/decisions.tsv` or `.tmp/<slug>/decisions.tsv`) with exact header columns: `ts`, `phase`, `decision`, `why`, `evidence`, `result`.
- **Formula-prefix escaping:** before appending any field value starting with `=`, `+`, `-`, or `@`, prefix it with a leading single quote `'` so spreadsheet viewers treat the cell as plain text. Replace literal tabs and newlines inside fields with spaces.
- **Workflow:**
  1. Seed the file with an initial `phase=start` handoff row recording scope, target revision or path, authorization boundary, and stop condition.
  2. Append one row per material decision, dispatch outcome, finding acceptance/drop, or rubric lock. When reversing or revising an earlier choice, append a new superseding row naming the prior row timestamp or decision while leaving prior rows intact.
  3. At run close, audit the full trail and append a concise `Attention` section in the final digest surfacing unresolved reversals, missing or weak evidence cells, or contradicted results (or `Attention: none` when clean).
- **Boundary guard:** the TSV is a disposable coordination/audit artifact, not execution authority (`store.db` remains the sole execution authority → `mstar-conventions`), and grants no branch, merge, or lifecycle authority.
- **Settling test:** the header matches all 6 columns in order, row 1 records `phase=start`, no unescaped cell begins with `=`, `+`, `-`, or `@` (each such value is prefixed with `'`), reversals appear solely as appended superseding rows, and the closing digest includes an `Attention` section.
