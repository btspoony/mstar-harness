---
name: amazing-impact-check
description: "Read-only non-grep change-impact analysis — traces dependencies, ordering, wire formats, and downstream consumers to isolate and prove the load-bearing safety fact. Never edits source."
input: "[pr|branch|scope]"
---
# Impact Check

## Entry

- Mode: `direct · read-only`; View: `none`; Exit: report.
- Authority: one read-only 5-section report; no source edits, issues, plan/workflow rows, or commits.
- Escalation: fixes, multi-plan delivery, or contested multi-seat passes hand off to the `pm` skill, `pm-iteration` skill, or `mgr`.
- Closure: `skill=mstar-blast-radius; unconditional=references/command-entries/amazing-impact-check.md; excluded=mstar-harness-core+mstar-roles+mstar-host`

The Closure line is the only loading instruction.
