# herdr-core channel

Carrier authority: the `herdr-core` skill and its `hc` CLI — discovery, addressability, send, read, wait and session cleanup, including every flag. This page states only what `orche` relies on.

## Invariants

- Discovery and addressing come from `hc` itself: an address is what it reports for a target, never a role name or a guessed id.
- Addressability is checked before a send. An unaddressable target is `blocked`, not a failed send.
- A send reports acceptance; the answer is read from the target's own session or terminal output.
- A wait blocks on that output. A timeout means inspect the target session before any retry.
- Cleanup applies only to a session this orchestrator opened. A session the user owns is left exactly as found.

## Mapping

| Contract step | herdr-core shape |
|---|---|
| Resolve target | `hc` discovery and listing, then the reported address |
| Send one message | `hc` send to that address |
| Observe | `hc` read of the target output; `hc` wait while it is empty |
| Cleanup | `hc` cleanup of an orchestrator-opened session only |

## Limits

- Another machine's session is reached through `hc`'s own transport; `orche` never substitutes a local shell or another carrier for it.
- Exact commands and flags are read from the carrier skill and its `--help` when discovery, send, observation, wait or cleanup needs them; startup stays the card and this page.
- Observability is this host's own: a card state that `hc`'s reports and the target output do not show is reported unconfirmed, never inferred.
