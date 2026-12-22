# orche communication report

The `report` token opens this page when the observed states, the retry rule or the report fields themselves need stating. Everything here is report shape, never authority: `orche` sends, observes and reports; it never plans, implements, executes merges, or marks work Done (PR merge sign-off is opt-in Owner-delegated only → `references/wish-handoff.md`).

## States

`sent`, `delivered`, `answered` and `blocked` are logical distinctions, not a host interface. A host may expose any subset, and no message id, event id or field is mandatory.

| State | Evidence that establishes it |
|---|---|
| `sent` | The host confirmed acceptance of the send. |
| `delivered` | The target session received the message. |
| `answered` | A substantive response exists. |
| `blocked` | An observed obstruction: unavailable, awaiting approval, unaddressable. |

Report each state only when its own evidence exists, independently of whether an earlier state is observable; never infer one from another. Missing acceptance alone is unconfirmed, not `blocked`. A wait is its own operation and never substitutes for reading a record that is already present.

## Retry rule

A timeout is not a failure. Inspect the channel state, or ask for the target's last received message, before any retry. Never blind-resend to force a response.

## Report fields

- Host and channel shape; how discovery and addressing resolved.
- Target address and its provenance: roster entry, recorded alias, or user-supplied.
- The request exactly as sent, and the answer or its absence.
- Each observed state with the basis the host exposed; a state the host does not show is reported unconfirmed.
- Open questions and anything still outstanding.
- Memory written, if any, with the address it records.

For an Owner-facing plain-language catch-up digest with decision-ready action items, use the bundled `ketchup` skill.
