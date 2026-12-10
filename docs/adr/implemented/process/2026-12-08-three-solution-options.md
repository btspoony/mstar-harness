# ADR: Owner-facing solutions arrive as the tiers the problem has (one to three)

Status: implemented — the tier set and the separation of recommendation from choice are the standing rule whenever an implementation proposal has two or three meaningful alternatives; a one-tier problem completes honestly, with no choice question and no authorization implied.
Date: 2026-12-08
Scope: how a proposed implementation solution reaches its owner for selection, and which parts of the harness may present alternatives.

## Problem

Agents proposed the smallest change and then asked whether to proceed. The presentation itself made the decision: only one scope was on the table, the question read as approval of it, and the alternatives that would have been cheaper to operate or more durable to maintain were never shown. GitHub issue #1014 records the behavior. The harness caused it in three places that reinforced each other: `clarify` asked each question with a recommended answer, the architect's plan template carried two unlabelled options plus a `Selected Approach`, and `mstar-coding-behavior` states minimality (`first option that fully works`, `smallest complete change`) without saying where that rule stops. Applied together, they read as "propose the minimal plan, recommend it, and ask for approval" — a decision made before the person who owns the outcome sees the tradeoffs.

The constraint that motivates the fix is the one the issue names: minimizing diff size is an engineering constraint, not a substitute for a product decision. It has to keep governing implementation, so the fix cannot be "think bigger"; it has to say where selection ends and execution begins.

## Decision

A solution the owner will choose between meaningful alternatives is presented as the tiers the problem has — two or three — all visible before the owner is asked anything: **A — minimal complete** (smallest change that fully solves the stated problem), **B — best practice** (durable approach from established patterns, without scope the problem does not yet need), and **C — most ambitious** (highest upside, with its wider scope and risk stated rather than implied). Each tier carries includes, excludes, impact, risks and implementation cost; an inapplicable field is written `N/A — <reason>`.

The recommendation is written in its own line and never merged with the selection: `Recommendation: B` beside `Owner choice: pending` is a complete state, and the proposing role never chooses the tier itself. Where two or three meaningful tiers exist, the proposal ends by asking the owner to choose a direction, not by requesting approval of a preselected tier. Where only one tier exists, the proposal is that change with its five fields and its recommendation, records `Owner choice: N/A — no alternatives; recommendation is not authorization`, and asks for no choice: completing honestly there is the deliverable, and presenting the change is not authorization to build it. The choice is recorded as a tier and date in the artifact's existing text: the `Owner Choice` line the `architect` Prepare & Plan output already carries, or, in a main plan whose template carries neither that line nor a decisions section, the same confirmation in its existing `Goal` or `Architecture` prose. Where no decision artifact exists at all, the same record lives in the conversation itself and is reused from there. It is a record written after the owner names the tier, not a schema field or a section every plan must add.

A settled direction is reused; it re-opens only on a materially new tradeoff (changed requirement, new constraint, or evidence the settled tier cannot carry the work), and the re-opening names which one changed. Where the tiers cannot differ meaningfully, the proposal says so and states the real bound instead of inventing scope to fill a tier; a one-tier set is a finished answer, not an unfinished comparison. Minimality continues to govern implementation inside the selected tier.

`mstar-solution-options` is the only statement of this rule, loaded on owner-facing implementation advice — a single recommendation included — rather than through a phase gate. `mstar-phase-gates` § Prepare (`clarify`) points at it; `project-manager` reads it before presenting, `architect` and `product-manager` templates carry its shape, the shared leaf boundary points at it, and `mstar-coding-behavior` records where its minimality rule stops. Audit findings, `wish` exploration arms and iteration direction candidates keep their own formats: they report or explore, they do not propose a build to be selected.

## Alternatives considered

- **Keep minimal-only proposals.** Rejected: it is the reported defect. The presentation decides before the owner can, and the missing tiers are exactly the ones a durable or higher-upside choice would come from.
- **Two tiers, minimal and ambitious.** Rejected in the issue itself: it drops the durable middle, so the choice degenerates into "small or big" and the best-practice option — the one most often correct — is never on the table.
- **Exact scope deltas per tier — sizes, file counts, a computed cost model.** Rejected: no tier can be sized before the design exists, the numbers would be invented, and a fabricated delta reads as evidence. Tier membership plus the five qualitative fields is what a selector can actually judge.
- **A fourth "do nothing" tier.** Rejected: the option set is for work already agreed to be done; a proposal that should not happen yet belongs in `clarify` or the plan's roadmap, not as a peer of three implementation tiers.
- **Engine-enforced proposal objects — a store row per option with a selected flag.** Rejected: it adds a decision state machine, a schema and a lifecycle for something a plan already records in one existing line or sentence, while a leaf can neither write execution state nor be trusted to fill it. The rule is prose-owned because the tiers are judged, not matched.
- **Reframe `wish` and audit into the same three tiers.** Rejected: those arms are read-only exploration and ranked findings. Forcing them into a selectable build proposal erases the distinction between "what could this be" and "which of these do we build".

## Consequences

- An owner-facing proposal with real alternatives now costs up to three tiers of writing instead of one plan, and a one-tier problem states its bound and carries one change's five fields. A genuinely small change must say why its tiers collapse rather than skipping that statement, so a short proposal exists only when it names its bound.
- The recommendation keeps its place, so the change is not a ban on advice — only a ban on letting advice absorb the decision.
- The contract is process, not a gate. Nothing fails a change for presenting one tier; review asks for the option set, and the pressure scenarios in the change record the expected behavior. Static checks cannot establish that a model surfaces alternatives in conversation, and are not reported as if they did.
- `mstar-coding-behavior` now carries a boundary in its own words rather than a reference, because it is a standalone skill that must not require a lifecycle topic. The duplicated *meaning* is deliberate; the authoritative statement remains this contract.
- If a future requirement needs per-option records — an approval trail, option-level analytics — that is a new decision with its own record, not an extension of this one.
