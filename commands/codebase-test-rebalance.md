---
name: codebase-test-rebalance
description: "Rebalance tests toward black-box contract integration, hermetic E2E, zero-mock invariants, and static checks in closed batches. Pairs with /amazing-test-audit; never half-migrates."
input: "[path|subsystem] [dry-run] [rounds N] [--from-audit <report>]"
---
# Test Rebalance

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; Exit: AC evidence report, Contract Keeper map, split Test/Prod LOC delta.
- Authority: one closed batch per round inside `path|subsystem`; no merge, destructive migration, plan file or workflow row.
- Escalation: missing E2E harness, cross-subsystem destructive refactor, or product/architecture decision hands off to `pm` or `pm-iteration`.
- Closure: `skill=mstar-coding-behavior; unconditional=references/command-entries/codebase-test-rebalance.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/direct/test-rebalance.md=rebalance`

The Closure line is the only loading instruction.
