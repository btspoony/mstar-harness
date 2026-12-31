# Blind product-review rating record

This is the record template for one blind product review. It is a document only: no judge service, scoring dependency, store row, schema field or command accompanies it. A filled record carries only observed facts and ratings from its own run; the placeholders below are not ratings and no human ratings or agreement values are fabricated here.

- Rubric: [`product-review-rubric.md`](product-review-rubric.md), revision `r1`
- Blind packet and eligibility contract: [`blind-review.md`](../skills/mstar-verification/references/evaluation/blind-review.md)
- Historical decision record (archived, cited as history only): [RC7 light-ceremony convergence](adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md) (superseding rejected historical proposal [goal-contracted delivery with independent blind product review](adr/rejected/process/2026-12-11-goal-driven-delivery.md))

## Record identity

| Field | Recorded value |
|---|---|
| Rubric revision | `<rubric revision, e.g. r1>` |
| Confirmed Goal Contract revision | `<confirmed contract revision>` |
| Applicable confirmed prototype revision | `<confirmed prototype revision>` or `N/A` with the reason the deliverable has no visual or behavioral prototype |
| Evidence bundle reference | `<reference to the per-criterion evidence package: each locked criterion once, with goal item, definition, named evidence type, revision and actual evidence or explicit missing>` |
| Blind presentation order | `<order in which the four sidecar blind inputs (or the three standard-packet inputs) were presented, without source, author or expected rating>` |
| Record status | `<draft \| complete>` |

For the sidecar blind packet this record rates, the blind input set is four items: (1) the frozen confirmed Goal Contract and revision (including corrections), (2) the applicable confirmed prototype revision or `N/A` (a `## Prototype Baseline` pointer via `--prototype-file`/`--prototype-revision`, never raw source), (3) the Base Observation Bundle (or `base_status` with `base_reason`), and (4) the CP-k Observation Bundle plus In-slice/Deferred claims (judged as `CP vs. Base`, `CP vs. Goal`, and `CP vs. Prototype`). A standard non-sidecar blind packet instead uses the three inputs in `blind-review.md`. Excluded material — source, diffs, identities, plan/implementer/PM narrative, task reports, self-assessments, review views, prior verdicts/scores, human labels, operator ratings, and feedback exports — stays out of the packet. The record notes any contamination or truncation so PM Acceptance can treat the affected claims as uncovered gaps rather than a pass.

## Out-of-band reviewer profile

Recorded outside the blind packet, never inside it:

| Field | Recorded value |
|---|---|
| Reviewer identity and profile | `<observed model identity>` or `null` with the reason identity was not observed |
| Model selection | `<host or session default model inherited>` (or observed optional override; cross-family selection is never required) |
| Fresh-session independence | `<fresh session with no prior contribution to the design, implementation or advisory review>` or the observed limitation |
| Truncation state | `<complete>` or `truncated` with the reason and uncovered scope |

Blind eligibility requires a fresh, uninvolved session and inherits the host default model with no default cross-family switch; cross-family model availability is not an eligibility condition and does not by itself leave the product dimension uncovered. If prior involvement exists, the packet is contaminated or truncated, or session independence is unobservable, record that state and the uncovered claims, never label ongoing consultation blind or report it as a blind pass, and request a clean fresh-session reassignment.

## Per-dimension observations and ratings

Freeze the observation before any rating. Report each dimension separately, with no total. Record one of `0`, `1`, `2`, `3`, `4`, `abstained` (naming the smallest observation needed) or `N/A` (with the reason) per dimension, citing the limiting case and its affected scope.

| Dimension | Frozen observation (goal item, criterion or prototype element and supporting evidence) | Rating | Limiting case and scope | Human rating on the exact same evidence |
|---|---|---|---|---|
| Requirement understanding | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Prototype fidelity | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A with reason>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Behavior coverage | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Goal attainment | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Over-design | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |

A human rating requires the exact same evidence and a reference to that rating; it never satisfies a criterion whose named evidence is `missing`. Record missing criteria and the evidence type they owe separately in the record; each missing criterion stays unmet until its named evidence type exists. A criterion with no working evidence is not cured by any dimensional rating.

## Judge-human agreement

Record agreement per dimension over comparable pairs, reporting abstentions and exclusions separately. Without a recorded anchor set and recorded agreement, report `uncalibrated`; do not invent a value.

| Dimension | Comparable pairs | Agreements | Abstentions | Exclusions | Agreement status |
|---|---|---|---|---|---|
| Requirement understanding | `<count>` | `<count>` | `<count>` | `<count>` | `<count or rate>` or `uncalibrated` |
| Prototype fidelity | `<count>` | `<count>` | `<count>` | `<count>` | `<count or rate>` or `uncalibrated` |
| Behavior coverage | `<count>` | `<count>` | `<count>` | `<count>` | `<count or rate>` or `uncalibrated` |
| Goal attainment | `<count>` | `<count>` | `<count>` | `<count>` | `<count or rate>` or `uncalibrated` |
| Over-design | `<count>` | `<count>` | `<count>` | `<count>` | `<count or rate>` or `uncalibrated` |

As of rubric revision `r1`, no human-rated anchor set or agreement values are recorded, so ratings from this template are reported as `uncalibrated`. No cross-model claim is made without observed judge identity.

## Closing statement

This record produces no total, average, weighted score or threshold, and no rating in it decides completion, product direction, priority or merge. PM Acceptance remains the sole completion authority and may cite a rating in its report alongside the criterion-to-evidence map; merge authorization keeps its existing path and acquires no duty to consume the map. Missing criterion evidence stays unmet regardless of any rating or human rating.
