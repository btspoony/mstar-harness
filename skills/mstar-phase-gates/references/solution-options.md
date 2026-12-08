# Solution options presented to the owner

This reference owns how an implementation solution reaches the owner for selection. It applies when the work is not yet scoped — the proposing role writes the option set, the owner selects, and only the selected tier becomes the plan's confirmed design. It is triggered from `mstar-phase-gates` § Prepare (`clarify`) and cited by the roles that propose solutions; implementation inside a selected tier is governed elsewhere (§ Not this contract).

## The three options

Every solution set starts from one problem statement and offers three tiers, all visible before the owner is asked anything:

- **A — minimal complete**: the smallest change that fully solves the stated problem, and nothing outside it.
- **B — best practice**: the recommended durable approach built from established patterns, without scope the problem does not yet need.
- **C — most ambitious**: the highest-upside option, with its wider scope, cost and risk stated rather than implied.

Each tier names what it **includes**, what it **excludes**, its **impact** (behavior, contracts, consumers, migration), its **risks** and how each would be borne, and its **implementation cost** as the agent-oriented effort band of `mstar-conventions/references/effort-estimation.md`. A field that genuinely does not apply is written `N/A — <one-line reason>`, the same rule the architect applies to inapplicable sections (`mstar-roles/references/architect.md`).

## Recommendation and choice

A recommendation is expected and is written in its own line: which tier you would pick, and why. It never merges with the selection — `Recommendation: B` beside `Owner choice: pending` is a complete state, and the proposing role never fills in the second field. The selection is recorded where the plan keeps its confirmed design — its confirmed-design or decisions section, naming the chosen tier and date — and later rounds cite that record instead of re-deriving it.

The proposal ends by asking the owner to choose a direction. A minimal plan followed by an approval question is the defect this contract exists to prevent: it presents a decision as an approval and hides the alternatives behind it.

## Worked contrast

Insufficient: "Fix: add the missing bound check in the flag parser. Shall I implement it?" — one scope, no alternatives, and the question asks for approval of a plan the owner never compared.

Compliant: **A** adds the bound check and closes the reported case; **B** also routes the two sibling callers through one shared validator and adds the regression for each; **C** replaces the hand-rolled flag table with the platform parser, deleting the table and its tests (cost M, risk: help-text and completion churn). Each line carries its includes, excludes, impact and cost; `Recommendation: B` stands alone and `Owner choice:` stays pending until the owner answers.

## Reuse and re-opening

Reuse a settlement already recorded for the same problem; do not re-present a decided direction each round. Re-open it only on a materially new tradeoff — a changed requirement, a new constraint, or evidence that the settled tier cannot carry the work — and name which one changed. Re-asking a settled question costs the owner a round and teaches the harness to ask twice.

## Honest bounds

When the tiers cannot differ meaningfully, say so and state the real bound instead of dressing one change in three labels: for a two-line fix, A and B may be the same diff and C may only add cost. Naming that bound is the deliverable; padding a tier with invented scope is worse than a short set, and the owner may still ask for C.

Minimality governs work **inside** the selected tier — `mstar-coding-behavior` § Decision Rules and the architect's ablation discipline still decide how small the implementation is. Neither of them licenses withholding alternatives at selection time.

## Not this contract

- An audit's findings and direction suggestions keep their own report shape, with evidence and trade-offs (`mstar-audit/references/finding-format.md`); they rank problems for the maintainer to weigh, not solutions awaiting a build decision.
- `mstar-wish`'s delusional, ambitious and conservative arms are read-only exploration of a goal, not a proposal awaiting selection.
- Iteration direction candidates shortlist roadmap work rather than implementations (`mstar-iteration/references/autonomous-direction-lock.md`).
- Work already inside a selected scope needs no option set; a new tradeoff found there is written back as a plan revision and reported to the owner (`mstar-phase-gates` § B, plan write-back).

## Evidence

- Proposal side: the set names all three tiers with their five fields, the recommendation stands apart from the recorded choice, and no tier is a relabelled neighbour of another.
- Selection side: the confirmed-design record names the chosen tier and date; a later round that re-presents a decided direction quotes the tradeoff that reopened it.
- These are checks on the artifact. Whether a given model actually surfaces alternatives in conversation is model behavior: pressure scenarios observe it, and static lint does not establish it.
