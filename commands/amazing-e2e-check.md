---
name: amazing-e2e-check
description: Run explicitly requested E2E, browser, device, or installed-deployment scenarios in an independent verification workflow.
input: "[environment/device] [scenarios]"
---
# Independent E2E Check

## Entry

- Mode: `direct · verification`; View: `ops-engineer`; Exit: evidence report.
- Authority: run only the explicitly authorized named scenarios and write one evidence report; no plan/workflow rows, source edits or commits.
- Escalation: repair plans, multi-plan work or delivery hand off to the `pm` skill or the `pm-iteration` skill.
- Closure: `skill=mstar-e2e; unconditional=references/command-entries/amazing-e2e-check.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/direct/verification.md=method; references/report-template.md=report`

The Closure line is the only loading instruction.
