# `codebase-comment-cleanup` direct card

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; one seat, no second seat.
- Authority: comment lines inside the requested `path|subsystem`, plus the ADR those comments point at; no issue capture, merge, plan file or workflow row.
- Dry-run: `dry-run` publishes the triage report and optional measured baseline, writes no edit and claims no net change.
- Gate: publish the AC list before the first edit — every deletion justified by one class, every Excuse captured before its comment falls, every Decision Record homed in its ADR, the closing `unclassified-comment net change` measured.
- Escalation: issue capture, a pending decision, or multi-plan work stops that item and hands off to the `pm` skill or the `pm-iteration` skill.
- Exit: `AC | Evidence | Result` table with the per-root net change.
- Constraints: never delete a comment whose unique information has no home at HEAD; never edit an `@generated` block; a failed capture keeps the comment; one bounded batch per pass; the changed-lines ratchet is the gate and no corpus floor is asserted.

## Inputs and triggers

- Input `[path|subsystem] [dry-run]`: a scope token narrows the batch; no token means the whole codebase; `dry-run` is the read-only exit above.
- Invoking the command authorizes the comment edits its scope names — never issue capture, merge, plan rows or a destructive rewrite.
- Open `classify` (`references/direct/comment-cleanup.md`) before the first class decision, for the four classes, the tie-break, the anchor rule and the order of operations.

## Workflow

1. Record the whole-tree `unclassified comments: <n>` baseline per code root with the canonical lint commands on this checkout.
2. Read and classify every comment in scope, keeping the information-preservation check ahead of any class match.
3. Write the home first — ADR or issue handoff — then delete, correct only where the contract moved and the code is right.
4. Verify the changed lines clean with the ratchet, then re-measure and report the per-root net change.
