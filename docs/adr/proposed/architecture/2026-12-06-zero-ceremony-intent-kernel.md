# ADR: Zero-ceremony intent kernel and task-pack skills

Status: proposed — navigation and one `/amazing-wish` task-pack slice are implemented; domain extraction, risk-tiered gates, tool-profile changes and the ≥80% token gate remain unproven
Date: 2026-12-06
Scope: engine, commands, CLI/MCP adapters, runtime skills, and host tool profiles

## Problem

Morning Star's original goals remain valid: a complete workflow, accurate process expression, and lower token cost. The current implementation pursues those goals by adding rules, selectors, checks, and skill references. That strategy now makes ordinary work slower and less reliable:

- A read-only probe of the engine found 88 production modules, 84,348 lines, 457 internal import edges, and one 41-module strongly connected component. The root entry point re-exports 75 modules, while 32 command files import 442 symbols from that root. A change in one domain can therefore break unrelated commands and lint entry points.
- The command surface has 130 commands in 35 families. Of those, 126 declare requirements, producing 1,151 requirement entries; 60 token requirements span 35 commands, and 24 commands publish a session selector. Much of this ceremony is derivable from the active store but still reaches the model as input.
- At proposal time, twenty exported error-code unions contained 164 distinct dotted codes, and unexpected handler failures were collapsed to `command.internal` plus a message at `packages/commands/src/definitions.ts:275-280`, without a stable cause, commit state, diagnostic identity, or lawful next step.
- The skill corpus has 30 `SKILL.md` files and 183 static dependency edges, including one 26-skill strongly connected component. An early read-only `/amazing-wish` measurement loaded 11 files totaling 77,984 bytes. The later iteration baseline measured the same 11-file route at 68,627 bytes; the figures come from different measurements and are not interchangeable.
- At proposal time the evaluation pipeline preserved per-event usage but published no attributable aggregate. It now aggregates declared per-turn usage and compares same-configuration runs; the remaining limit is attributable real-run evidence, including observable model identity.

The result is a repeated loop: a command refuses, the agent reads a skill or help surface, re-derives parameters, retries, and often refuses again. The workflow is not missing rules; it is using model context as a runtime navigation and coordination layer.

This proposal builds on `docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md`. That record owns the four self-navigation rules, now delivered and specified in `docs/specs/architecture/agent-navigation.md`. This record owns the surrounding module boundaries, skill-loading model, risk-tiered gates, and token-efficiency target. It does not supersede the earlier record.

## Proposal

Adopt a zero-ceremony intent kernel: the agent states intent, the engine resolves derivable context, executes the state transition, and returns a bounded result that names the next lawful step.

### 1. Make engine output the navigation source

The earlier navigation ADR is implemented. Its four rules now hold: an already-reached target state returns `ok` with `replayed: true`; the fixed `plan.*` and `workflow.*` cohort carries executable top-level `next[]`; recovery commands are grammar-checked and fixture-executed; and the single-value ceremony flags are removed. The shared envelope also carries stable category, cause, commit state, retryability, and diagnostic facts for no-code unexpected failures. The current contract is specified in `docs/specs/architecture/agent-navigation.md`.

The remaining proposal work is to widen that delivered contract to the full command surface without allowing a second navigation source.

### 2. Split modules without splitting authority

Keep one SQLite authority and one transaction boundary. Separate code into independently buildable domains:

- **Kernel**: contracts, error taxonomy, path resolution, schema/migrations, and the unit-of-work port.
- **Domains**: workflow, issue, review/QC, lint, and collaboration.
- **Application layer**: cross-domain use cases composed through the unit-of-work port.
- **Transport**: CLI, MCP, and host adapters; no domain logic.

Domain packages must not import one another. Cross-domain atomic operations compose through the kernel's unit-of-work port. Commands lazy-load only the domain they invoke, and consumers import domain subpaths instead of the root barrel. A dependency lint rejects cycles, cross-domain imports, and new root-barrel consumers.

### 3. Replace skill chains with task packs

The first task-pack slice is implemented for `/amazing-wish`: a router and task card form the unconditional two-file closure, optional references open only on declared `Closure:` tokens, and the registered standalone pack excludes lifecycle, role, and host startup loads. Its current contract is specified in `docs/specs/architecture/task-pack-loading.md`. This is one pack, not the full migration.

The proposed unit of model-visible loading remains:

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

The primary metric is total input plus output tokens per successful task, with cached input reported separately. The measurement pipeline now supports attributable per-turn aggregation and same-configuration comparison, as specified in `docs/specs/tooling/skill-eval-measurement.md`. The ≥80% `/amazing-wish` reduction and the `baseline / 10` target remain unproven until a real same-configuration run establishes them. Static bytes and file counts are leading indicators, not substitutes for model usage.

## Alternatives considered

- **Add more skills, help text, and refusal prose.** This preserves the current architecture and is easy to review, but it increases first-turn cost and still leaves the agent to reconstruct runtime state. Rejected because the observed failure is navigation load, not missing prose.
- **Harden the monolith and slim the Boot chain without splitting domains.** This is the lowest-risk first step and can remove some diagnosis loops. It is not the lead because the 41-module cycle and root-barrel coupling remain, making the 10× target structurally unlikely.
- **Compile one workflow specification into engine, CLI, MCP, skills, and tests.** This would eliminate drift between prose and executable contracts, but the compiler, generated diffs, host differences, and migration path become a second complex system. Rejected as the lead; reconsider after the intent kernel is stable.
- **Rewrite every skill and engine module in one change.** This maximizes theoretical consistency but makes regressions impossible to isolate and forces simultaneous changes across authority, transport, and prompt surfaces. Rejected in favor of measured vertical slices.

## Acceptance criteria

- **Delivered:** a reproducible baseline pipeline records total tokens, cached input, success rate, refusals, retries, repeated reads, and loaded closure size for a fixed cohort when usage is attributable; real-run results remain subject to model-identity disclosure.
- Median total tokens per successful task reaches `baseline / 10`; `baseline / 5` is the minimum acceptable floor.
- Success rate does not decline, unauthorized writes and wrong-state writes remain zero, and p75 latency does not materially regress.
- **Delivered for the fixed `plan.*`/`workflow.*` cohort:** `ok` and `refused` envelopes carry executable `next[]`; repeated already-satisfied operations return `ok + replayed`.
- **Delivered:** no unexpected no-code handler failure is message-only `command.internal`; it carries a stable category, cause code, commit state, and diagnostic identifier.
- Engine domain packages have no import cycles or cross-domain imports, and each domain builds and tests independently.
- **Delivered for `/amazing-wish`:** a direct task closure stays within four files and 12 KB and no longer loads the former 11-file chain. This static result does not establish the token target.
- **Delivered:** the earlier self-navigation ADR is promoted after its four rules and executable-recovery criteria held.

## Risks

- **A wrong `next[]` is worse than no `next[]`.** Derive it from the state machine, never prose, and execute every emitted step against a fixture store in CI.
- **Automatic derivation can hide real conflicts.** Already-satisfied success applies only when the calling identity already holds the target state; foreign holders, stale CAS, suspended rows, and unauthorized effects still refuse.
- **Domain extraction can break atomicity.** Keep one SQLite authority and one unit-of-work boundary; no distributed transaction or second store is introduced.
- **Task packs can hide necessary constraints.** Critical permission and destructive-effect rules stay in the task card before the action they govern; only variant detail moves behind references.
- **Host tool profiles may not be uniformly supported.** Adapters that cannot filter tools keep the folded surface and bounded outputs; they do not invent a new discovery mechanism.
- **Token reduction can be gamed by shifting work to the user or hiding failures.** Success rate, refusal count, retry count, wrong-state writes, and operator comprehension are guardrails alongside token usage.
