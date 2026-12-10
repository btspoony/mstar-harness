# omp channel

Carrier authority: the omp harness docs (`omp://`, `help://read/urls`) and the live `agent://` / `proc://` / `history://` surfaces. This page states only what `orche` relies on; exact syntax belongs to the carrier.

## Invariants

- An address is an `agent://` id: this folder's peers and own subagents, `agent://<pid>` for another session's main agent, `agent://<pid>/<id>` for its subagent. A bare or invented id is not an address.
- Discovery: the session's own peer roster lists live peers; bare `history://` lists registered transcripts; `agent://peers?all` widens to every folder. A parked or idle identity is not lost — read its record before declaring it unreachable.
- Send is a write to the target's `agent://` path. A returned write is the acceptance sign this host exposes; it is not the answer.
- Read the result from that same record: the latest completed output, or status and progress while it is unpublished.
- A wait is its own operation and never substitutes for reading a record that is already present.

## Mapping

| Contract step | omp shape |
|---|---|
| Resolve target | roster entry, `history://` entry, or a user-supplied `agent://` id |
| Send one message | write to `agent://<id>` |
| Observe | read `agent://<id>`; wait only while nothing is readable |
| Cleanup | none — this orchestrator opened no channel to close |

## Limits

- A roster is a snapshot: re-read it before concluding a peer is gone.
- A target that never answers is not thereby blocked: if the host confirmed acceptance, keep `sent` and report that no answer has arrived; use `blocked` only for an observed obstruction, and do not resend to force a response.
- Observability is this host's own: a card state its record and replies do not show is reported unconfirmed, never inferred.
