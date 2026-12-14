# Dimensional scoring rubric

Use only when scoring is requested. Report the five dimensions separately; never produce a weighted total, average or pass threshold.

## Procedure

1. Identify the rubric revision and applicable cases before seeing results.
2. Freeze observations using `methodology.md`. For each dimension, report the **lowest supported anchor among material cases**, citing the limiting case and affected scope.
3. A decisive observed failure stands even if other cases are missing. If missing evidence could change the rating, use `abstained` and name the smallest observation needed. Do not extrapolate from the checked subset.
4. Report owed, reached and compared counts even when not scoring. Use `N/A` with a reason where a dimension does not apply, especially prototype fidelity for nonvisual work.
5. Keep ratings subordinate to the claim rows. A missing artifact stays `missing`; a human rating cannot satisfy it.

## Anchors

| Dimension | 4 | 3 | 2 | 1 | 0 |
|---|---|---|---|---|---|
| Requirement understanding | Right actor, starting state, change and exclusions | Minor wording ambiguity, same choices | One intended context misread | Only a proxy task addressed | Wrong actor or opposite outcome |
| Prototype fidelity | Relevant states and transitions conform | Cosmetic deviation only | Changed cue requires extra effort | Key interaction replaced or hidden | Confirmed journey absent or reversed |
| Behavior coverage | All applicable behaviors demonstrated | Minor noncritical deviation | One material branch fails | Only the simplest path works | No required path works |
| Goal attainment | Success signal holds without forbidden effects | Success with minor friction | Success requires a workaround | Only part of the outcome achieved | Goal defeated or prohibited effect observed |
| Over-design (higher means less excess) | All visible work serves a goal | Harmless extra detail | Unrequested choice adds effort | Extra step obstructs the task | Unrequested behavior forces a harmful outcome |

## Calibration

Keep human-rated examples and anchor explanations separate from blind inputs. Compare frozen ratings with held-out human labels by dimension. Report exact agreements over comparable pairs, abstentions and exclusions separately. Record rubric/example revisions and observed judge identity out of band.

Without measured agreement, label results `uncalibrated`. Without observed judge identity, make no cross-model claim. Revisit anchors when disagreement concentrates on a dimension. No score, average or threshold decides acceptance, priority or merge.

## Worked case

A flow promises one booking after a timeout and retry. The confirmed prototype shows a success banner. A matching banner establishes that visual state, not persistence: the booking criterion is `missing` and goal attainment is `abstained`. Ask for a readback keyed to the same request before and after replay. Two distinct durable bookings establish goal `mismatch` and attainment `0`, even if the visible sequence matches the prototype. A separate valid request must still create a booking.
