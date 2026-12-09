# ADR: Direct role startup loads identity and task-selected capabilities

Status: implemented — the reviewed capability-pack loader/closure and isolated decision observations establish this direct-startup decision; live-host and general model behavior remain unverified.
Date: 2026-12-09
Scope: direct entry startup, role identity loading, capability selection and lifecycle escalation.

## Problem

Every leaf role currently pays for a shared startup layer before it reads its assignment: the lifecycle core, the role-selection hub, the entry contract, host discovery and often dispatch guidance. Much of that material is irrelevant to a bounded direct unit. The repeated text also makes a role shell look like a second role definition even though the actual mission and constraints live elsewhere.

The startup problem is not a lack of rules. It is the absence of a narrow boundary between **identity** (who this agent is and what it may never do), **capability** (what this task permits it to load) and **lifecycle authority** (what only PM or another explicitly authorized owner may do). Loading all three for every role spends context without improving the decision the role must make.

A second problem is capability drift. Removing unrelated loads by intuition can remove a constraint that reviewer, QC or ops legitimately needs from a shared skill. Role isolation therefore needs an explicit capability boundary rather than a shorter list of globally trusted skills.

## Decision

The direct entry is a startup protocol rather than a second lifecycle router:

1. The View resolves from an explicit role binding when one exists; otherwise it is inferred from the request shape. An explicit binding always wins and is never re-routed.
2. The loader validates the role against the canonical role inventory. An unknown role or malformed binding fails closed and names the correction.
3. The loader loads only the role's identity boundary: mission, owned outputs, permissions, anti-recursion rules and the direct invocation contract.
4. The loader resolves the task's allowed capability closure from the role package and loads only the capabilities the current action needs.
5. The unit executes one bounded unit, returns its evidence and stops. Plan creation, workflow mutation, Done and delivery-chain work escalate to the lead entry.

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

The declaration is encoded as the shipped machine-readable capability asset (`skills/mstar-roles/references/capability-declarations.json`). This record fixes the ownership and load semantics; serialization stays replaceable without changing them.

### Thin direct entry

`drt` remains the single direct entry. Its body contains only role resolution, capability selection, bounded execution and escalation. It does not duplicate the full entry contract, role inventory tables, host detection table or completion templates. Those stay with their owners and are loaded only when needed.

The direct contract still owns Mode, Authority, Exit and escalation semantics. Role packages cannot override them. The loader fails closed when a role declaration contradicts the direct contract.

Every shipped leaf/direct route uses this loader; the OpenCode PM lead Boot is explicitly outside this direct-startup decision. No alternate legacy loader preserves the old unconditional direct startup path. Existing role ids remain stable. Shared leaf boundaries are split into always-loaded identity invariants and task-selected optional material rather than copied into each role.

## Alternatives considered

- **Keep the current Boot chain and shorten individual skill files.** Rejected: it leaves every role paying for the same global map and makes unrelated edits determine startup cost.
- **Remove core, roles and host text by convention without a capability declaration.** Rejected: it relies on each role author to remember every legitimate dependency and gives no way to detect an accidental cross-role load.
- **Give every role its own complete copy of shared rules.** Rejected: it creates immediate drift in safety, verification and anti-recursion semantics.
- **Load every role skill and let the model ignore unrelated material.** Rejected: selection still occurs in model context, which is the cost this decision removes.
- **Make direct units load the complete lifecycle core.** Rejected: it repeats the current problem and invites direct sessions to absorb coordinator authority.

## Consequences

The project is committed to the identity/capability/lifecycle boundary as the direct-startup contract, with the capability declaration as the machine-checkable authority for selected targets and chapters.

The reviewed loader and closure tests establish these selection and authority rules for the shipped corpus:

- An explicit role selects only that role's identity and the capabilities selected for its current task; an unbound request still resolves a valid View from its request shape.
- Role capabilities, chapter selections and triggers are machine-checkable; undeclared or cyclic loads fail closed.
- Direct Mode, Authority, Exit, anti-recursion and escalation semantics remain unchanged; lifecycle, Done and delivery-chain work cannot be performed by a direct role and names the lead route when requested.
- Every shipped leaf/direct route uses this loader, while the OpenCode PM lead Boot is excluded as a separate lead profile; no legacy unconditional direct/leaf startup path remains.

Isolated decision observations sample bounded-unit behavior: identity and permissions were explicit, and lifecycle escalation was refused in those scenarios. They are decision-point observations, not execution proof, and they do not establish that every constraint was behaviorally exercised. Live-host execution, general model compliance and token efficacy remain unverified; closure measurements show reduced loaded bytes, not proven token savings.

Risks and how each is borne:

- **A missing capability can make a correct role behave incorrectly.** Each migration step pairs its closure test with a behavioral scenario that exercises the omitted dependency's decision point.
- **A machine-readable declaration can drift from prose identity.** Validation compares declarations with canonical role references and rejects unknown targets; review remains responsible for semantic completeness.
- **Chapter-level selection may be too coarse for some skills.** Only sections with materially different role consumers are split; skills that are already narrow receive no new abstraction.
- **Direct sessions may over-escalate to recover a missing local rule.** Refusal text names the missing input or lead prerequisite, and regression cases cover ordinary bounded work that remains direct.
- **Token savings may be overstated by counting files alone.** Loaded bytes and observed usage are reported separately; a smaller closure is not equated with proven token efficacy, and no token-saving claim is made.
