# ADR: Direct role startup loads identity and task-selected capabilities

Status: proposed — this layer ships the capability declaration schema, the canonical inventory and the loader API; the runtime cutover (drift validation, direct-unit entry, role manifests and host shells) lands in the next startup-contract layer.
Date: 2026-12-09
Scope: direct entry startup, role identity loading, capability selection and lifecycle escalation.

## Problem

Every leaf role currently pays for a shared startup layer before it reads its assignment: the lifecycle core, the role-selection hub, the entry contract, host discovery and often dispatch guidance. Much of that material is irrelevant to a bounded direct unit. The repeated text also makes a role shell look like a second role definition even though the actual mission and constraints live elsewhere.

The startup problem is not a lack of rules. It is the absence of a narrow boundary between **identity** (who this agent is and what it may never do), **capability** (what this task permits it to load) and **lifecycle authority** (what only PM or another explicitly authorized owner may do). Loading all three for every role spends context without improving the decision the role must make.

A second problem is capability drift. Removing unrelated loads by intuition can remove a constraint that reviewer, QC or ops legitimately needs from a shared skill. Role isolation therefore needs an explicit capability boundary rather than a shorter list of globally trusted skills.

## Proposal

Make the direct entry a startup protocol rather than a second lifecycle router:

1. Resolve the View from an explicit role binding when one exists; otherwise infer it from the request shape. An explicit binding always wins and is never re-routed.
2. Validate the role against the canonical role inventory. An unknown role or malformed binding fails closed and names the correction.
3. Load only the role's identity boundary: mission, owned outputs, permissions, anti-recursion rules and the direct invocation contract.
4. Resolve the task's allowed capability closure from the role package. Load only the capabilities the current action needs.
5. Execute one bounded unit, return its evidence and stop. Plan creation, workflow mutation, Done and delivery-chain work escalate to the lead entry.

Each role package has one canonical role reference and one capability declaration. The declaration is a small machine-readable list alongside the prose identity, not a new execution store. It records allowed skill targets, optional chapter selections, load triggers and delegation permission. Unknown capability targets, cyclic role references and undeclared cross-role loads are invalid.

The capability model distinguishes three load classes:

- **Identity-owned**: rules that define the role and always load with it.
- **Task-selected**: methods loaded only when the assignment or request names their trigger.
- **Escalation-only**: lifecycle, authorization, planning and delivery material loaded only after the direct unit stops and hands off.

The lifecycle core is not an unconditional direct dependency. A direct unit retains its authority and verification boundaries through the compact direct contract and the role identity. If the unit needs lifecycle authority, it stops and enters the lead route; it does not silently expand into a coordinator.

Shared skills may serve multiple roles only through an explicit selection. For example, implementation, review and operations roles may select different sections of `mstar-coding-behavior`; none receives the whole skill merely because it shares a name with another role. QC and review keep the evidence rules their judgments require, and ops keeps its runtime verification rules.

The role-selection hub remains the canonical inventory and validation owner, but it is not a mandatory full-text startup document for every already-bound role. The loader reads the same inventory data without requiring the model to load the hub's routing prose.

### Role package shape

A role package contains:

- `identity`: the canonical prose boundary and anti-recursion rules.
- `capabilities`: an explicit list of allowed skill targets and chapter selections.
- `triggers`: the observable task facts that open each optional capability.
- `delegation`: forbidden by default; allowed only through an explicit caller grant.
- `references`: detailed methods loaded after their trigger.

The exact file encoding and loader API belong to the implementing plan. This ADR fixes the ownership and load semantics, not a serialization format.

### Thin direct entry

`drt` remains the single direct entry. Its body contains only role resolution, capability selection, bounded execution and escalation. It does not duplicate the full entry contract, role inventory tables, host detection table or completion templates. Those stay with their owners and are loaded only when needed.

The direct contract still owns Mode, Authority, Exit and escalation semantics. Role packages cannot override them. The loader must fail closed when a role declaration contradicts the direct contract.

### Migration boundary

Migrate every shipped role and every host shell in the same cutover. Keep no alternate legacy loader that preserves the old unconditional startup path. Existing role ids remain stable; their files and package declarations move without renaming the public role identities.

The declaration schema, the canonical inventory and the loader API ship in this layer as data plus operations with no consumer: editing a declaration changes no behavior yet. Their entry points — the drift check and the direct-unit loader call — belong to the next startup-contract layer, and this layer stubs no consumer to stand in for them.

The migration must account for shared leaf boundaries currently referenced by all non-PM roles. Those boundaries are split into always-loaded identity invariants and task-selected optional material, rather than copied into each role.

### Verification

The implementing change must provide:

- A startup-closure assertion for each role and representative task class, naming every loaded file and rejected undeclared load.
- Positive tests for explicit role binding, request-shaped inference and unknown-role refusal.
- Tests proving that an unrelated role capability is not loaded and that an explicitly allowed shared chapter is loaded.
- Tests proving that lifecycle, Done and delivery requests stop at the direct boundary and name the lead route.
- Before/after evidence on fixed prompt scenarios showing the loaded closure reduction and preserved decisions, permissions and evidence behavior.
- Regression coverage for all host shell generators and installed skill resolution.

Static closure assertions establish what the loader selects. They do not by themselves establish model compliance; the behavioral regression evidence remains required.

## Alternatives considered

- **Keep the current Boot chain and shorten individual skill files.** Rejected: it leaves every role paying for the same global map and makes unrelated edits determine startup cost.
- **Remove core, roles and host text by convention without a capability declaration.** Rejected: it relies on each role author to remember every legitimate dependency and gives no way to detect an accidental cross-role load.
- **Give every role its own complete copy of shared rules.** Rejected: it creates immediate drift in safety, verification and anti-recursion semantics.
- **Load every role skill and let the model ignore unrelated material.** Rejected: selection still occurs in model context, which is the cost this decision removes.
- **Make direct units load the complete lifecycle core.** Rejected: it repeats the current problem and invites direct sessions to absorb coordinator authority.

## Acceptance criteria

- A direct session with an explicit role loads only that role's identity and the capabilities selected for its current task.
- An unbound direct request still resolves a valid View from its request shape.
- Role capabilities, chapter selections and triggers are machine-checkable; undeclared or cyclic loads fail closed.
- Direct Mode, Authority, Exit, anti-recursion and escalation semantics remain unchanged.
- Lifecycle, Done and delivery-chain work cannot be performed by a direct role and names the lead route when requested.
- Every shipped role and host shell uses the new loader; no legacy unconditional startup path remains.
- Startup closure and behavioral regressions demonstrate reduced loading without losing role-specific constraints.

## Risks

- **A missing capability can make a correct role behave incorrectly.** Each migration step pairs its closure test with a behavioral scenario that exercises the omitted dependency's decision point.
- **A machine-readable declaration can drift from prose identity.** One validation compares declarations with canonical role references and rejects unknown targets; review remains responsible for semantic completeness.
- **Chapter-level selection may be too coarse for some skills.** Split only the sections with materially different role consumers; do not create a new abstraction for skills that are already narrow.
- **Direct sessions may over-escalate to recover a missing local rule.** Refusal text names the missing input or lead prerequisite, and regression cases cover ordinary bounded work that must remain direct.
- **Token savings may be overstated by counting files alone.** Report loaded bytes and observed usage separately; do not equate a smaller closure with proven token efficacy.
