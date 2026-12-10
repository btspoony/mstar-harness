# dsh channel

Carrier authority: the live `send_message` tool schema and dsh Agent Teams address and lifecycle rules. This page states only what `orche` relies on.

## Invariants

- The channel exists only while those live surfaces exist in the current session. Without them the host is unsupported and the missing-channel refusal applies — no other carrier is selected in its place.
- An address comes from Agent Teams membership or a session id the surface reports. A role name is not an address.
- `send_message` reports acceptance; the answer arrives through that session's own message or result surface.
- Team membership is a snapshot: re-check before treating a teammate as gone.
- The orchestrator closes no channel it did not open, so an ordinary send needs no cleanup.

## Mapping

| Contract step | dsh shape |
|---|---|
| Resolve target | Agent Teams member list, or a supplied session id |
| Send one message | `send_message` to that address |
| Observe | the returned message or result surface for that session |
| Cleanup | none — no channel was opened |

## Limits

- Parameters, defaults and limits belong to the live tool schema; read it instead of assuming a shape seen elsewhere.
- A member that left the team is `blocked`; report it rather than resending.
- Observability is this host's own: a card state that `send_message`'s result and the session surface do not show is reported unconfirmed, never inferred.
