# Product-review rubric

Rubric revision `r1` (2026-12-16) is a **historical manual reference**, not the current scoring authority. Its former decision was a frozen rejected proposal at [goal-contracted delivery with independent blind product review](adr/rejected/process/2026-12-11-goal-driven-delivery.md), historically superseded by [RC7 light-ceremony convergence](adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md) (archived history, not current authority).

## Current authority

Use [`scoring-rubric.md`](../skills/mstar-verification/references/evaluation/scoring-rubric.md) for `verify-scorecard-v1.0-beta.1` semantics and [`verification-scorecard.ts`](../packages/engine/src/domains/run/verification-scorecard.ts) for runtime constants and derivation. [`mstar view`](commands.md#review-packet-workbench-mstar-view) projects the recorded scorecard, its confidence caps and health/confidence delta. This page does not duplicate weights, caps or the old anchor table.

The scorecard remains `beta / uncalibrated` and advisory: it never auto-releases, merges or replaces criterion evidence. PM Acceptance remains the completion authority; merge authorization keeps its existing path. Historical manual ratings have no runtime or gate effect.

## Historical procedure

The former manual rubric reported five separate 0–4 dimension ratings with `abstained` and `N/A` states. Observations were frozen before rating; the lowest supported material case limited each dimension. A decisive observed failure stood despite other missing cases, while missing evidence that could change the rating required `abstained` and the smallest next observation. Prototype fidelity could be `N/A` for nonvisual work. These manual rules are retained only to interpret old records.

A human rating covered an `abstained` dimension on the same evidence; it never satisfied a missing criterion. Blind inputs excluded source, diffs, identities, plan/task narrative, self-assessments, review views, prior verdicts/scores, human labels and feedback exports. Fresh uninvolved sessions inherited the host default model; model-family selection was optional and never a blind-eligibility condition.

## Historical calibration record

No human-rated anchor set or judge-human agreement values were recorded for revision `r1`. Manual ratings without measured agreement were reported as `uncalibrated`; fixed-cohort adoption was retired as a gate. Any later out-of-band comparison must keep human examples out of blind inputs, split tuning and held-out cases, freeze ratings, and report agreements, abstentions and exclusions separately.
