# `codebase-test-rebalance` direct card

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; one seat, no second seat.
- Authority: one closed batch per round inside the requested scope (`path|subsystem` or `--domain <name>`); no merge, destructive migration, plan file or workflow row.
- Dry-run: `dry-run` performs recon and prints the disposition plan only, writes nothing and claims no LOC delta.
- Gate: publish batch AC before the first edit — baseline pass/fail recorded, zero-unique-contract check for `Delete`, mutation-proven keeper for `Promote`, Cross-Layer A2F for `Deduplicate -> Single Owner`, unlocked seams removed, split LOC delta and relocation ratio measured.
- Escalation: missing global E2E harness, cross-subsystem destructive refactor, or a product/architecture decision stops the round and hands off to `pm` or `pm-iteration`.
- Exit: `AC | Evidence | Result` table, Contract Keeper map, `git diff --numstat` split Test/Prod LOC net delta, and Anti-Relocation-Only verdict.
- Constraints: open `rebalance` (`references/direct/test-rebalance.md`, declared in `Closure`) before editing; keep baseline-failing tests frozen as suspected bugs; complete one closed batch without half-migrating; keep verification targeted (no full-repo suite).

## Inputs and triggers

- Input `[path|subsystem|--domain <name>] [dry-run] [rounds N] [--from-audit <report>]`: `--domain <name>` runs vertical-domain mode scanning BOTH `test/` and `src/` across `engine`, `commands`, `cli`, and `hosts`; `rounds N` is a positive integer (default 1; non-positive or non-integer refused); `--from-audit <report>` consumes a prior read-only audit report.
- Open `rebalance` (`references/direct/test-rebalance.md`) for the Single-Owner Layer Contract, seven disposition paths, keep/delete criteria, and six hard guardrails.

## Workflow

1. Recon the scope or vertical `--domain <name>` across `test/` and `src/` (or load `--from-audit <report>`), inspect baseline pass/fail, and classify each cluster into one of the seven dispositions.
2. Execute one closed batch: `Delete` removes zero-unique-contract tests and seams; `Promote` builds the keeper + A2F proof before deleting legacy tests; `Deduplicate -> Single Owner` proves Cross-Layer A2F on the surviving owner before deleting duplicate layer copies; `Consolidate -> Invariant Unit` strips mocks; `Compress -> Table-Driven / Journey` folds repetitive `mkdtemp`/`spawn` blocks.
3. Run targeted verification only: affected path, old/new keepers, affected package typecheck, and lint ratchet.
4. Emit the exit bill (AC table, Contract Keeper map, split Test/Prod LOC delta, relocation-only check) and stop.
