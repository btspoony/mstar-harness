---
name: codebase-comment-cleanup
description: "Triage every code comment into delete / ADR / issue / keep-with-shape, ratcheted per PR. Use standalone on a stale comment corpus; never edits without the comment gate."
input: "[path|subsystem] [dry-run]"
---
# Comment Cleanup

## Entry

- Work mode: `direct · writable`
- View: `fullstack-dev`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/fullstack-dev-shared.md` → `mstar-coding-behavior`
- Exit: AC evidence report

Procedure → skill `mstar-coding-behavior` → `command-entries/codebase-comment-cleanup`; fallback: read `skills/mstar-coding-behavior/references/command-entries/codebase-comment-cleanup.md` from the installed plugin/repo.
