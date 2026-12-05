---
name: codebase-arch-governance
description: "Converge a codebase toward the shape its current requirements would have produced, in closed batches: audit, take the lowest-total-complexity move, migrate every caller, delete the replaced path, lock the rule. Never half-migrates."
input: "[path|subsystem] [dry-run] [rounds N]"
---
# Architecture Governance

## Entry

- Work mode: `direct · writable`
- View: `fullstack-dev`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/fullstack-dev-shared.md` → `mstar-coding-behavior`
- Exit: AC evidence report

Procedure → skill `mstar-coding-behavior` → `command-entries/codebase-arch-governance`; fallback: read `skills/mstar-coding-behavior/references/command-entries/codebase-arch-governance.md` from the installed plugin/repo.
