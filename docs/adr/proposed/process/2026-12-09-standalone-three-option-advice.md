# ADR: Owner-facing advice uses one standalone three-option contract

Status: proposed — the standalone advice contract is selected, but the existing phase-gate copy and its references have not been migrated.
Date: 2026-12-09
Scope: owner-facing implementation advice across lead, direct, architecture and product roles.

## Problem

The three-option rule exists, but its owning file sits under `mstar-phase-gates` and its explicit trigger sits inside Prepare/clarify. A direct role, an architecture conversation or a product discussion can therefore need the rule without entering that phase. Loading a phase-gate skill just to obtain an advice contract also imports unrelated lifecycle material.

The rule is not a phase gate. It governs how a choice is presented whenever an agent asks an owner to select an implementation direction. Its current location makes a general communication obligation look like a conditional lifecycle step and leaves reachability to incidental references in role files.

Moving the rule must preserve its substance: three meaningful tiers, qualitative scope and risk, a separate recommendation, owner choice, reuse of settled decisions and an honest bound when tiers cannot differ. The goal is independent reachability with less loading, not a shorter slogan.

## Proposal

Create one standalone skill, `mstar-solution-options`, as the sole authoritative statement of the owner-facing three-option contract.

The skill triggers when an agent is about to ask the owner to choose an implementation direction, approve one of several scopes, or reopen a settled direction because a material tradeoff changed. It applies regardless of entry mode or role. It does not trigger for audit findings, read-only exploration arms, routine execution inside an approved scope or iteration roadmap selection.

The contract retains:

- **A — minimal complete:** the smallest change that fully solves the stated problem.
- **B — best practice:** the recommended durable approach without unrequested scope.
- **C — most ambitious:** the highest-upside approach with wider scope, cost and risk stated.
- Includes, excludes, impact, risks and agent-oriented effort for each meaningful tier.
- A standalone recommendation line and a separate owner-choice record.
- Reuse of an already settled direction; reopening names the changed requirement, constraint or disproving evidence.
- An explicit bound when tiers would be identical or invented. The rule forbids padding, not honest collapse.

The choice is recorded in the artifact's existing decision prose after the owner answers. No new plan section, store object or approval state machine is introduced.

### Ownership and references

`mstar-phase-gates` keeps only a pointer at its former trigger point. It does not keep a second copy or an alternative summary. PM, architect, product-manager and the shared leaf boundary point to the standalone skill. Their own templates may show the expected output shape but do not redefine the tiers.

The existing implemented ADR for three-option advice is updated in the same change to name the new owner. Its decision and alternatives remain; only the ownership sentence changes. No second decision record is needed because this proposal changes the location and reachability of an existing rule, not the rule itself.

### Loading behavior

The skill is task-selected, not part of every role's unconditional preset. A role loads it when preparing owner-facing advice. A host or loader may advertise it to relevant roles, but role identity does not cause it to load on every startup.

The standalone skill must not require `mstar-phase-gates`, lifecycle state, a plan row or a store. It is a communication contract and remains usable by direct roles and non-lifecycle conversations.

### Verification

The implementing change must provide:

- A reference check proving that one canonical file owns the contract and phase gates contain only a pointer.
- Positive trigger scenarios for PM Prepare, direct implementation advice, architecture and product discussions.
- Negative scenarios for audit findings, `wish` arms, already selected execution scope and roadmap shortlisting.
- A scenario proving that a settled choice is reused and a materially changed tradeoff reopens it with the change named.
- A scenario proving honest collapse instead of three fabricated tiers.
- Before/after loaded-closure evidence showing that obtaining the contract no longer loads phase-gate material.
- Behavioral review of actual proposals against all retained semantics.

Static checks prove ownership and reachability declarations. They do not prove that a model always presents alternatives; pressure scenarios and review carry that evidence.

## Alternatives considered

- **Keep the contract under phase gates and add more role references.** Rejected: it leaves general advice dependent on a lifecycle topic and repeats the loading problem.
- **Inline the full rule into every role.** Rejected: immediate drift and higher startup cost.
- **Reduce the rule to “always give three options.”** Rejected: it loses meaningful tiers, recommendation separation, settled-choice reuse and the honest bound.
- **Make the engine enforce an option object and selected flag.** Rejected: the decision is prose judgment, and a leaf cannot own lifecycle state merely to present advice.
- **Apply the same selectable tiers to audits and exploration.** Rejected: ranked findings and exploratory arms are not implementation choices and have their own report contracts.

## Acceptance criteria

- One standalone skill is the canonical owner-facing three-option contract.
- Every role and entry that can propose implementation work can reach it without loading phase gates.
- The complete existing semantics, including recommendation separation and honest collapse, are preserved.
- Phase gates contain only a pointer and do not retain an alternate rule.
- The existing implemented ADR names the new canonical owner.
- No plan row, store object, new section or approval state machine is added.
- Positive, negative, settled-choice and reopened-choice scenarios pass with loaded-closure evidence.

## Risks

- **Independent reachability may still depend on model triggering.** The description names advice actions explicitly, and relevant role entry points retain a concise pointer; behavioral scenarios test actual presentation.
- **Authors may duplicate a simplified rule back into role text.** Duplication review and canonical-reference checks reject a second definition.
- **Moving the file may break existing links.** All inbound references and the ADR ownership sentence move in the same change.
- **Token measurement may confuse skill bytes with saved startup cost.** Report both the standalone skill size and the removed phase-gate load, and keep model-usage claims separate.
