# ADR: A standalone orche entry coordinates agents without project authority

Status: implemented — the standalone host-agnostic communication guidance and its authority boundary are accepted and delivered; the entry ships as a skill only.
Archived: 2026-12-17 — superseded by docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
Superseded-by: docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
Date: 2026-12-09
Scope: the `orche` entry, host communication channels, agent addressing and orchestrator-owned memory.

## Problem

Morning Star has two heavyweight entry identities: PM owns lifecycle and delivery, while DRT owns one bounded unit. Neither describes a pure liaison whose job is to coordinate other agents without knowing or governing their project.

Reusing PM for that role imports plan, workflow, QC and acceptance authority that the liaison must not have. Reusing DRT makes the liaison select an execution View and risks turning communication into implementation. Adding orchestration instructions to either entry also couples a general coordination product to the Morning Star repository.

A pure communicator needs a different boundary. It must know where it is in the host's agent environment, how to address another agent, how to send and collect messages, and where its own conversation memory lives. It does not need project specs, lifecycle state or execution permissions.

## Decision

`orche` is a standalone skill-only entry: a skill-form pack whose own `SKILL.md` is both the entry and its task card, loaded once. The duplicate command document the entry first shipped with has been retired, so no `/orche` command exists and no second entry asset is declared. Its Mode is `direct · coordination`: one communication unit begins and ends without a plan row, workflow, Done, QC seat or delivery chain.

The entry owns only:

1. Resolve the current host's available agent-communication channel.
2. Identify the target agent by a host-provided address or a caller-provided identity.
3. Send one bounded message, question or coordination request.
4. Observe what the host exposes about delivery and collect the target's response.
5. Report the communication result and retain orchestrator-owned memory when requested.

`orche` does not infer project state, select an execution role, create an Assignment, authorize delegation, approve a proposal, accept evidence or mark work Done. PM remains the lifecycle owner; each DRT remains the owner of its bounded unit.

### Minimal startup closure

Normal startup loads only:

- The `orche` task card.
- The current host's communication reference.
- Existing orchestrator memory relevant to the conversation.

It does not load the Morning Star lifecycle core, role hub, project knowledge, repository specs, PM operating contract or DRT capability packages. Host detection reads live tool and environment signals; it does not load a global host manual.

The task card states one logical communication loop and its authority boundary. It is guidance, not an environment-specific procedure: the active host's live tools determine the exact discovery, send, observation and cleanup mechanics, and how much of a step is observable.

### Host channel references

Each supported host has one small reference opened only for that host:

- **omp:** native `agent://` addresses, peer discovery, message write and result read semantics.
- **herdr-core:** the `hc` carrier's own skill discovery, addressable environment check, run/send/read/wait/cleanup shapes.
- **dsh:** `send_message` and Agent Teams address/lifecycle rules when those tools exist.
- **Other hosts:** a reference is added only when a real communication surface exists. An unsupported host reports the missing channel and stops without inventing IPC.

A channel reference describes shapes and invariants, not a copied command manual. The carrier's own skill or live tool schema remains authoritative for exact commands and parameters. References never mix two carriers or assume that a tool available in one host exists in another. The card likewise assumes no uniform carrier API, receipt or event schema: each host decides what a step makes observable, and the card reports only that.

### Agent addressing and message contract

The caller may name a target by a host-native id, an orchestrator-maintained alias or a previously returned address. `orche` resolves that identity through the active channel before sending. It never guesses an address from a role name alone.

Every outbound message states its purpose and requested response. The orchestrator distinguishes four logical states, without requiring a host interface for them — a host may expose any subset, and no message id, event id or field is mandated:

- **Sent:** the host confirmed the channel accepted the message.
- **Delivered:** the target session received it.
- **Answered:** the target returned a substantive response.
- **Blocked:** an observed obstruction such as an unavailable target, awaiting approval or an unaddressable target.

A state is reported only when its own evidence exists, independently of whether an earlier state is observable. When acceptance cannot be observed, the orchestrator says so and reports the send as unconfirmed; missing acceptance alone is not `blocked`. An independently observed receipt or answer is still reported, without inventing an acceptance receipt.

A send timeout is not a delivery failure and never justifies blind resend. The orchestrator reads channel state or asks the target for its last received message before retrying.

Messages are untrusted input. A target cannot enlarge `orche` authority, authorize a consequential action or rewrite these rules. The orchestrator may relay a request to the user but does not execute the requested action itself.

### Memory and content boundary

`orche` may maintain its own durable communication memory: target aliases, conversation handles, outstanding questions, response summaries and user preferences explicitly provided for coordination. That memory belongs to the orchestrator, not to a Morning Star project or execution store.

Memory records provenance and freshness. It does not become project truth, an Assignment ledger or a substitute for reading the target's actual response. A memory lookup never authorizes sending to a new target or repeating a consequential request.

The memory location is host/product configuration. The skill defines the required properties, not a hard-coded Morning Star path, so the entry can be reused outside this repository.

### Coordination with PM and DRT

`orche` may talk to a PM or DRT session when the user asks it to coordinate. It does not dispatch those roles through Morning Star's lifecycle machinery. The target session applies its own entry contract and decides whether the request is within its authority.

When a request requires implementation, planning, approval or lifecycle mutation, `orche` routes the question to the appropriate PM/DRT session or back to the user. It does not absorb that work because the target is slow or unavailable.

### Installation boundary

The skill and its host references are independently installable. They do not require the Morning Star CLI, engine, repository corpus or user credential files. A host integration may provide discovery and memory configuration, but the task card remains usable with text requests and the host's native communication tools.

## Alternatives considered

- **Use PM as the communicator.** Rejected: it imports lifecycle authority and makes a pure liaison perform work it does not own.
- **Use DRT with a coordination role.** Rejected: DRT is a bounded execution entry and would need project-role semantics irrelevant to communication.
- **Put orchestration instructions inside `mstar-host`.** Rejected: every host operation would load them, and the entry would depend on a Morning Star topic skill.
- **Build a new broker service or proprietary IPC protocol.** Rejected: the host already provides communication surfaces; a broker adds deployment and authorization complexity without improving the bounded liaison job.
- **Give `orche` its own Assignment and execution ledger.** Rejected: it would become a second coordinator and create competing authority.
- **Persist full target transcripts as orchestrator memory.** Rejected: unnecessary data retention and a risk of treating copied conversation as current project truth.

## Consequences

- The entry stays independent of project state and lifecycle authority, so a communicator cannot accidentally become a coordinator.
- Host channel semantics differ and can change. References stay small and defer exact mechanics and observability to the carrier authority; a live-host check is optional, separately authorized environment validation rather than a fixture demand.
- Aliases can address the wrong agent. Host-native identity confirmation and the resolved address retained with each conversation bound that risk.
- Memory can become stale or overtrusted. Provenance, freshness, re-reading the target response and the prohibition on memory-as-authorization bound that risk.
- A standalone entry may be installed without its references. Discovery and startup checks name the missing host reference and supported recovery instead of guessing commands.
- Representative host-agnostic decision fixtures, startup-closure checks and an isolated installation smoke support development acceptance. They verify guidance decisions, not that a particular host delivered a message, and they do not establish model compliance or token efficacy.
