# Blind review

Runtime: `mstar verify` (`init|packet|record|status`).

## Input boundary

Per `mstar-roles/references/verifier-methods.md` § Blind packet: Goal Contract/rev, prototype/`N/A` (`## Prototype Baseline` via `--prototype-file`/`--prototype-revision`, no raw source), locked criteria; sidecar adds Base + CP-k bundles with In-slice/Deferred claims (`../shared/async-sidecar.md` § Blind diff verification).

Exclude source, diffs, identities, plan/task narrative, self-assessments, review views, prior verdicts, scorecards/scores, operator ratings and feedback; keep decisive transitions. Markers: `scorecard.json`, `verify-scorecard-v<n>`, `health_pct`, `score_version`, `Health: <n>/100`.

## Eligibility

Fresh, uninvolved session; inherit host default model, no default cross-family switch. PM records family identity/unavailability, independence and truncation out of band. On leakage/truncation, disclose reason/uncovered claims and request reassignment; unobservable independence is a limitation, never a blind label.

## Procedure

1. Check completeness and contamination first; missing criteria are gaps, not product failures.
2. State falsifiers from the confirmed contract; freeze claim rows via `methodology.md` and `visual.md`.
3. Generate any scorecard from frozen rows (`scoring-rubric.md`); record outside the packet via `verify record --scorecard-file <abs-path>`. `--min-confidence <0..100>` fails closed below the floor; `beta / uncalibrated` scores stay advisory, never release.
4. Return claim rows, coverage, limitations, and — for `verify record` — `on-track` | `impl-drift` | `prototype-drift` | `goal-or-assumption-break` | `evidence-missing` (`prototype-drift` for pre-impl issues).

A weak test is a gap; a human rating may cover an `abstained` dimension on same evidence, never a missing conclusion.
