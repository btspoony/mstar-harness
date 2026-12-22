---
name: amazing-perf-check
description: "Read-only performance vetting and forensics — vets benchmark or speedup claims and inspects captured CPU/heap/trace artifacts or live bottlenecks with strict four-verdict reporting. Never edits source."
input: "[vet|forensics] [target|artifact]"
---
# Performance Check

## Entry

- Mode: `direct · read-only`; View: `none`; Exit: report.
- Authority: one read-only verdict report; no source edits, issues, plan/workflow rows, or commits.
- Escalation: fixes, sustained hillclimb loops, or multi-plan delivery hand off to the `pm` skill or the `pm-iteration` skill.
- Closure: `skill=mstar-perf; unconditional=references/command-entries/amazing-perf-check.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/benchmark-checklist.md=vet; references/direct/perf-forensics.md=forensics`

The Closure line is the only loading instruction.
