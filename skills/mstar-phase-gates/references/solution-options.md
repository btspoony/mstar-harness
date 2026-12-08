# Solution options presented to the owner

This reference owns how an implementation solution reaches the owner for selection. It applies when the work is not yet scoped — the proposing role writes the option set, the owner selects, and only the selected tier becomes the recorded choice (§ Recommendation and choice). It is triggered from `mstar-phase-gates` § Prepare (`clarify`) and cited by the roles that propose solutions; implementation inside a selected tier is governed elsewhere (§ Not this contract).

## The three options

Every solution set starts from one problem statement and offers three tiers, all visible before the owner is asked anything:

- **A — minimal complete**: the smallest change that fully solves the stated problem, and nothing outside it.
- **B — best practice**: the recommended durable approach built from established patterns, without scope the problem does not yet need.
- **C — most ambitious**: the highest-upside option, with its wider scope, cost and risk stated rather than implied.

Each tier names what it **includes**, what it **excludes**, its **impact** (behavior, contracts, consumers, migration), its **risks** and how each would be borne, and its **implementation cost** as the agent-oriented effort band of `mstar-conventions/references/effort-estimation.md`. A field that genuinely does not apply is written `N/A — <one-line reason>`, the same rule the architect applies to inapplicable sections (`mstar-roles/references/architect.md`).

## Recommendation and choice

A recommendation is expected and is written in its own line: which tier you would pick, and why. It never merges with the selection — `Recommendation: B` beside `Owner choice: pending` is a complete state, and the proposing role never chooses the tier itself. The choice is a record, not a schema field or a new section: write the selected tier and its date into the artifact's existing text — the `Owner Choice` line of the `architect` Prepare & Plan output (`mstar-roles/references/architect.md`), or, in a main plan whose template has neither that line nor a decisions section, that same tier-and-date confirmation in its existing `Goal` or `Architecture` prose, or a citation of the confirmation already written there. It stands as `pending` until the owner names a tier; a role records the tier and date only after the owner supplies them, and later rounds cite that written confirmation instead of re-asking. The proposal ends by asking the owner to choose a direction: a minimal plan followed by an approval question is the defect this contract exists to prevent, because it presents a decision as an approval and hides the alternatives behind it.

## Worked contrast

Insufficient: "Fix: add the missing bound check in the flag parser. Shall I implement it?" — one scope, no alternatives, and the question asks for approval of a plan the owner never compared.

Compliant for the same report:

- **A minimal complete** — includes the bound check in the flag parser; excludes the two sibling callers; impact is one call site and no contract change; risks are low, since the siblings still accept the bad input; cost S.
- **B best practice** — includes one shared validator behind all three callers with a regression per caller; excludes the parser rewrite; impact is one internal API and three call sites; its risk is drift once a caller needs a different bound; cost M.
- **C most ambitious** — includes the platform parser replacing the hand-rolled flag table, the table's own unit tests removed with it and the parsing-behavior tests kept and re-pointed at the new parser; excludes nothing on this path; impact is changed help text and completion output; its risk is churn across help, completion and docs; cost L.
- `Recommendation: B` — closes the reported case without dictating parser architecture.
- `Owner choice: pending` — the owner names the tier and date when answering.

## Reuse and re-opening

Reuse a settlement already recorded for the same problem; do not re-present a decided direction each round. Re-open it only on a materially new tradeoff — a changed requirement, a new constraint, or evidence that the settled tier cannot carry the work — and name which one changed. Re-asking a settled question costs the owner a round and teaches the harness to ask twice.

## Honest bounds

When the tiers cannot differ meaningfully, say so and state the real bound instead of dressing one change in three labels: for a two-line fix, A and B may be the same diff and C may only add cost. Naming that bound is the deliverable; padding a tier with invented scope is worse than a short set, and the owner may still ask for C. Minimality governs work **inside** the selected tier — the architect's `Design Minimality (Ablation Discipline)` (`mstar-roles/references/architect.md`) still decides how small the implementation is, and it does not license withholding alternatives at selection time.

## Not this contract

- An audit's findings and direction suggestions keep their own report shape, with evidence and trade-offs (`mstar-audit/references/finding-format.md`); they rank problems for the maintainer to weigh, not solutions awaiting a build decision.
- `mstar-wish`'s delusional, ambitious and conservative arms are read-only exploration of a goal, not a proposal awaiting selection.
- Iteration direction candidates shortlist roadmap work rather than implementations (`mstar-iteration/references/autonomous-direction-lock.md`).
- Work already inside a selected scope needs no option set; a new tradeoff found there is written back as a plan revision and reported to the owner (`mstar-phase-gates` § B, plan write-back).

## Evidence

- Proposal side: the set names all three tiers with their five fields, the recommendation stands apart from the recorded choice, and when the tiers differ materially no tier is a relabelled neighbour of another — a collapsed set states its real bound instead (§ Honest bounds).
- Selection side: the recorded confirmation names the chosen tier and date — the architect output's `Owner Choice` line, or the plan's `Goal`/`Architecture` prose where its template carries no such line; a later round that re-presents a decided direction quotes the tradeoff that reopened it.
- These are checks on the artifact. Whether a given model actually surfaces alternatives in conversation is model behavior: pressure scenarios observe it, and static lint does not establish it.
