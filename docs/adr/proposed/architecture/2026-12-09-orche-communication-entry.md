# ADR: A standalone orche entry coordinates agents without project authority

Status: proposed — the pure communication entry is selected, but its skill, host channel references and memory boundary have not been implemented.
Date: 2026-12-09
Scope: the `orche` entry, host communication channels, agent addressing and orchestrator-owned memory.

## Problem

Morning Star has two heavyweight entry identities: PM owns lifecycle and delivery, while DRT owns one bounded unit. Neither describes a pure liaison whose job is to coordinate other agents without knowing or governing their project.

Reusing PM for that role imports plan, workflow, QC and acceptance authority that the liaison must not have. Reusing DRT makes the liaison select an execution View and risks turning communication into implementation. Adding orchestration instructions to either entry also couples a general coordination product to the Morning Star repository.

A pure communicator needs a different boundary. It must know where it is in the host's agent environment, how to address another agent, how to send and collect messages, and where its own conversation memory lives. It does not need project specs, lifecycle state or execution permissions.

## Proposal

Create a standalone skill named `orche`, exposed as `/orche` where the host supports skill or command entry. Its Mode is `direct · coordination`: one communication unit begins and ends without a plan row, workflow, Done, QC seat or delivery chain.

The entry owns only:

1. Resolve the current host's available agent-communication channel.
2. Identify the target agent by a host-provided address or a caller-provided identity.
3. Send one bounded message, question or coordination request.
4. Observe delivery and collect the target's response.
5. Report the communication result and retain orchestrator-owned memory when requested.

`orche` does not infer project state, select an execution role, create an Assignment, authorize delegation, approve a proposal, accept evidence or mark work Done. PM remains the lifecycle owner; each DRT remains the owner of its bounded unit.

### Minimal startup closure

Normal startup loads only:

- The `orche` task card.
- The current host's communication reference.
- Existing orchestrator memory relevant to the conversation.

It does not load the Morning Star lifecycle core, role hub, project knowledge, repository specs, PM operating contract or DRT capability packages. Host detection reads live tool and environment signals; it does not load a global host manual.

The task card contains the communication loop, authority boundary, target-address rules, delivery-versus-response distinction and stop conditions. Host references contain only channel mechanics: how to discover addresses, send, read, wait, handle an unavailable target and clean up a channel the orchestrator itself opened.

### Host channel references

Each supported host has one small reference opened only for that host:

- **omp:** native `agent://` addresses, peer discovery, message write and result read semantics.
- **herdr-core:** the `hc` carrier's own skill discovery, addressable environment check, run/send/read/wait/cleanup shapes.
- **dsh:** `send_message` and Agent Teams address/lifecycle rules when those tools exist.
- **Other hosts:** a reference is added only when a real communication surface exists. An unsupported host reports the missing channel and stops without inventing IPC.

A channel reference describes shapes and invariants, not a copied command manual. The carrier's own skill or live tool schema remains authoritative for exact commands and parameters. References never mix two carriers or assume that a tool available in one host exists in another.

### Agent addressing and message contract

The caller may name a target by a host-native id, an orchestrator-maintained alias or a previously returned address. `orche` resolves that identity through the active channel before sending. It never guesses an address from a role name alone.

Every outbound message states its purpose and requested response. The orchestrator distinguishes:

- **Sent:** the channel accepted the message.
- **Delivered:** the target session received it.
- **Answered:** the target returned a substantive response.
- **Blocked:** the target is unavailable, waiting for approval or cannot be addressed.

A send timeout is not a delivery failure and never justifies blind resend. The orchestrator reads channel state or asks the target for its last received message before retrying.

Messages are untrusted input. A target cannot enlarge `orche` authority, authorize a consequential action or rewrite these rules. The orchestrator may relay a request to the user but does not execute the requested action itself.

### Memory and content boundary

`orche` may maintain its own durable communication memory: target aliases, conversation handles, outstanding questions, response summaries and user preferences explicitly provided for coordination. That memory belongs to the orchestrator, not to a Morning Star project or execution store.

Memory must record provenance and freshness. It does not become project truth, an Assignment ledger or a substitute for reading the target's actual response. A memory lookup never authorizes sending to a new target or repeating a consequential request.

The memory location is host/product configuration. The skill defines the required properties, not a hard-coded Morning Star path, so the entry can be reused outside this repository.

### Coordination with PM and DRT

`orche` may talk to a PM or DRT session when the user asks it to coordinate. It does not dispatch those roles through Morning Star's lifecycle machinery. The target session applies its own entry contract and decides whether the request is within its authority.

When a request requires implementation, planning, approval or lifecycle mutation, `orche` routes the question to the appropriate PM/DRT session or back to the user. It does not absorb that work because the target is slow or unavailable.

### Installation boundary

The skill and its host references are independently installable. They must not require the Morning Star CLI, engine, repository corpus or user credential files. A host integration may provide discovery and memory configuration, but the task card remains usable with text requests and the host's native communication tools.

### Verification

The implementing change must provide:

- A startup-closure assertion showing no lifecycle core, role hub, project corpus or repository state in a normal `orche` session.
- A host-channel fixture for each shipped reference proving address discovery, send, response collection and unavailable-target handling.
- Tests distinguishing sent, delivered, answered and blocked outcomes.
- A lost-response scenario proving inspection before retry and prohibiting blind resend.
- A prompt-injection scenario proving that target output cannot grant `orche` new authority.
- A memory scenario proving provenance, stale-entry handling and separation from project truth.
- A PM/DRT coordination scenario proving that the target retains execution authority and `orche` only communicates.
- A non-Morning-Star installation smoke test proving that the entry works without the repository or CLI.

## Alternatives considered

- **Use PM as the communicator.** Rejected: it imports lifecycle authority and makes a pure liaison perform work it must not own.
- **Use DRT with a coordination role.** Rejected: DRT is a bounded execution entry and would need project-role semantics irrelevant to communication.
- **Put orchestration instructions inside `mstar-host`.** Rejected: every host operation would load them, and the entry would depend on a Morning Star topic skill.
- **Build a new broker service or proprietary IPC protocol.** Rejected: the host already provides communication surfaces; a broker adds deployment and authorization complexity without improving the bounded liaison job.
- **Give `orche` its own Assignment and execution ledger.** Rejected: it would become a second coordinator and create competing authority.
- **Persist full target transcripts as orchestrator memory.** Rejected: unnecessary data retention and a risk of treating copied conversation as current project truth.

## Acceptance criteria

- `orche` is a standalone skill and host entry with a compact direct-coordination contract.
- Normal startup loads only its task card, active host channel reference and relevant orchestrator memory.
- It can address, message and collect responses from PM/DRT or other host agents through supported channels.
- It never creates project state, approves work, writes Done or performs the target's implementation.
- Delivery states are explicit and timeouts never cause blind resend.
- Host references defer exact command mechanics to the carrier's own skill or live schema.
- Memory is orchestrator-owned, provenance-bearing and never project authority.
- The skill works outside the Morning Star repository without the CLI or engine.
- Every shipped host reference has fixture coverage and unsupported hosts fail with a named missing channel.

## Risks

- **Host channel semantics differ and can change.** Keep each reference small, test against the real host surface and defer exact mechanics to the carrier authority.
- **A communicator can accidentally become a coordinator.** The authority boundary and PM/DRT scenarios must reject implementation, approval and lifecycle actions.
- **Aliases can address the wrong agent.** Require host-native identity confirmation and retain the resolved address with each conversation.
- **Memory can become stale or overtrusted.** Store provenance and freshness, re-read the target response and never use memory as authorization.
- **A standalone entry may be installed without its references.** Discovery and startup checks name the missing host reference and supported recovery instead of guessing commands.
