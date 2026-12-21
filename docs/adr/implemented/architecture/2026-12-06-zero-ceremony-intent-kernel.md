# ADR: Zero-ceremony intent kernel with risk-tiered execution and capability tools

Status: implemented — the engine domain split, completion-scoped review, run resource outcomes and resume, specialized-tool admission, one `/amazing-wish` task pack, full-surface `next[]` navigation and the risk-gate registry are delivered; Alpha 4/5 telemetry records per-success medians of 41,904 (n=4) and 41,863 (n=5) tokens against the historical 61,718 baseline, the proposal-time `baseline / 10` (6,171.8) and `baseline / 5` (12,343.6) thresholds are unmet, and a ~17k–20k ambient host floor is separated from task-attributable work, so the numeric token target is replaced by static closure/schema contraction, zero success/safety regression and ambient-separated overhead tracking, and GitHub #1083 is deferred to milestone `6.1`
Date: 2026-12-06
Scope: engine, commands, CLI/MCP adapters, runtime skills and roles, host tool profiles, and agent resource/run outcomes

## Problem

Morning Star's original goals remain valid: a complete workflow, accurate process expression, and lower token cost. The current implementation pursues those goals by adding rules, selectors, checks, and skill references. That strategy now makes ordinary work slower and less reliable:

- A read-only probe of the engine found 88 production modules, 84,348 lines, 457 internal import edges, and one 41-module strongly connected component. The root entry point re-exports 75 modules, while 32 command files import 442 symbols from that root. A change in one domain can therefore break unrelated commands and lint entry points.
- The command surface has 130 commands in 35 families. Of those, 126 declare requirements, producing 1,151 requirement entries; 60 token requirements span 35 commands, and 24 commands publish a session selector. Much of this ceremony is derivable from the active store but still reaches the model as input.
- At proposal time, twenty exported error-code unions contained 164 distinct dotted codes, and unexpected handler failures were collapsed to `command.internal` plus a message at `packages/commands/src/definitions.ts:275-280`, without a stable cause, commit state, diagnostic identity, or lawful next step.
- The skill corpus has 30 `SKILL.md` files and 183 static dependency edges, including one 26-skill strongly connected component. An early read-only `/amazing-wish` measurement loaded 11 files totaling 77,984 bytes. The later iteration baseline measured the same 11-file route at 68,627 bytes; the figures come from different measurements and are not interchangeable.
- At proposal time the evaluation pipeline preserved per-event usage but published no attributable aggregate. It now aggregates declared per-turn usage and compares same-configuration runs; the remaining limit is attributable real-run evidence, including observable model identity.

The result is a repeated loop: a command refuses, the agent reads a skill or help surface, re-derives parameters, retries, and often refuses again. The workflow is not missing rules; it is using model context as a runtime navigation and coordination layer.

This decision builds on `docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md`. That record owns the four self-navigation rules, now delivered and specified in `docs/specs/architecture/agent-navigation.md`. This record owns the surrounding module boundaries, skill-loading model, risk-tiered execution and review policy, capability-tool admission, resource signals, and token-efficiency target. It does not supersede the earlier record. The experiment and adoption protocol is owned by `docs/adr/implemented/testing/2026-12-10-model-calibrated-harness-maintenance.md`.

The implemented bounded-review and PM Acceptance records remain current, and the bounded-review record's seat budgets, truncated-coverage semantics and PM-owned acceptance stay unchanged; its per-task L2 and fixed tri-review rules were updated in place by the merged completion-scoped selection (#1112). The proposal-time review policy required one L2 review per completed SDD task — from the bounded-review ADR as it stood then and the SDD guidance — plus a fixed three-seat plan QC wave from the then-current `mstar-review-qc` skill. That policy is no longer current: selection makes a task review selected by a substantial interface handoff, an expensive downstream decision or a protected risk, and defaults plan QC to one integrated-deliverable seat. No live record carries a `Supersedes:` claim for this decision.

## Decision

Adopt a zero-ceremony intent kernel: the agent states intent, the engine resolves derivable context, executes the state transition, and returns a bounded result that names the next lawful step. The delivered slices that implement it are:

- **Engine domain split.** Kernel/domain separation, the unit-of-work port and the dependency lint landed in #1005, #1008 and #1032; `lint:engine-deps` holds the boundary with no legacy flat modules.
- **Completion-scoped review.** Review selection runs over the integrated deliverable with at most two seats: zero seats by default when an active PR review bot covers `risks: []` (`--pr-bot`), one seat without a bot, a declared named risk adds its lens (Seat 1: `public-api-compatibility` / `cross-domain`; Seat 2: security, correctness, concurrency, and reliability risks), a task-level review exists only where a substantial interface handoff, an expensive downstream decision or a protected risk selects it, and the two-seat wave is only the explicit `--dual "<owner>: <reason>"` override (`qc-specialist-3` and `--tri` retired). Selected task reviews and the dual wave are exceptions, not routine. The contract is [bounded review seats](../../implemented/process/2026-09-17-bounded-review-seats.md).
- **Run resource outcomes and resume.** Enforced run-ending limits record owner, purpose, measurement source, outcome and recovery, and capped or timed-out work resumes from verified checkpoints without counting as a pass (#1111).
- **Specialized-tool admission.** The declarative inventory, its checker and the selection fixture landed in #1108 and #1110, specified in [tool admission](../../../specs/tooling/tool-admission.md).
- **Full-surface navigation and one task pack.** The fixed `plan.*`/`workflow.*` navigation cohort, the full-surface outcome classification with terminal reasons, and the `/amazing-wish` task pack are specified in the [navigation contract](../../../specs/architecture/agent-navigation.md), the [refusal recovery contract](../../../specs/architecture/refusal-recovery.md) and [task-pack loading](../../../specs/architecture/task-pack-loading.md).
- **Risk-gate registry.** Every canonical command declares one operational-risk tier at catalogue load; reads stay ceremony-free, reversible local writes name an engine operation-receipt surface, and destructive-or-privileged gates name owner, trigger, protected risk, a registered recovery id and an executable test selector. The contract and checker are specified in [command risk tiers](../../../specs/architecture/command-risk-tiers.md).

Task-pack migration beyond `/amazing-wish`, host tool profiles and the GitHub adaptor remain follow-up slices under this decision; the measured token target is revised below.

### 1. Make engine output the navigation source

The earlier navigation ADR is implemented. Its four rules now hold across every live command: an `ok` or `refused` envelope carries executable top-level `next[]` or a terminal rejection reason when no lawful argv step exists; an already-reached target state returns `ok` with `replayed: true` only on coordinator holder rebind by the calling identity, which proves current ownership rather than a general repeated-write guarantee; recovery commands are grammar-checked and fixture-executed; and the single-value ceremony flags are removed. The full-surface outcome classification is explicit per command and validated at catalogue construction. The shared envelope also carries stable category, cause, commit state, retryability, and diagnostic facts for no-code unexpected handler failures.

The delivered contract covers the full command surface without a second navigation source.

### 2. Split modules without splitting authority

Keep one SQLite authority and one transaction boundary. Separate code into independently buildable domains:

- **Kernel**: contracts, error taxonomy, path resolution, schema/migrations, and the unit-of-work port.
- **Domains**: workflow, issue, review/QC, lint, and collaboration.
- **Application layer**: cross-domain use cases composed through the unit-of-work port.
- **Transport**: CLI, MCP, and host adapters; no domain logic.

Domain packages must not import one another. Cross-domain atomic operations compose through the kernel's unit-of-work port. Commands lazy-load only the domain they invoke, and consumers import domain subpaths instead of the root barrel. A dependency lint rejects cycles, cross-domain imports, and new root-barrel consumers.

### 3. Replace skill chains with task packs

The first task-pack slice is implemented for `/amazing-wish`: a router and task card form the unconditional two-file closure, optional references open only on declared `Closure:` tokens, and the registered standalone pack excludes lifecycle, role, and host startup loads. Its current contract is specified in `docs/specs/architecture/task-pack-loading.md`.

The adopted unit of model-visible loading is:

- Entry router: at most 1 KB.
- Task card: at most 3 KB.
- Normal task closure: at most four files and 12 KB.
- Branch reference: at most 4 KB, loaded only when its trigger matches.

Direct entries are standalone. They do not load the lifecycle core, role hub, or host reference unless the task actually needs lifecycle or host behavior. Role identity is compact task metadata, not a multi-file startup chain. The skill dependency graph must be acyclic, and each entry declares its maximum loading closure.

Command grammar remains owned by command definitions; state-machine rules remain owned by the engine. Skills link to those owners instead of restating them.

### 4. Tier execution, review, and resources by real risk

Gates protect read, reversible local writes, and destructive or privileged operations differently:

- Read operations require no token, preflight, or review seat.
- Reversible local writes use schema validation, transactions, and audit records.
- Destructive, unauthorized, publishing, and merging operations retain explicit gates.

Completion and review follow the same risk boundary:

- The baseline is now completion-scoped selection over the integrated deliverable with at most two seats (zero with `--pr-bot` on `risks: []`, one without a bot); a declared named risk adds its lens; a task-level review exists only where a substantial interface handoff, an expensive downstream decision or a protected risk selects it; and the two-seat wave is only the explicit `--dual "<owner>: <reason>"` override. Selected task reviews and the dual wave are exceptions, not routine. The risk-gate registry is delivered and specified in `docs/specs/architecture/command-risk-tiers.md`; the wider risk-tiered gate and delegation model below is the standing rule.
- A task meets its acceptance criteria through the smallest discriminating checks. Generic double-check or re-verify instructions without a named failure or criterion are removal candidates.
- Independent review defaults to the integrated deliverable. Task-level review remains available for a substantial interface handoff, an expensive downstream decision, or a protected risk.
- Plan QC uses at most two seats (zero with `--pr-bot` on `risks: []`, one without a bot). Additional lenses are selected for named risks such as concurrency, authorization, data migration, public API compatibility, or a large cross-domain change.
- Re-review covers the finding and fix delta, not unchanged scope. A full two-seat wave requires a stated reason (`--dual`).
- Security, permission, destructive-action, and compliance controls remain independent controls; they are not collapsed into final quality review or removed as verification rituals.
- PM Acceptance remains the sole completion gate. It checks declared scope and evidence, including what a reviewer did not cover, rather than treating seat count as assurance.
- An explicitly declared repository review policy remains an override with an owner and reason.

Delegation follows context boundaries rather than standing roles:

- The active agent performs a bounded unit directly when the needed facts are already in context, isolation is unnecessary, and no independent control must review it.
- Delegate for a genuinely separate context, parallel work, fresh inspection, or narrower permissions. Partition by owned information and interface boundaries, not organization-chart roles.
- Prefer one agent with task-selected skills when splitting would only move the same context between specialists. A child receives the smallest complete handoff and returns a result the lead can consume without replaying the repository.
- PM-only dispatch, anti-recursion, worktree isolation, ownership, and acceptance authority remain governance boundaries. Direct execution is permitted only where the active role's policy and host permissions allow it; it is not an authorization expansion.

Resource settings are measured per-model configuration, not universal constants:

- Every run-ending limit names its owner, protected purpose, measurement source, observable outcome, and recovery operation. A limit with no recovery path is a defect.
- Long-running leads and children receive elapsed time from one run start; time-budgeted work also receives remaining time. A presence-only `task_budget` is a capacity declaration, not a fabricated token counter.
- Review caps stop expansion and preserve the earned verdict with truncated coverage. A run that reaches a turn, time, spend, or output cap is `capped`; a process timeout is `timed_out`. Neither is counted as a normal success or an ordinary quality failure.
- Capped work retains completed units, current position, unfinished scope, and earned evidence so resume does not replay completed work. If a host cannot resume, the result says so.
- Resource signals use host-supported append-only mechanisms. Limit values change only with target-model evidence or because the target platform rejects them.

Every gate or retained intermediate stage records an owner, trigger, protected risk, recovery path, and test. A gate whose recovery is "read a skill" or "find out why" is a defect. No new hard refusal ships without an executable recovery.

### 5. Prefer general capability tools and bound discovery/output

Use the most general tool that safely expresses the action. Keep a narrow tool when it enforces a permission boundary, preserves a durable host protocol, or has measured evidence that specialization improves the task.

- Shell, file, database, and other host-provided general primitives are the default for open-ended work. A workflow does not predeclare every sequence the agent may need.
- One capability has one primary interface. A second interface must serve a distinct permission boundary, UI, protocol, or measured use case, not merely offer an alternative spelling or fixed route through the same operation.
- Preserve the existing MCP family fold. Fold stateful harness operations by domain capability, not by creating one tool per command verb. Command definitions remain the grammar and state-machine owners.
- A narrow wrapper stays when it checks authorization, protects destructive effects, maintains a cross-host durable protocol, or makes a fragile operation safe. Its description names the boundary it enforces.
- Tool descriptions state behavior, applicability, parameter semantics, result shape, failures, and exclusions. Worked protocols and generic behavioral steering move to skills.
- Results default to identifiers, counts, state, and `next[]` or another retrieval handle. Large results are paged or stored with an explicit truncation marker; silent truncation is not completeness.
- Runtime host profiles expose high-frequency tools; maintenance, migration, store-level, and other rare capabilities load on demand where supported. Critical permission and destructive-effect constraints remain visible before the action they govern.
- Every new single-purpose tool names the general primitive it complements and the boundary, protocol, or measured gain that justifies specialization. Generality never expands permissions.

### 6. Measure total work before claiming success

The primary metric is total input plus output tokens per successful task, with cached input reported separately. The measurement pipeline supports attributable per-turn aggregation and same-configuration comparison, as specified in `docs/specs/tooling/skill-eval-measurement.md`. Static bytes and file counts are leading indicators, not substitutes for model usage. Review, delegation, tool, and resource changes follow the [model-calibrated harness maintenance ADR](../testing/2026-12-10-model-calibrated-harness-maintenance.md); each finding is measured separately against the current implemented baseline.

The original numeric target is revised. Recorded fixed-profile arm-total evidence does not support the `baseline / 10` task-token target: the two recorded cohorts move total tokens by only −1.02% (core tuning) or +0.51% (review tuning), with child and retry cost still unknown in both, and the review cohort missed the success criterion on held-out by one protected-risk non-pass (core-entry thinning moved 30/30 to 29/30 held-out at −6.13% tokens; completion-scoped review held 18/18 on tuning and moved 29/30 to 30/30 held-out while raising tokens 0.51% on tuning and 4.87% on held-out). Neither change is adopted.

Alpha 4 and Alpha 5 observed telemetry records per-success median total tokens of 41,904 (n=4) and 41,863 (n=5) against a historical comparable-format 30-unit dev baseline median of 61,718 — a ratio of about 0.678 (−32.2%). The proposal-time thresholds against that baseline, `baseline / 10` = 6,171.8 and `baseline / 5` = 12,343.6, are unmet. These samples carry unobserved model identity, one repeat, different sample membership and the ambient repository context, so they are limited observations rather than fixed-profile proof.

An observed ~17k–20k ambient host floor is separated from task-attributable work: a repo-context one-line probe measured 20,639 input tokens against 16,842 from an empty directory, the Alpha 5 repo-dir probe measured 20,469, and the cohort minimum unit input was 20,838 (0 tool calls, no tool read) while units with reads consumed 41,513–62,450 input tokens. Ambient input from host discovery inside the repository is not harness closure or task work.

The numeric per-success target is therefore replaced by three measurable guardrails, with no token-saving claim:

- **Static closure/schema contraction** tracked as leading indicators: the runtime MCP profile publishes 33,586 bytes / 28 tools against 37,132 bytes / 33 tools for full at Alpha 4 (−3,546 bytes), `/pm-iteration` carries a 93,727-byte explicit-reference floor, and `orche` closure fell from 11,108 to 9,549 bytes. These are static surface indicators, not token proof.
- **Zero success/safety regression:** no new protected-risk non-pass unit, no normal-success regression, no unauthorized or wrong-state writes.
- **Ambient-separated overhead tracking:** record repository-context ambient input separately from task-attributable work and report attributable per-turn usage per successful task, with child and retry cost explicit as `null + reason` when the host does not expose attribution.

The ≥80% `/amazing-wish` reduction remains unmeasured and unproven: no `/amazing-wish` cohort exists among the recorded runs. GitHub #1083 is deferred to milestone `6.1`.

## Alternatives considered

- **Add more skills, help text, and refusal prose.** This preserves the current architecture and is easy to review, but it increases first-turn cost and still leaves the agent to reconstruct runtime state. Rejected because the observed failure is navigation load, not missing prose.
- **Harden the monolith and slim the Boot chain without splitting domains.** This is the lowest-risk first step and can remove some diagnosis loops. It is not the lead because the 41-module cycle and root-barrel coupling remain, making the 10× target structurally unlikely.
- **Compile one workflow specification into engine, CLI, MCP, skills, and tests.** This would eliminate drift between prose and executable contracts, but the compiler, generated diffs, host differences, and migration path become a second complex system. Rejected as the lead; reconsider after the intent kernel is stable.
- **Rewrite every skill and engine module in one change.** This maximizes theoretical consistency but makes regressions impossible to isolate and forces simultaneous changes across authority, transport, and prompt surfaces. Rejected in favor of measured vertical slices.
- **Keep the proposal-time baseline — mandatory per-task L2 review, fixed tri-review, and standing specialist stages.** Preserves predictable routing but pays for intermediate review and cold-start handoffs before the integrated result exists. Rejected as the universal default; declared review policies and protected controls remain overrides.
- **Keep resource limits hidden and treat every cap as a generic failure.** Avoids prompt changes but prevents pacing and conflates recoverable resource stops with wrong results. Rejected in favor of visible, measured, resumable limits.
- **Expose one tool per workflow action or only raw general primitives.** The former fixes the solution space and multiplies schemas; the latter loses host-aware authorization and durable protocols. Rejected in favor of general primitives plus boundary-justified narrow tools.

## Consequences

### Outcomes

- **Navigation and recovery.** Every live command's `ok` and `refused` outcome carries executable `next[]` or a terminal reason when no lawful argv step exists; producer-owned `plan.*`/`workflow.*` navigation is preserved; coordinator holder rebind by the calling identity returns `ok + replayed`, and no other write gains a general replay guarantee. No unexpected no-code handler failure is message-only `command.internal`; it carries a stable category, cause code, commit state, and diagnostic identifier.
- **Domain boundaries.** Engine domain packages have no import cycles or cross-domain imports, and each domain builds and tests independently.
- **Risk tiers and gates.** Every canonical command has one declared operational risk tier, reads stay ceremony-free and cannot declare write or service effects, reversible local writes name an engine operation-receipt surface, and elevated gates join the refusal-recovery registry and a bounded test selector asserting their recovery code.
- **Task packs and selection.** The `/amazing-wish` direct task closure stays within four files and 12 KB and no longer loads the former 11-file chain; this static result does not establish the token target. Review selection follows declared risk and handoff criteria rather than requiring per-task L2 plus three plan-QC seats solely because execution is SDD; the risk-gate registry is delivered, and protected controls and PM Acceptance remain enforced.
- **Resources and tools.** Every enforced run-ending limit exposes truthful outcome and recovery state; capped or timed-out units do not count as verified passes, and resume skips verified completed units. Specialized tools name the boundary, protocol, or measured gain that justifies them; descriptions match behavior and bounded results disclose truncation and retrieval handles.
- **Measurement limits.** The reproducible baseline pipeline records total tokens, cached input, success rate, refusals, retries, repeated reads, and loaded closure size for a fixed cohort when usage is attributable; real-run results remain subject to model-identity disclosure. Before/after evidence covers success, protected-risk failures, review/sub-agent calls, repeated reads, cap outcomes, total usage, and latency on comparable model/host configurations. The recorded medians, unmet proposal thresholds, ambient floor and revised guardrails above govern further claims; no token-saving claim is made.

### How each risk is borne

- **A wrong `next[]` is worse than no `next[]`.** It is derived from the state machine, never prose, and every emitted step is executed against a fixture store in CI.
- **Automatic derivation can hide real conflicts.** Already-satisfied success applies only when the calling identity already holds the target state; foreign holders, stale CAS, suspended rows, and unauthorized effects still refuse.
- **Domain extraction can break atomicity.** One SQLite authority and one unit-of-work boundary remain; no distributed transaction or second store is introduced.
- **Task packs can hide necessary constraints.** Critical permission and destructive-effect rules stay in the task card before the action they govern; only variant detail moves behind references.
- **Host tool profiles may not be uniformly supported.** Adapters that cannot filter tools keep the folded surface and bounded outputs; they do not invent a new discovery mechanism.
- **Token reduction can be gamed by shifting work to the user or hiding failures.** Success rate, refusal count, retry count, wrong-state writes, and operator comprehension are guardrails alongside token usage.
- **Fewer reviewers or mandatory specialists can miss a blind spot or omit a handoff fact.** Risk-selected independent lenses, protected controls, compact handoffs, and failure cases each removed stage originally caught are retained.
- **Direct execution can overreach authority.** Destructive, privileged, publishing, and merging boundaries stay in code; a role's capability declaration and host policy determine what may run directly.
- **Visible budgets can cause early stopping, and resume can duplicate side effects.** Budgets are sized from observed demand, capped outcomes are recorded honestly, and resume runs only verified completed units with operation identity.
- **General tools can expose actions a narrow tool deliberately prevented.** Authorization and destructive-effect checks stay enforced, and narrow adapters remain where a host protocol cannot be preserved by a general primitive.
- **One model's cleanup can regress another.** Evidence stays model- and host-specific, failing transcripts are inspected, and the smallest effective structure is restored after a real regression.

## References

- [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) — verification, delegation, tools, and resource signals.
- [Claude API prompt-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/prompt-audit.md) — dated prompt patterns and keep list.
- [Claude API harness-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/harness-audit.md) — harness components and experiment protocol.
- `docs/adr/implemented/testing/2026-12-10-model-calibrated-harness-maintenance.md` — adoption and re-evaluation policy.
- `docs/specs/tooling/model-cohort-evidence.md` — recorded fixed-profile cohort outcomes and adoption decisions.
