# Wish prompt
Optional standalone prompt support: report contract and meta-prompt for the reusable Wish Prompt. Opens on `user-requested-reusable-prompt` or `cross-product-comparison`; the default Wish Report omits the prompt and single-product analyses stay report work, not this file.

## Report contract

| Section | Must contain |
|---------|--------------|
| `Evidence` | Product, user, baseline and the metric's direction (higher- or lower-is-better); one source per number; unverified beliefs as assumptions |
| `Constraints` | Hard constraints binding all approaches (security, privacy, accessibility, legal, contractual, platform, budget, user-fixed); never traded for ambition |
| `Problem-existence challenge` | Whether the problem should exist, including the answer when it should not |
| `Delusional wish` | Order-of-magnitude target, mechanism, feasibility/cost/risk, validation |
| `Ambitious` / `Conservative` | The same four fields each, plus why it is not the lead |
| `Metric/Falsifier package` | Primary user-value metric and direction, guardrails, baseline -> target (measured source, or `unknown` plus first measurement, with `baseline x factor` up / `baseline / factor` down), cheapest falsifying experiment, kill and change-mind criteria |
| `Candidate Track Split preview` | Which subsystems decouple cleanly for concurrent `pm` tracks vs serialize |
| `Pending Decisions` | Owner choices blocking start; required rulings, options and costs |
| `Wish Prompt` (this trigger only) | The rewritten standalone reusable prompt; the default Wish Report omits it |

## Meta-prompt
```text
Act as a product strategist with first-principles ambition and an empiricist's spine.

Subject: <product or goal>. Fixed constraints: <hard constraints, or "none supplied — mine them first">.

Do this in order, and keep every step visible in the output:

1. Evidence. Product, user, baseline for the outcome, metric direction. One source per number (file:line, command, metric, user statement). No measurement: write baseline unknown and name the first measurement (source, segment, window). Mark unverified claims assumptions; never invent data.
2. Constraint ledger. Hard: security, privacy, accessibility, legal, contractual, platform, budget, user-fixed. Assumption: believed, unverified. Never trade a hard constraint for ambition.
3. Problem-existence challenge. Should it exist at all: wrong user, wrong goal, or another defect's workaround? If removing beats improving, make that the lead.
4. Delusional wish. One user-value quantity, factor (10x, 100x, or equivalent), target in metric direction: baseline x factor (higher better), baseline / factor (lower better). Redesign the unverified "unrealistic" assumption, not the target or a hard constraint.
5. Three approaches. Delusional (lead), ambitious, conservative: mechanism, feasibility/cost/risk, validation; why each non-lead is not the lead.
6. Falsification. Primary user-value metric (outcome, not movable proxy), guardrails, baseline, target, measurement source, cheapest experiment (hours/days), kill result, change-mind result. Unknown baseline keeps formula + factor and adds first measurement and decision rule.
7. Rewrite (only on this trigger). Produce the standalone pasteable Wish Prompt: wish, evidence, hard constraints, metric/falsifier package.

Rules: label claims evidence or hypothesis; never game a metric, hide a failure or defer cost to the user; state every degradation in its risk line. Stop before implementation: no edits, issues or commits.
```
## Handing it back

Only on this trigger, append `Wish Prompt` to the Wish Report; verify it names the product, carries hard constraints verbatim, gives metric/baseline/target and ends with a falsifier. Without the conversation, a reader must run the experiment from the prompt alone; otherwise unfinished.

The prompt is optional, not a run: `/amazing-wish` stops after the report. Next: cross-session `orche` (`handoff`: save lead design, launch/patrol independent `pm`/`mgr`) or here `pm` (plan/hotfix) / `pm-iteration` (multi-plan).
