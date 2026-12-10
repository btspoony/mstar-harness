# ADR: Owner-facing advice uses one standalone option contract

Status: implemented — `mstar-solution-options` is the sole owner of the owner-facing option contract; the phase gate keeps one pointer.
Date: 2026-12-09
Scope: owner-facing implementation advice across lead, direct, architecture and product roles.

## Problem

The owner-facing option rule exists, but its owning file sat under `mstar-phase-gates` and its explicit trigger sat inside Prepare/clarify. A direct role, an architecture conversation or a product discussion could therefore need the rule without entering that phase. Loading a phase-gate skill just to obtain an advice contract also imported unrelated lifecycle material.

The rule is not a phase gate. It governs how a choice is presented whenever an agent asks an owner to select an implementation direction. Its former location made a general communication obligation look like a conditional lifecycle step and left reachability to incidental references in role files.

Moving the rule had to preserve its substance: the meaningful one/two/three tiers the problem actually has, qualitative scope and risk, a separate recommendation, owner choice, reuse of settled decisions and an honest bound when tiers cannot differ. The goal is independent reachability with less loading, not a shorter slogan.

## Decision

`mstar-solution-options` is the sole authoritative statement of the owner-facing option contract.

The skill triggers when an agent is preparing or presenting owner-facing implementation advice — a single implementation recommendation or a choice between scopes — or is reopening a settled direction because a material tradeoff changed. It applies regardless of entry mode or role. It does not govern audit findings, read-only exploration arms, routine execution inside an approved scope or iteration roadmap selection.

The contract retains the meaningful one/two/three-tier set the problem actually has, subject to Honest bounds:

- **A — minimal complete:** the smallest change that fully solves the stated problem.
- **B — best practice:** the recommended durable approach without unrequested scope.
- **C — most ambitious:** the highest-upside approach with wider scope, cost and risk stated.
- Includes, excludes, impact, risks and agent-oriented effort for each present tier.
- A standalone recommendation line and a separate owner-choice record — written `Owner choice: N/A — no alternatives; recommendation is not authorization` when only one tier exists.
- Reuse of an already settled direction; reopening names the changed requirement, constraint or disproving evidence.
- An explicit bound when tiers would be identical or invented. The rule forbids padding, not honest collapse.

The choice is recorded in the artifact's existing decision prose after the owner answers — or in the conversation itself when no decision artifact exists. No new plan section, store object or approval state machine is introduced.

`mstar-phase-gates` § Prepare (`clarify`) keeps one pointer at its former trigger point. It keeps no second copy or alternative summary. PM, architect, product-manager and the shared leaf boundary point to the standalone skill; their own templates may show the expected output shape but do not redefine the tiers. The implemented record for the original three-option rule moved its ownership in this same change: its decision names `mstar-solution-options` instead of the phase-gate reference, and its tier clause was widened from a mandatory three to the meaningful one to three tiers the problem has — a one-tier problem completes honestly, records no choice question and implies no authorization. Its alternatives are unchanged.

The skill is task-selected, not part of every role's unconditional preset. The selector declarations for roles that can propose implementation work carry an `owner-choice` trigger, so the contract is reachable without a lifecycle topic once a loader consumes them. The standalone skill requires no `mstar-phase-gates`, lifecycle state, plan row or store, and it carries its own agent-oriented cost bands rather than requiring the shared effort reference. Role identity does not cause it to load on every startup.

## Alternatives considered

- **Keep the contract under phase gates and add more role references.** Rejected: it leaves general advice dependent on a lifecycle topic and repeats the loading problem.
- **Inline the full rule into every role.** Rejected: immediate drift and higher startup cost.
- **Reduce the rule to “always give three options.”** Rejected: it loses meaningful tiers, recommendation separation, settled-choice reuse and the honest bound.
- **Make the engine enforce an option object and selected flag.** Rejected: the decision is prose judgment, and a leaf cannot own lifecycle state merely to present advice.
- **Apply the same selectable tiers to audits and exploration.** Rejected: ranked findings and exploratory arms are not implementation choices and have their own report contracts.

## Consequences

One canonical file now owns the contract. The phase gate keeps only a pointer, the former phase-gate copy and its skill-budget entry are retired, and inbound role references follow the standalone path. What this layer delivers is that ownership and reachability: the skill, its role and phase-gate pointers, and the selector declarations that name an `owner-choice` trigger. No drift check and no direct-unit loader consumes those declarations here, so nothing is enforced at runtime yet; the enforcement that selects the closure belongs to the next startup-contract layer.

Later changes must keep the retained semantics — meaningful tiers, recommendation separation, settled-direction reuse, material reopening and honest collapse. A change that drops one of them needs its own decision record. The choice stays a record in existing prose, never a new section, store object or approval state.

The costs and their bearers:

- **Independent reachability still depends on model triggering.** The skill description names the advice actions explicitly and the role entry points keep a concise pointer; pressure scenarios observe actual presentation. Static checks prove ownership and reachability declarations, not that a model always presents alternatives.
- **Authors may duplicate a simplified rule back into role text.** Canonical-reference checks and review reject a second definition.
- **Moving the file can break links.** All inbound references and the original ADR's ownership sentence moved in the same change.
- **Token claims can confuse skill bytes with saved startup cost.** The standalone skill size and the removed phase-gate load are reported separately, and model-usage claims stay separate from static file sizes.

End-to-end model selection and honest collapse remain unestablished: static ownership and reachability checks do not prove that a model triggers this contract or consistently presents the meaningful tiers. No completed collapse acceptance is claimed.

The predecessor proposal's acceptance criteria are met only in part, and what this layer cuts is recorded rather than dropped with it. Delivered: the canonical owner, the pointer-only phase gate, the migrated inbound references, the retained semantics, the implemented record naming the new owner, and no new plan row, store object, section or approval state. Deferred to the startup-contract layer that consumes the selector declarations, and therefore not claimed as delivered here: **loaded-closure enforcement** — before/after evidence that obtaining the contract no longer loads phase-gate material through a real loaded closure; **end-to-end trigger and collapse evidence** — positive, negative, settled-choice and reopened-choice scenarios showing a model triggers the contract, reuses a settled choice and collapses honestly; and **per-role reachability evidence** — every role and entry that can propose implementation work reaching the contract, which this layer declares but does not measure.
