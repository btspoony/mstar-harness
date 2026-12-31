# Product-review rubric

Rubric revision `r1` (2026-12-16). Status: **uncalibrated** — no human-rated anchor set is recorded yet, so every score without recorded agreement is reported as `uncalibrated`.

The decision this rubric formerly served is a frozen rejected proposal at [goal-contracted delivery with independent blind product review](adr/rejected/process/2026-12-11-goal-driven-delivery.md), historically superseded by [RC7 light-ceremony convergence](adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md) (archived history, not current authority). It is an optional, durable process document only: no judge service, scoring dependency, store row, schema field or command accompanies it, and offline anchor calibration is retired as a promotion gate. The runtime scoring method is [`scoring-rubric.md`](../skills/mstar-verification/references/evaluation/scoring-rubric.md), and the blind packet and eligibility rules are [`blind-review.md`](../skills/mstar-verification/references/evaluation/blind-review.md).

## Dimensions and observable anchors

Report the five dimensions separately. Each dimension's anchors are written so two readers can point to the same observation in the evidence. There is no total, average or combined rank.

| Dimension | 4 | 3 | 2 | 1 | 0 |
|---|---|---|---|---|---|
| Requirement understanding | Right actor, starting state, change and exclusions | Minor wording ambiguity, same choices | One intended context misread | Only a proxy task addressed | Wrong actor or opposite outcome |
| Prototype fidelity | Relevant states and transitions conform | Cosmetic deviation only | Changed cue requires extra effort | Key interaction replaced or hidden | Confirmed journey absent or reversed |
| Behavior coverage | All applicable behaviors demonstrated | Minor noncritical deviation | One material branch fails | Only the simplest path works | No required path works |
| Goal attainment | Success signal holds without forbidden effects | Success with minor friction | Success requires a workaround | Only part of the outcome achieved | Goal defeated or prohibited effect observed |
| Over-design (higher means less excess) | All visible work serves a goal | Harmless extra detail | Unrequested choice adds effort | Extra step obstructs the task | Unrequested behavior forces a harmful outcome |

Each finding states the goal item, criterion or prototype element it concerns and the evidence that shows it. A bare score is not a finding.

## Procedure rules

1. Identify the rubric revision (`r1`) and the applicable cases before seeing results; freeze observations before assigning any rating.
2. Report each dimension's **lowest supported anchor among material cases**, citing the limiting case and the affected scope. A decisive observed failure stands even when other cases are missing.
3. When missing evidence could change the rating, record `abstained` and name the smallest observation needed. The `abstained` record is kept; the dimension is not silently dropped or extrapolated from the checked subset.
4. Record `N/A` with a reason where a dimension does not apply, in particular prototype fidelity for nonvisual work. Report owed, reached and compared counts even when not scoring.
5. Where the exact same evidence carries a human rating, record the dimension additionally as `human-rated` with a reference to that rating. A human rating never stands in for missing criterion evidence: a criterion whose named evidence is `missing` stays unmet whatever rating exists.
6. A criterion whose named evidence type is missing remains unmet; a rating, abstention or human rating never satisfies a missing evidence record.
7. No total, average, weighted score or pass threshold is produced. No score enters an automatic completion, product-direction, priority or merge decision; PM Acceptance remains the sole completion authority and merge authorization keeps its existing path.
8. Without observed judge identity, report the score without that identity and make no cross-model claim. Record the reviewer's observed model identity (or why it was unobserved), session independence and truncation state out of band in the blind record. The verifier is a fresh, uninvolved session inheriting the host default model — cross-family model selection is optional, not an eligibility requirement, and never by itself leaves the product dimension uncovered at PM Acceptance.
9. Blind inputs carry only the packet's inputs — four for a sidecar packet (frozen Goal Contract revision, confirmed prototype revision or `N/A`, Base Observation Bundle or `base_status` with `base_reason`, and CP-k Observation Bundle plus In-slice/Deferred claims), or the three standard-packet inputs per `blind-review.md` — and exclude source, diffs, identities, plan/task narrative, task reports, self-assessments, review views, prior verdicts/scores, previous judgments, human labels, operator ratings and feedback exports; human-rated anchor labels stay out of the blind packet.

## Calibration status and anchor-set record

No human-rated example set has been recorded for revision `r1`, and no judge-human agreement values exist. Nothing in this document invents a human rating, an anchor explanation or an agreement value.

| Record field | Value |
|---|---|
| Rubric revision | `r1` |
| Human-rated anchor set | `none recorded` |
| Judge-human agreement | `none recorded` — scores without recorded agreement are `uncalibrated` |
| Fixed-cohort adoption evidence | retired as a gate — optional uncalibrated advisory rubric, per the historical [RC7 light-ceremony convergence ADR](adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md) (archived history) |

Calibration is optional and retired as a promotion gate. If a later revision elects to calibrate an anchor set, keep human-rated examples and anchor explanations separate from blind inputs, split tuning and held-out cases, freeze ratings, compare per dimension over comparable pairs, and report agreements, abstentions and exclusions separately. Without measured agreement, label results `uncalibrated`; when disagreement concentrates on a dimension, revisit its anchors.
