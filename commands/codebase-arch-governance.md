---
name: codebase-arch-governance
description: "Converge a codebase toward the shape its current requirements would have produced, in closed batches: audit, take the lowest-total-complexity move, migrate every caller, delete the replaced path, lock the rule. Never half-migrates."
input: "[path|subsystem] [dry-run] [rounds N]"
---
# Architecture Governance

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; Exit: AC evidence report.
- Authority: one closed batch per round inside the requested `path|subsystem`; no merge, destructive migration, plan file or workflow row.
- Escalation: a product or architecture decision, or multi-plan work, stops and hands off to the `pm` skill or the `pm-iteration` skill.
- Closure: `skill=mstar-coding-behavior; unconditional=references/command-entries/codebase-arch-governance.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/direct/architecture-governance.md=batch`

The Closure line is the only loading instruction.
