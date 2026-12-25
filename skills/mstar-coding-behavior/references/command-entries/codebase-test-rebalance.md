# `codebase-test-rebalance` direct card

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; one seat, no second seat.
- Authority: one closed batch per round inside the requested `path|subsystem`; no merge, destructive migration, plan file or workflow row.
- Dry-run: `dry-run` performs recon and prints the disposition plan only, writes nothing and claims no LOC delta.
- Gate: publish the batch AC before the first edit — baseline pass/fail recorded, keeper home built and mutation-proven before deleting any legacy test, unlocked seams removed, split LOC delta measured.
- Escalation: missing global E2E harness, cross-subsystem destructive refactor, or a product or architecture decision stops the round and hands off to the `pm` skill or the `pm-iteration` skill.
- Exit: `AC | Evidence | Result` table, Contract Keeper map, and `git diff --numstat` split Test LOC vs Production LOC net delta.
- Constraints: apply `mstar-coding-behavior` § Evidence keep/delete rule and `mstar-audit/references/test-audit.md` §3-5 (single source, do not duplicate); never silently delete a failing baseline test; never half-migrate a batch; never run a full-repo suite.

## Inputs and triggers

- Input `[path|subsystem] [dry-run] [rounds N] [--from-audit <report>]`: scope token narrows the round; `rounds N` is a positive integer (default 1), and a non-positive or non-integer value is refused — omit `rounds` or pass a positive integer; `--from-audit <report>` consumes a prior read-only test audit report.
- Open `rebalance` (`references/direct/test-rebalance.md`) before classifying tests or editing, for the five disposition paths and five hard guardrails.

## Workflow

1. Recon the scope (or load `--from-audit <report>`), inspect baseline pass/fail state, and classify every candidate into one of the five dispositions.
2. Execute one closed batch: build the stronger keeper first, prove Ability-to-Fail on a deliberate broken variant and restore, then delete the legacy test and unlocked test-only seams.
3. Run targeted verification only: affected path, old/new keeper tests, affected package typecheck, and lint ratchet.
4. Emit the exit bill (AC table, Contract Keeper map, split Test/Prod LOC net delta) and stop.
