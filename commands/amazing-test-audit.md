---
name: amazing-test-audit
description: "Read-only test-suite audit — junk patterns, value/retention bars, prioritized delete/repair/consolidate findings, or a whole-subsystem campaign. Never writes tests or fixes product code."
input: "[scope|subsystem] [quick|deep] [campaign]"
---
# Test-Suite Audit

## Entry

- Mode: `direct · read-only`; View: `code-reviewer`; Exit: report.
- Authority: one report under `{REVIEW_DIR}`; no test or source edits, issues, plan/workflow rows or commits.
- Escalation: implementation or multi-plan work hands off to the `pm` skill or the `pm-iteration` skill.
- Closure: `skill=mstar-audit; unconditional=references/command-entries/amazing-test-audit.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/direct/codebase-audit.md=scope; references/direct/finding-format.md=report; references/direct/test-audit.md=method`

The Closure line is the only loading instruction.
