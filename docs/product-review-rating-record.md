# Blind product-review rating record

This is a **historical manual record template**, retained to interpret old blind-review notes. It has no judge service, scoring dependency, store row, schema field or gate. Current `verify-scorecard-v1.0-beta.1` scores are computed and persisted by `mstar verify record`; do not hand-copy constants into this record.

## Current authority

- Rubric semantics: [`scoring-rubric.md`](../skills/mstar-verification/references/evaluation/scoring-rubric.md).
- Runtime derivation: [`verification-scorecard.ts`](../packages/engine/src/domains/run/verification-scorecard.ts).
- Rendered history and delta: [`mstar view`](commands.md#review-packet-workbench-mstar-view), using `evidence.scorecard` and `evidence.latestAttempt`.
- Blind packet and eligibility contract: [`blind-review.md`](../skills/mstar-verification/references/evaluation/blind-review.md).

The authoritative scorecard is `beta / uncalibrated` and advisory. It never auto-releases, merges or replaces missing criterion evidence; PM Acceptance remains the completion authority. Historical decision context: [RC7 light-ceremony convergence](adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md) superseding the rejected [goal-contracted delivery proposal](adr/rejected/process/2026-12-11-goal-driven-delivery.md).

## Record identity

| Field | Recorded value |
|---|---|
| Manual rubric revision | `<historical rubric revision, e.g. r1>` |
| Confirmed Goal Contract revision | `<confirmed contract revision>` |
| Applicable confirmed prototype revision | `<confirmed prototype revision>` or `N/A` with the reason |
| Evidence bundle reference | `<per-criterion evidence package: each locked criterion once with goal item, definition, named evidence type, revision and actual evidence or explicit missing>` |
| Blind presentation order | `<order of four sidecar inputs or three standard-packet inputs, without source, author or expected rating>` |
| Record status | `<draft \| complete>` |

The sidecar blind input set is four items: (1) frozen confirmed Goal Contract/revision including corrections, (2) confirmed prototype revision or `N/A` via `## Prototype Baseline`, never raw source, (3) Base Observation Bundle or `base_status` with `base_reason`, and (4) CP-k Observation Bundle plus In-slice/Deferred claims, judged as `CP vs. Base`, `CP vs. Goal`, and `CP vs. Prototype`. A standard packet uses the three inputs in `blind-review.md`.

Excluded material — source, diffs, identities, plan/implementer/PM narrative, task reports, self-assessments, review views, prior verdicts, historical scorecards/scores, human labels, operator ratings and feedback exports — stays outside the packet. Scorecard contamination markers (`scorecard.json`, `verify-scorecard-v<n>`, `health_pct`, `score_version`, `Health: <n>/100`) also stay out.

## Out-of-band reviewer profile

Recorded outside the blind packet, never inside it:

| Field | Recorded value |
|---|---|
| Reviewer identity and profile | `<observed model identity>` or `null` with the reason identity was not observed |
| Model selection | `<host or session default model inherited>` or observed optional override; cross-family selection is never required |
| Fresh-session independence | `<fresh session with no prior contribution>` or the observed limitation |
| Truncation state | `<complete>` or `truncated` with reason and uncovered scope |

Blind eligibility requires a fresh, uninvolved session inheriting the host default model, with no default cross-family switch. Cross-family availability is not an eligibility condition. Prior involvement, contamination, truncation or unobservable independence yields the observed limitation and uncovered claims, never a blind-pass label; request clean reassignment.

## Historical per-dimension observations and ratings

Freeze observations before ratings. Old records used five separate `0`, `1`, `2`, `3`, `4`, `abstained` (with the smallest observation needed) or `N/A` (with reason) ratings, each citing the limiting case and scope; no total was produced. This section preserves that historical notation only and is not a scorecard input schema.

| Historical dimension | Frozen observation and evidence | Rating | Limiting case and scope | Human rating on the exact same evidence |
|---|---|---|---|---|
| Requirement understanding | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Prototype fidelity | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Behavior coverage | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Goal attainment | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |
| Over-design | `<observed facts>` | `<0 \| 1 \| 2 \| 3 \| 4 \| abstained \| N/A>` | `<limiting case and scope>` | `human-rated` with `<reference>` or `none available` |

A human rating requires the exact same evidence and a reference; it never satisfies a criterion whose named evidence is `missing`. Missing criteria and owed evidence types remain unmet until that evidence exists, regardless of any rating.

## Historical judge-human agreement

Old comparisons reported agreements, abstentions and exclusions per dimension over comparable pairs. Revision `r1` recorded no human-rated anchor set or agreement values, so its manual ratings were `uncalibrated`; no cross-model claim was made without observed judge identity. This historical table does not calibrate the current scorecard.

## Closing statement

This manual record produces no total, average, weighted score or threshold. No rating decides completion, product direction, priority or merge. The authoritative scorecard is additive attempt history shown by `mstar view`, remains `beta / uncalibrated`, and never cures missing criterion evidence; PM Acceptance and merge authorization keep their existing authority.
