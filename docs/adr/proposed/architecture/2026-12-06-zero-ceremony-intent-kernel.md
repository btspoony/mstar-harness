# ADR: Zero-ceremony intent kernel and task-pack skills

Status: proposed — the direction is ready for review, but implementation waits for a measured token baseline and approval of the module boundaries
Date: 2026-12-06
Scope: engine, commands, CLI/MCP adapters, runtime skills, and host tool profiles

## Problem

Morning Star's original goals remain valid: a complete workflow, accurate process expression, and lower token cost. The current implementation pursues those goals by adding rules, selectors, checks, and skill references. That strategy now makes ordinary work slower and less reliable:

- A read-only probe of the engine found 88 production modules, 84,348 lines, 457 internal import edges, and one 41-module strongly connected component. The root entry point re-exports 75 modules, while 32 command files import 442 symbols from that root. A change in one domain can therefore break unrelated commands and lint entry points.
- The command surface has 130 commands in 35 families. Of those, 126 declare requirements, producing 1,151 requirement entries; 60 token requirements span 35 commands, and 24 commands publish a session selector. Much of this ceremony is derivable from the active store but still reaches the model as input.
- Twenty exported error-code unions contain 164 distinct dotted codes. Unexpected handler failures are collapsed to `command.internal` plus a message at `packages/commands/src/definitions.ts:275-280`, without a stable cause, commit state, diagnostic identity, or lawful next step.
- The skill corpus has 30 `SKILL.md` files and 183 static dependency edges, including one 26-skill strongly connected component. A single read-only `/amazing-wish` invocation loaded 11 files totaling 77,984 bytes before task evidence was gathered.
- The exact token baseline is unknown. The existing evaluation harness preserves per-event usage but does not publish an attributable aggregate (`scripts/skill-eval/README.md:249-255`).

The result is a repeated loop: a command refuses, the agent reads a skill or help surface, re-derives parameters, retries, and often refuses again. The workflow is not missing rules; it is using model context as a runtime navigation and coordination layer.

This proposal builds on `docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md`. That record owns the four self-navigation rules. This record owns the surrounding module boundaries, skill-loading model, risk-tiered gates, and token-efficiency target. It does not supersede the earlier proposal.

## Proposal

Adopt a zero-ceremony intent kernel: the agent states intent, the engine resolves derivable context, executes the state transition, and returns a bounded result that names the next lawful step.

### 1. Make engine output the navigation source

Implement the earlier proposed ADR before widening the surface:

- An already-reached target state returns `ok` with `replayed: true`.
- Every `ok` and `refused` envelope carries structured `next[]` commands derived from the state machine.
- Every recovery command is parsed against the CLI grammar and executed against a fixture store in CI.
- One intent has one command; flags with a single legal value are removed.

Extend the command envelope with stable agent-facing categories, a detailed cause code, commit state, retryability, and a diagnostic identifier. Detailed codes remain available to logs and tests; the model receives the smallest set needed to choose the next action.

### 2. Split modules without splitting authority

Keep one SQLite authority and one transaction boundary. Separate code into independently buildable domains:

- **Kernel**: contracts, error taxonomy, path resolution, schema/migrations, and the unit-of-work port.
- **Domains**: workflow, issue, review/QC, lint, and collaboration.
- **Application layer**: cross-domain use cases composed through the unit-of-work port.
- **Transport**: CLI, MCP, and host adapters; no domain logic.

Domain packages must not import one another. Cross-domain atomic operations compose through the kernel's unit-of-work port. Commands lazy-load only the domain they invoke, and consumers import domain subpaths instead of the root barrel. A dependency lint rejects cycles, cross-domain imports, and new root-barrel consumers.

### 3. Replace skill chains with task packs

A task pack is the unit of model-visible loading:

- Entry router: at most 1 KB.
- Task card: at most 3 KB.
- Normal task closure: at most four files and 12 KB.
- Branch reference: at most 4 KB, loaded only when its trigger matches.

Direct entries are standalone. They do not load the lifecycle core, role hub, or host reference unless the task actually needs lifecycle or host behavior. Role identity is compact task metadata, not a multi-file startup chain. The skill dependency graph must be acyclic, and each entry declares its maximum loading closure.

Command grammar remains owned by command definitions; state-machine rules remain owned by the engine. Skills link to those owners instead of restating them.

### 4. Tier gates by real risk

Gates protect read, reversible local writes, and destructive or privileged operations differently:

- Read operations require no token, preflight, or review seat.
- Reversible local writes use schema validation, transactions, and audit records.
- Destructive, unauthorized, publishing, and merging operations retain explicit gates.

Every gate records an owner, trigger, protected risk, recovery path, and test. A gate whose recovery is "read a skill" or "find out why" is a defect. No new hard refusal ships without an executable recovery.

### 5. Bound tool discovery and output

Preserve the existing MCP family fold. Runtime host profiles expose only high-frequency tools; maintenance, migration, and store-level capabilities are enabled on demand. Results default to identifiers, counts, state, and `next[]`; complete details require a follow-up read. Tool selection must not require loading every command schema.

### 6. Measure total work before claiming success

The primary metric is total input plus output tokens per successful task, with cached input reported separately. The baseline is unknown and must be measured before implementation claims a gain. Static bytes and file counts are leading indicators, not substitutes for model usage.

## Alternatives considered

- **Add more skills, help text, and refusal prose.** This preserves the current architecture and is easy to review, but it increases first-turn cost and still leaves the agent to reconstruct runtime state. Rejected because the observed failure is navigation load, not missing prose.
- **Harden the monolith and slim the Boot chain without splitting domains.** This is the lowest-risk first step and can remove some diagnosis loops. It is not the lead because the 41-module cycle and root-barrel coupling remain, making the 10× target structurally unlikely.
- **Compile one workflow specification into engine, CLI, MCP, skills, and tests.** This would eliminate drift between prose and executable contracts, but the compiler, generated diffs, host differences, and migration path become a second complex system. Rejected as the lead; reconsider after the intent kernel is stable.
- **Rewrite every skill and engine module in one change.** This maximizes theoretical consistency but makes regressions impossible to isolate and forces simultaneous changes across authority, transport, and prompt surfaces. Rejected in favor of measured vertical slices.

## Acceptance criteria

- A reproducible baseline records total tokens, cached input, success rate, refusals, retries, repeated reads, and loaded closure size for a fixed task cohort in one host and model.
- Median total tokens per successful task reaches `baseline / 10`; `baseline / 5` is the minimum acceptable floor.
- Success rate does not decline, unauthorized writes and wrong-state writes remain zero, and p75 latency does not materially regress.
- Every `ok` and `refused` envelope needed by the fixed cohort carries an executable `next[]`; repeated already-satisfied operations return `ok + replayed`.
- No unexpected handler failure is reported as message-only `command.internal`; it carries a stable category, cause code, commit state, and diagnostic identifier.
- Engine domain packages have no import cycles or cross-domain imports, and each domain builds and tests independently.
- A direct task closure stays within four files and 12 KB; `/amazing-wish` no longer loads the current 11-file chain.
- The earlier self-navigation ADR is promoted only after its four rules and executable-recovery criteria hold.

## Risks

- **A wrong `next[]` is worse than no `next[]`.** Derive it from the state machine, never prose, and execute every emitted step against a fixture store in CI.
- **Automatic derivation can hide real conflicts.** Already-satisfied success applies only when the calling identity already holds the target state; foreign holders, stale CAS, suspended rows, and unauthorized effects still refuse.
- **Domain extraction can break atomicity.** Keep one SQLite authority and one unit-of-work boundary; no distributed transaction or second store is introduced.
- **Task packs can hide necessary constraints.** Critical permission and destructive-effect rules stay in the task card before the action they govern; only variant detail moves behind references.
- **Host tool profiles may not be uniformly supported.** Adapters that cannot filter tools keep the folded surface and bounded outputs; they do not invent a new discovery mechanism.
- **Token reduction can be gamed by shifting work to the user or hiding failures.** Success rate, refusal count, retry count, wrong-state writes, and operator comprehension are guardrails alongside token usage.
