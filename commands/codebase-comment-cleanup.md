---
name: codebase-comment-cleanup
description: "Triage every code comment into delete / ADR / issue / keep-with-shape, ratcheted per PR. Use standalone on a stale comment corpus; never edits without the comment gate."
input: "[path|subsystem] [dry-run]"
---
# Comment Cleanup

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; Exit: AC evidence report.
- Authority: comment edits inside the requested `path|subsystem`; no issue capture, merge, plan file or workflow row.
- Escalation: multi-plan or iteration work hands off to the `pm` skill or the `pm-iteration` skill.
- Closure: `skill=mstar-coding-behavior; unconditional=references/command-entries/codebase-comment-cleanup.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/direct/comment-cleanup.md=classify`

The Closure line is the only loading instruction.
