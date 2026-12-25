# `codebase-test-rebalance` direct card

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; one seat, no second seat.
- Authority: one closed batch per round inside the requested `path|subsystem`; no merge, destructive migration, plan file or workflow row.
- Dry-run: `dry-run` performs recon and prints the disposition plan only, writes nothing and claims no LOC delta.
- Gate: publish the batch AC before the first edit — baseline pass/fail recorded, zero-unique-contract check for `Delete` or mutation-proven new keeper for `Promote` paths before deleting any legacy test, unlocked seams removed, split LOC delta measured.
- Escalation: missing global E2E harness, cross-subsystem destructive refactor, or a product or architecture decision stops the round and hands off to the `pm` skill or the `pm-iteration` skill.
- Exit: `AC | Evidence | Result` table, Contract Keeper map, and `git diff --numstat` split Test LOC vs Production LOC net delta.
- Constraints: open `rebalance` (`references/direct/test-rebalance.md`, declared in `Closure`) for the classification/keep-delete rules before editing; never silently delete a failing baseline test; never half-migrate a batch; never run a full-repo suite.

## Inputs and triggers

- Input `[path|subsystem] [dry-run] [rounds N] [--from-audit <report>]`: scope token narrows the round; `rounds N` is a positive integer (default 1), and a non-positive or non-integer value is refused — omit `rounds` or pass a positive integer; `--from-audit <report>` consumes a prior read-only test audit report.
- Open `rebalance` (`references/direct/test-rebalance.md`) before classifying tests or editing, for the five disposition paths, keep/delete classification criteria, and five hard guardrails.

## Workflow

1. Recon the scope (or load `--from-audit <report>`), inspect baseline pass/fail state, and classify every candidate into one of the five dispositions.
2. Execute one closed batch: for `Delete`, confirm zero unique contract and remove the junk/redundant test and unlocked seams with no replacement test; for `Promote` paths, build the stronger keeper first, prove Ability-to-Fail on a deliberate broken variant and restore, then delete the legacy test and seams; for `Consolidate -> Invariant Unit`, strip mocks into zero-mock invariant assertions.
3. Run targeted verification only: affected path, old/new keeper tests, affected package typecheck, and lint ratchet.
4. Emit the exit bill (AC table, Contract Keeper map, split Test/Prod LOC net delta) and stop.
