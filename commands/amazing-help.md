---
name: amazing-help
description: "Read-only Morning Star manual and entry router — answers how Morning Star works, which entry or skill fits a task, troubleshooting, or CLI/MCP lookup with at most one copy-ready prompt. Never executes the underlying work."
input: "[question|topic|symptom]"
---
# Morning Star Manual

## Entry

- Mode: `direct · read-only`; View: `none`; Exit: answer.
- Authority: one read-only answer and at most one copy-ready prompt; no edits, issues, plan/workflow rows, or commits.
- Escalation: execution, delivery, or multi-plan work hands off to the `pm` skill or the `pm-iteration` skill (or the routed entry).
- Closure: `skill=mstar-man; unconditional=references/command-entries/amazing-help.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/troubleshooting.md=troubleshoot`

The Closure line is the only loading instruction.
