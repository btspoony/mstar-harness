---
name: orche-with-wish
description: "Wish then hand off: run the Wish method when no Wish Prompt exists yet; otherwise save its lead design as a project reference and send the Wish Prompt to a PM agent session through orche and herdr-core."
input: "[hc-agent] [product|goal|wish-prompt]"
---
# Orche With Wish

## Entry

- Mode: `direct · writable`; View: `none`; Exit: Wish report, or lead-design reference + `AC | Evidence | Result` + orche communication report.
- Authority: read-only Wish analysis; when a Wish Prompt exists, write only the lead-design reference and hand off through `orche`. No source edits, issues, plan/workflow rows, commits or merges.
- Escalation: planning, implementation, lifecycle or multi-plan work belongs to the launched `pm` session or `/iteration-start`.
- Closure: `skill=orche-with-wish; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/wish.md=wish; references/handoff.md=handoff`

The Closure line is the only loading instruction.
