# Verification scorecard

Authority: `verify-scorecard-v1.0-beta.1`; runtime SSOT: `packages/engine/src/domains/run/verification-scorecard.ts`. Semantics below; numeric constants belong to the engine. Optional `verify record` scoring is advisory, separate from verdict and PM Acceptance.

## Dimensions and weights

`goal_attainment` 30; `requirement_fidelity` 20; `prototype_fidelity` 20; `behavior_coverage` 20; `scope_discipline` 10. Freeze claim rows; every claim adds its mismatch/missing penalty by severity (engine values); material missing without mismatch yields `abstained` + smallest next check; non-applicable prototype is `na` with reason. Neither fabricates zero or satisfies missing evidence. Preserve owed/reached/compared counts and pointers.

## Anti-dilution health

`healthPct = min(weightedMean, minActiveScoredDim, sufficiencyCeiling)`: stronger dimensions cannot dilute the weakest scored dimension, and insufficient coverage imposes a ceiling. Abstention has its own engine ceiling. Report limiting dimension, coverage and diagnostics beside health.

## Independent confidence

`confidence.{pct,tier}` combines four factors: `coverage`, `evidence_tier`, `packet_integrity`, `surface_parity`. It measures evidence adequacy, not health; tier thresholds and weights come from the engine.

Nine cap codes may lower confidence: `empty_claims`, `evidence_missing_verdict`, `missing_claims`, `shell_less_or_static_only`, `packet_truncated`, `visual_unpaired`, `design_metrics_hard_failure`, `abstained_dimension`, `visual_pairing_unknown`. Show every active cap with its engine-derived ceiling; do not infer confidence from health.

## Override Invariant

`on-track` with a blocker mismatch fails the invariant and always refuses `verify.confidence-below-floor`; `--min-confidence` additionally fails closed on low confidence or a missing scorecard. A faithful prototype cannot offset a blocker mismatch. Report the mismatch, not a compensating score.

## Recording

`verify record --scorecard-file <abs-path> --min-confidence <0..100>` accepts engine input JSON only: no precomputed fields, unknown enums, duplicate claim ids or non-integer counts. The engine derives and persists it additively. Invalid input refuses `verify.scorecard-invalid`; on `on-track`, blocker mismatch always refuses `verify.confidence-below-floor`; missing scorecard/low confidence refuses only under `--min-confidence` (non-`on-track` unblocked), unpersisted.

## Calibration and decision boundary

Scores are `beta / uncalibrated`; no measured judge agreement is claimed. Scores never auto-release, merge or replace evidence. Verdicts: `on-track`, `impl-drift`, `prototype-drift`, `goal-or-assumption-break`, `evidence-missing`. Contract → `mstar-verification/references/shared/evidence-contract.md`; blind procedure → `evaluation/blind-review.md`.
