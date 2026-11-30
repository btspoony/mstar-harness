---
name: codebase-comment-cleanup
description: "Triage every code comment into delete / ADR / issue / keep-with-shape, ratcheted per PR. Use standalone on a stale comment corpus; never edits without the comment gate."
agent: drt
input: "[path|subsystem] [dry-run]"
---

# Comment Cleanup

## Entry

- Work mode: `direct · writable`
- View: `fullstack-dev`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/fullstack-dev-shared.md` → `mstar-coding-behavior` (`references/comments.md` + `references/comment-cleanup.md`) · `mstar-conventions` (path symbols) · `mstar-doc-corpus` → `references/adr.md` when a Decision Record is promoted
- Exit: AC evidence report

Triage a comment corpus into four outcomes: a tautology or a stale comment is deleted; an Excuse is a confirmed defect, so it is captured per `mstar-project-governance` § Issue capture whether or not the fix lands here, then the code is corrected in this change when the correction fits — otherwise the fix stays with the captured issue — and the excusing comment is deleted; a decision record moves to its ADR and leaves at most one contract pointer, and everything else is kept only when its claim resolves at HEAD (a pointer, a bounded marker, `@generated`, a tracked `TODO`), and deleted otherwise; a declared prefix is not an outcome. No Decision Record is deleted before its ADR exists, and no Excuse is deleted before its defect is captured per that section.

**Procedure SSOT** → `mstar-coding-behavior` → `references/comments.md` (failure modes, MUST/MUST NOT shapes, gate) + `references/comment-cleanup.md` (classification, batching, close-out).

## Execute

Execute **`mstar-coding-behavior` → `references/comment-cleanup.md`** end to end in this session. Input tokens: a `path|subsystem` narrows the pass, and no token means the whole codebase. `dry-run` is a read-only exit: publish the triage report plus an optional measured baseline, then stop — no edits, no issue or ADR writes, and no claimed net-change figure.

Otherwise the pass is a direct writable unit: publish the AC list before the first edit — derived from the requested scope plus this command's own conditions, at minimum that every deletion is justified by one of the four classes, that each Excuse has its defect captured before its comment is deleted, that each Decision Record has its ADR before deletion, and that the closing `unclassified-comment net change` is measured — then work in batches inside the declared scope. A batch that only relabels existing comments is not a cleanup: the pass deletes or points, it never re-prefixes. A Decision Record moves into `{ADR_DIR}` only when all three admission conditions hold.

## Close-out

Report the measured `unclassified-comment net change`: `mstar lint packages --type code` and `mstar lint scripts --type code` before and after, per root and summed, each number with the command and commit it was read on. Never estimate. Those two roots are this repository's canonical counts; another project measures its own code roots with the same command. A scope the linter cannot count — no code extension, an unreadable path — is reported `unmeasured` with the reason, never as a number and never as a blocker inferred from nothing. The close-out also reports the count of newly added declared-prefix lines (`why:`, `invariant:`, `safety:`, `note:`) in the batch's diff, which must be zero.

Then publish the `AC | Evidence | Result` table. No plan file, workflow row or Done is written.
