---
name: mstar-wish
description: "Use when a product, feature or goal should be reimagined instead of incrementally improved — `/amazing-wish`, 'make this 10x/100x', 'what would this look like from first principles', or a vague 'improve the product'. Produces a delusional wish, an ambitious and a conservative baseline, and the cheapest experiment that could kill it. Read-only: never implements, never files issues."
---

# Morning Star Wish

Turn one product desire into a deliberately delusional, falsifiable wish — plus a rewritten prompt the user can reuse — without touching the product.

## Load Order

- Read `mstar-harness-core` first. This skill is the procedure behind `/amazing-wish` (`direct · read-only`, View `product-manager`); entry-level Mode/View/Boot → **`mstar-harness-core/references/entry-contract.md`** and the `/amazing-wish` command in `commands/`.
- Read the product's own evidence before asking the user anything the repository, the running product, or earlier conversation already answers.
- Open `references/wish-prompt.md` when the user wants the reusable prompt itself, or when the report must be reproducible across products.

## Workflow

1. **Evidence pass.** Establish the product, its user, the current measured baseline, and which direction is better for that quantity — *higher-is-better* (conversion, throughput, retention) or *lower-is-better* (latency, cost, error rate): numbers, not adjectives. Every cited claim carries its source (`file:line`, a command output, a metric name, or a direct user statement); anything else is a hypothesis and is written as one. When no measurement exists, the baseline is `unknown` and the first measurement that would establish it is named instead.
2. **Constraint ledger.** Split constraints into two columns. *Hard*: security, privacy, accessibility, legal, contractual, platform, budget, and anything the user explicitly fixed — these bound every approach and are never traded for ambition. *Assumption*: currently believed but unverified — it goes into the attack list and is never silently used as a fact.
3. **Problem-existence challenge.** Before improving the solution, ask whether the problem should exist at all: the right user, the real goal, or a workaround for a different defect? A wish that deletes the problem is valid and often wins; record it explicitly instead of jumping to features.
4. **Order-of-magnitude target.** Pick one user-value quantity, select the factor (10×, 100×, or equivalent magnitude) and state its direction: `target = measured baseline × factor` when higher is better, `target = measured baseline ÷ factor` when lower is better. For a selected 100× factor on a duration metric, a 100× faster load is p75 at or below baseline ÷ 100. State it in what the user gets — not in what the code does.
5. **Three approaches, delusional first.** For *delusional* (the lead and default recommendation), *ambitious*, and *conservative*: mechanism (how it could actually work), feasibility/cost/risk (naming the hard constraint where one binds), and validation (the observation that distinguishes them).
6. **Falsification package.** Primary user-value metric; guardrails that must not degrade; baseline and target; measurement source; the cheapest experiment that could prove the wish wrong (a prototype slice, an offline eval, an instrumented cohort, a concierge run — sized in hours or days); the result that means *kill*, and the result that means *change the plan*. When the evidence pass cannot establish a baseline, the package is still completable: label the baseline **unknown**, name the first measurement that would establish it (source, segment, window), keep the target as the same direction-aware formula against that measurement with the same selected factor (`baseline × factor` when higher is better, `baseline ÷ factor` when lower is better), and state the decision rule that applies once it lands. The gap is never filled with an invented number. No kill criterion means no wish, only a slogan.
7. **Rewrite the wish prompt.** Produce the final self-contained prompt the user can paste into a fresh session: the wish, its evidence, the hard constraints, the metric package and the falsifier. It must stand alone — no "see above".
8. **Stop.** Report only: no implementation, branch, issue, commit, plan or workflow row.

## Decision Rules

- **Delusional leads.** It is the recommended path; ambitious and conservative exist to be compared against it and each states why it is not the lead. Never soften ambition into "realistic" — soften the *claim* (label it a hypothesis) and keep the target.
- **Ambition never spends a hard constraint.** Security, privacy, accessibility, legal, contractual and user-fixed constraints bound every approach, delusional included; an approach needing one dropped is reported infeasible with that constraint named.
- **Evidence or hypothesis, never in between.** No invented numbers, no imagined user research, no "studies show". An unsourceable claim is a hypothesis with a falsifying experiment attached.
- **User value, not metric motion.** The primary metric must move because users get the outcome they want; a proposal that lifts the metric while harming users — gaming, dark patterns, hiding failures, deferring cost to the user, moving the proxy — is a failed wish and is reported as one.
- **Hidden failures are failures.** Every degradation the approach introduces (reliability, cost, support load, accessibility, trust) is stated in its risk line; dropping it to make the wish look clean is not allowed.
- **Read-only.** Worth-doing items stay in the report; capturing them as issues or starting implementation is a separate action the user asks for.

## Evidence

A complete answer carries these sections, in the user's language:

- `Evidence` — product and user baseline with one source per number, the metric's improvement direction (higher- or lower-is-better), plus the assumptions still unverified.
- `Problem-existence challenge` — the answer, including the option that the problem should not exist.
- `Delusional wish` — order-of-magnitude target, mechanism, feasibility/cost/risk, validation.
- `Ambitious` and `Conservative` baselines — the same four fields, plus why each is not the lead.
- `Metric package` — primary user-value metric, its direction and the selected factor, guardrails, baseline (a measured value with its source, or `unknown` with the first measurement that would establish it) → target (a number, or the direction-aware formula `baseline × factor` / `baseline ÷ factor` with that same factor while the baseline is unknown), cheapest falsifying experiment, kill criterion, change-mind criterion.
- `Wish prompt` — the rewritten, self-contained prompt, ready to paste.

A correct result is falsifiable by someone who was not in the conversation: every number has a source, every constraint sits in a column, and the kill criterion is an observation the user could actually make. A baseline that could not be measured is stated as `unknown` with its first measurement and a target formula — a legitimate completion, while an invented number is not. Reject your own draft when it reads as a generic "improve the product" list — a wish that would be identical for any product failed the evidence step, and the fix is more evidence, not more adjectives.

## References

| When | Open |
|------|------|
| The user wants the reusable prompt itself, or the report must be reproducible across products | `references/wish-prompt.md` |
| Argument handling, the read-only boundary, or escalation out of this entry | `references/command-entries/amazing-wish.md` |
