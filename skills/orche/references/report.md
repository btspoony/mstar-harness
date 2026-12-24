# orche communication report

Report shape only, never authority: `orche` sends, observes, reports; it never plans, implements, merges, or marks work Done (PR merge sign-off is opt-in Owner-delegated -> `references/wish-handoff.md`).

## States

`sent`, `delivered`, `answered`, `blocked` are logical distinctions, not a host interface; a host may expose any subset; no id or field is mandatory.

| State | Evidence that establishes it |
|---|---|
| `sent` | Host confirmed send acceptance. |
| `delivered` | Target session received it. |
| `answered` | A substantive response exists. |
| `blocked` | Observed obstruction: unavailable, awaiting approval, unaddressable. |

Report a state only with its own evidence; never infer one from another. Missing acceptance is unconfirmed, not `blocked`. A wait never replaces reading an existing record.

## Retry rule

A timeout is not a failure. Inspect channel state or ask for the target's last received message before retrying; never blind-resend.

## Report fields

- Host and channel shape; discovery and addressing.
- Target address and provenance: roster, alias, or user-supplied.
- Request as sent, and the answer or its absence.
- Each state with its host basis; unshown states are unconfirmed.
- Open questions and anything outstanding.
- Memory written, if any, and its address.

## Quick Notes patrol summary

Every patrol or phase report opens with a one-page summary that never replaces records.

- **Decisions:** decided items and pending owner decisions (owner, due date/trigger).
- **Blockers:** obstructions and unresolved Steering Memos (trigger source, recovery).
- **Next actions:** ordered steps with the responsible seat.
- **Evidence pointers:** paths or links to full records, observations, packets, PRs.

For an Owner-facing plain-language catch-up digest with decision-ready action items, use the bundled `ketchup` skill.
