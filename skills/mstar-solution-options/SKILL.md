---
name: mstar-solution-options
description: "Use when an agent is preparing or presenting owner-facing implementation advice — a single implementation recommendation, or the meaningful one/two/three option tiers with a separate recommendation line and, where alternatives exist, a separate owner choice — or is reopening a settled direction because a material tradeoff changed. Not for audit findings, read-only exploration arms, execution inside an approved scope or iteration roadmap shortlisting."
---

# 方案选项（owner-facing 一至三档方案）

## Load Order

Standalone and task-selected: preparing or presenting owner-facing implementation advice loads this contract, including a single recommendation where no choice is asked. Asking the owner to choose depends on whether meaningful alternatives exist; it is not a prerequisite for loading. It requires no lifecycle topic, no phase-gate skill, no plan row and no store, and it is never an unconditional role preset.

## Workflow

1. State the problem once, then write the tiers the problem actually has — one, two, or three — subject to Honest bounds, before asking anything.
2. Fill every tier's five fields; an inapplicable field is written `N/A — <reason>`.
3. Write the recommendation on its own line, apart from the choice.
4. With two or three meaningful tiers, ask the owner to choose a direction, never to approve a preselected tier.
5. With one tier, state the real bound, keep the single change's five fields and its recommendation, write `Owner choice: N/A — no alternatives; recommendation is not authorization`, and stop — there is no choice to ask for, and presenting the change is not authorization to build it. When the owner chose across tiers, record the chosen tier, its date and the problem it answers where the round lives — the conversation itself when no decision artifact exists, otherwise the artifact's existing decision text — then reuse that record instead of re-asking.

Completion criterion: with two or three meaningful tiers the owner answers a choice between compared scopes; with one tier the deliverable is that bounded change with its five fields and recommendation, with no fabricated choice asked and no authorization implied. A minimal plan followed by an approval question is the defect this contract prevents.

## Decision Rules

Every solution set starts from one problem statement and offers the tiers the problem actually has — one, two, or three, subject to Honest bounds — all visible before the owner is asked anything:

- **A — minimal complete**: the smallest change that fully solves the stated problem, and nothing outside it.
- **B — best practice**: the recommended durable approach built from established patterns, without scope the problem does not yet need.
- **C — most ambitious**: the highest-upside option, with its wider scope, cost and risk stated rather than implied.

Each tier names what it **includes**, what it **excludes**, its **impact** (behavior, contracts, consumers, migration), its **risks** and how each would be borne, and its **implementation cost** as an agent-oriented size `XS|S|M|L|XL` with a standard agent-session band: `XS`/`S` = 1 session, `M` = 1–3, `L` = 3–8 (split the work), `XL` = spike first — a session is one coherent agent run closing a task's files and verification gate; cost is never human or calendar time, FTE, person-days, meetings or review waiting, and an unsettled spec or external dependency is `blocked`/`spike required`. A field that genuinely does not apply is written `N/A — <one-line reason>`, the same rule the architect applies to inapplicable sections (`mstar-roles/references/architect.md`).

### Recommendation and choice

A recommendation is expected and is written in its own line: which tier you would pick, and why. It never merges with the selection — `Recommendation: B` beside `Owner choice: pending` is a complete state, and the proposing role never chooses the tier itself. When the problem has one tier, the five fields and the recommendation are the whole answer and `Owner choice: N/A — no alternatives; recommendation is not authorization` is the record; the round does not proceed on the recommendation alone. The choice is a record, not a schema field or a new section: write the selected tier, its date, the problem it answers and the owner's rationale as applicable where the round lives. When no decision artifact exists — a direct conversation asking for advice — the record is that conversation: the answer states the chosen tier, its date and the problem, and later turns in it cite that answer instead of re-asking. Otherwise it goes into the artifact's existing text — the `Owner Choice` line of the `architect` Prepare & Plan output (`mstar-roles/references/architect.md`), or, in a main plan whose template has neither that line nor a decisions section, that same tier-and-date confirmation in its existing `Goal` or `Architecture` prose, or a citation of the confirmation already written there. It stands as `pending` until the owner names a tier; a role records the tier and date only after the owner supplies them, and no plan, store entry, section or approval state is created to hold a conversation-only record.

### Settled directions and reopening

Reuse a settlement already recorded for the same problem; do not re-present a decided direction each round. Re-open it only on a materially new tradeoff — a changed requirement, a new constraint, or evidence that the settled tier cannot carry the work — and name which one changed. Re-asking a settled question costs the owner a round and teaches the harness to ask twice.

### Honest bounds

When the tiers cannot differ meaningfully, say so and state the real bound instead of dressing one change in three labels: for a two-line fix, A and B may be the same diff, and a wider C that adds work the request did not ask for is not a third option. Naming that bound is the deliverable: present the set the problem really has — one change, or two tiers — and stop there rather than widening one to keep the count at three. A one-tier set is a finished answer, not an unfinished comparison: it carries all five fields and its own recommendation, and it ends at the bound instead of becoming an approval request. Padding a tier with invented scope is worse than a short set, and the owner may still ask for C. Minimality governs work **inside** the selected tier — the architect's `Design Minimality (Ablation Discipline)` (`mstar-roles/references/architect.md`) still decides how small the implementation is, and it does not license withholding alternatives at selection time.

### Not this contract

- An audit's findings and direction suggestions keep their own report shape, with evidence and trade-offs (`mstar-audit/references/finding-format.md`); they rank problems for the maintainer to weigh, not solutions awaiting a build decision.
- `mstar-wish`'s delusional, ambitious and conservative arms are read-only exploration of a goal, not a proposal awaiting selection.
- Iteration direction candidates shortlist roadmap work rather than implementations (`mstar-iteration/references/autonomous-direction-lock.md`).
- Work already inside a selected scope needs no option set; a new tradeoff found there is written back as a plan revision and reported to the owner (`mstar-phase-gates` § B, plan write-back).

## Evidence

- Proposal side: the set names the meaningful one/two/three tiers, each present tier with its five fields; with two or three tiers the recommendation stands apart from the recorded choice, and with one tier the set states its real bound, that change's five fields and the separate recommendation, asks for no choice and claims no authorization. When the tiers differ materially no tier is a relabelled neighbour of another.
- Selection side: across two or three tiers the recorded confirmation names the chosen tier, its date and the problem it answers — the conversation's own answer where no artifact exists, the architect output's `Owner Choice` line, or the plan's `Goal`/`Architecture` prose where its template carries no such line; a one-tier set records `Owner choice: N/A — no alternatives; recommendation is not authorization`; a later round that re-presents a decided direction quotes the tradeoff that reopened it.
- These are checks on the record. Whether a given model actually surfaces alternatives in conversation is model behavior: pressure scenarios observe it, and static lint does not establish it.

## References

- Optional background only when it is already loaded for another reason: the shared effort-estimation reference (`mstar-conventions/references/effort-estimation.md`); it is never required to fill a cost field — the inline bands above are complete.
- When an inapplicable tier field, or the recorded `Owner Choice` line, must be written in the architect's shape → `mstar-roles/references/architect.md`.
