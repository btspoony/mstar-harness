# Blind review

Runtime: `mstar verify` (`init|packet|record|status`).

## Input boundary

Accept the 3-input packet — or 4-input sidecar packet (`../shared/async-sidecar.md` § Blind diff verification) — per `mstar-roles/references/verifier-methods.md` § Blind packet: Goal Contract/rev, prototype/`N/A` (`## Prototype Baseline` via `--prototype-file`/`--prototype-revision`, no raw source), locked criteria (standard) or Base + CP-k bundles plus In-slice/Deferred claims (sidecar).

Exclude source, diffs, identities, plan/task narrative, self-assessments, review views, prior verdicts/scores, operator ratings and feedback; preserve decisive inputs/transitions.

## Eligibility

Requires a fresh, uninvolved session; inherit host default model, no default cross-family switch. PM records family identity/unavailability, session independence and truncation out of band.

On leaked excluded inputs or truncation, disclose reason/uncovered claims and request clean reassignment; if independence is unobservable record that limitation, never label ongoing consultation blind.

## Procedure

1. Check completeness and contamination first; a missing criterion is `missing`, not product failure.
2. State falsifiers from the confirmed contract; freeze claim rows via `methodology.md` and `visual.md`.
3. Optional ratings follow `scoring-rubric.md` (`uncalibrated`, non-gating; offline calibration retired) only after rows freeze.
4. Return claim rows, coverage counts, limitations, optional ratings (no total), and — for `mstar verify record` — one state: `on-track` | `impl-drift` | `prototype-drift` | `goal-or-assumption-break` | `evidence-missing` (`prototype-drift` for pre-impl prototype issues).

A weak/missing test is an evidence gap; a human rating may cover an `abstained` dimension on same evidence, never a missing criterion or conclusion.
