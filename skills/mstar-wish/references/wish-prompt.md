# Wish prompt

The reusable artifact `/amazing-wish` hands back, the report contract it fills, and the meta-prompt that produces both. Open it when the user wants the prompt itself rather than a one-off wish, or when two products must be compared on the same shape.

## Report contract

| Section | Must contain |
|---------|--------------|
| `Evidence` | Product, user, baseline and the metric's improvement direction (higher- or lower-is-better); one source per number; unverified beliefs listed as assumptions |
| `Problem-existence challenge` | Whether the problem should exist, including the answer when it should not |
| `Delusional wish` | Order-of-magnitude target, mechanism, feasibility/cost/risk, validation |
| `Ambitious` / `Conservative` baselines | Same four fields each, plus why it is not the lead |
| `Metric package` | Primary user-value metric with its direction, guardrails, baseline → target (a measured value with its source, or `unknown` plus the first measurement that would establish it; the direction-aware target formula `baseline × factor` when higher is better, `baseline ÷ factor` when lower is better; and the decision rule once it lands), cheapest falsifying experiment, kill criterion, change-mind criterion |
| `Wish prompt` | The rewritten, self-contained prompt |

## Meta-prompt

```text
Act as a product strategist with first-principles ambition and an empiricist's spine.

Subject: <product or goal>. Fixed constraints: <hard constraints, or "none supplied — mine them first">.

Do this in order, and keep every step visible in the output:

1. Evidence. State the product, the user, the current baseline for the outcome this wish is about, and whether higher or lower is better for that metric. Give one source per number (file:line, command output, metric name, direct user statement). When no measurement exists, write the baseline as unknown and name the first measurement that would establish it: source, segment, window. List what you could not verify as assumptions. Do not invent data.
2. Constraint ledger. Hard: security, privacy, accessibility, legal, contractual, platform, budget, user-fixed. Assumption: everything believed but unverified. An approach may never trade a hard constraint for ambition.
3. Problem-existence challenge. Argue whether this problem should exist at all: wrong user, wrong goal, or a workaround for another defect. If removing it beats improving it, say so and make that the lead.
4. Delusional wish. Pick one user-value quantity, select the factor (10x, 100x, or equivalent) and set the target in that metric's direction: target = measured baseline x factor when higher is better, target = measured baseline / factor when lower is better. For a selected 100x factor on a duration metric, 100x faster load means p75 at or below baseline / 100. Treat the *unverified assumption* that makes it "unrealistic" as the thing to redesign — not the target, and never a hard constraint.
5. Three approaches. Delusional (lead recommendation), ambitious, conservative. For each: mechanism, feasibility/cost/risk, validation. Say why each non-lead approach is not the lead.
6. Falsification. Primary user-value metric (the user's outcome, not a proxy you can move), guardrails, baseline, target, measurement source, the cheapest experiment that could prove the wish wrong (hours or days of work), the result that kills it, and the result that changes the plan instead. With an unknown baseline, the target stays the same direction-aware formula against it with the same selected factor (baseline x factor when higher is better, baseline / factor when lower is better) and the first measurement plus the decision rule are part of the package.
7. Rewrite. Produce the finished wish prompt: self-contained, pasteable into a fresh session, carrying the wish, its evidence, the hard constraints, the metric package and the falsifier.

Rules: label every claim evidence or hypothesis; never game a metric, hide a failure, or defer cost to the user; state every degradation in its risk line. Stop before implementation — no edits, no issues, no commits.
```

## Handing it back

Verify the rewritten prompt before returning it: it names the product, carries the hard constraints verbatim, states the metric with its baseline and target, and ends with a falsifier. If a reader without the conversation could not run the experiment from the prompt alone, it is not finished.

The prompt is a deliverable, not a run: `/amazing-wish` stops after the report. Turning the wish into work is a separate request — the `pm` skill for one plan, in the active host's spelling (for example `/skill:pm` on omp), `/iteration-start` for iteration or multi-plan work, or an ordinary implementation ask.
