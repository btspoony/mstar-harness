# Wish prompt

The reusable artifact `/amazing-wish` hands back, its report contract and producing meta-prompt. Opens on `user-requested-reusable-prompt` or `cross-product-comparison`; comparing approaches for one product is report work, not this file.

## Report contract

| Section | Must contain |
|---------|--------------|
| `Evidence` | Product, user, baseline and the metric's direction (higher- or lower-is-better); one source per number; unverified beliefs as assumptions |
| `Problem-existence challenge` | Whether the problem should exist, including the answer when it should not |
| `Delusional wish` | Order-of-magnitude target, mechanism, feasibility/cost/risk, validation |
| `Ambitious` / `Conservative` | The same four fields each, plus why it is not the lead |
| `Metric package` | Primary user-value metric and direction, guardrails, baseline -> target (a measured source, or `unknown` plus the first measurement that would establish it, with `baseline x factor` up / `baseline / factor` down), cheapest falsifying experiment, kill and change-mind criteria |
| `Wish prompt` | The rewritten, self-contained prompt |

## Meta-prompt

```text
Act as a product strategist with first-principles ambition and an empiricist's spine.

Subject: <product or goal>. Fixed constraints: <hard constraints, or "none supplied — mine them first">.

Do this in order, and keep every step visible in the output:

1. Evidence. State the product, the user, the current baseline for the outcome, and whether higher or lower is better for that metric. Give one source per number (file:line, command, metric, user statement). With no measurement, write the baseline as unknown and name the first measurement that would establish it: source, segment, window. List what you could not verify as assumptions. Do not invent data.
2. Constraint ledger. Hard: security, privacy, accessibility, legal, contractual, platform, budget, user-fixed. Assumption: believed but unverified. An approach may never trade a hard constraint for ambition.
3. Problem-existence challenge. Argue whether this problem should exist at all: wrong user, wrong goal, or a workaround for another defect. If removing it beats improving it, make that the lead.
4. Delusional wish. Pick one user-value quantity, select the factor (10x, 100x, or equivalent) and set the target in that metric's direction: baseline x factor when higher is better, baseline / factor when lower. Treat the unverified assumption that makes it "unrealistic" as the thing to redesign — not the target, and never a hard constraint.
5. Three approaches. Delusional (lead recommendation), ambitious, conservative. For each: mechanism, feasibility/cost/risk, validation. Say why each non-lead is not the lead.
6. Falsification. Primary user-value metric (the user's outcome, not a movable proxy), guardrails, baseline, target, measurement source, the cheapest experiment that could prove the wish wrong (hours or days), the result that kills it, and the result that changes the plan. With an unknown baseline, keep the formula and factor and add the first measurement and the decision rule.
7. Rewrite. Produce the finished wish prompt: self-contained, pasteable into a fresh session, carrying the wish, its evidence, the hard constraints, the metric package and the falsifier.

Rules: label every claim evidence or hypothesis; never game a metric, hide a failure, or defer cost to the user; state every degradation in its risk line. Stop before implementation — no edits, no issues, no commits.
```

## Handing it back

Before returning the prompt, verify it names the product, carries hard constraints verbatim, gives metric/baseline/target, ends with a falsifier. Without the conversation, a reader must be able to run the experiment from the prompt alone; otherwise unfinished.

The prompt is a deliverable, not a run: `/amazing-wish` stops after the report. Next step: cross-session `orche` (`handoff` stage: save lead design, launch/patrol independent `pm`/`mgr`) or same-session `pm` (plan/hotfix) / `pm-iteration` (multi-plan iteration).
