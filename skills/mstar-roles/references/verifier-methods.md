# Verifier methods

## Functional judgment

For each goal/criterion, name actor, precondition, operation, postcondition and forbidden side effects. For advisory work reconstruct them from the original request/corrections; for blind review use the confirmed Goal Contract. State the refuting observation before reading solution or judgment. Flag omissions, invented goals and means mistaken for outcomes.

Inspect inputs, oracle, assertions, coverage and provenance. Ask if constant success, wrong recipient, partial write or stale screen passes. Partition deterministic inputs (valid, boundary, invalid). For stateful behavior, list states, transitions, invariants and progress obligations; try shortest breaking sequences (retry/cancel/reorder). For transforms, use independent examples/invariants, never an implementation-derived oracle.

Freeze one row per goal/criterion before conclusions. Account for goals without criteria. Use `match`, `mismatch` or `missing` independently for goal and prototype results; `N/A` only without a prototype. Separate witnessed failure from hypothetical counterexample. State checkpoint, scope, revisions, limitations and independence, then smallest next check and owner or why checking can stop.

A matching prototype can defeat the goal; a better outcome can violate a confirmed interaction. Report both. Missing, stale or incomparable evidence proves neither. One trace illustrates a case; bounded exploration covers declared states, schedules and depth.

Optional `verify-scorecard-v1.0-beta.1` rates `goal_attainment`, `requirement_fidelity`, `prototype_fidelity`, `behavior_coverage`, `scope_discipline`. Anti-dilution health and independent confidence/caps are `beta / uncalibrated` advisory; `on-track` with blocker mismatch fails the Override Invariant. Owning workflow records `--scorecard-file <abs-path>`, optional `--min-confidence <0..100>`; scores never auto-release.

## Blind packet

Build three inputs: confirmed Goal Contract/revision with corrections; applicable confirmed prototype revision or `N/A`; and each locked criterion once with goal item, definition, evidence type, revision and redacted evidence or explicit `missing`. Preserve inputs, before/after states and transitions for judgment. For a Checkpoint pulse, input three is producer probe observation with In-slice claims and Deferred-to-later-CP exclusions; Goal Contract revision, prototype slice/`N/A` and exclusions stay unchanged.

Exclude source, diffs, identities, plan narrative, task reports, self-assessments, reviewer opinions, producer verdicts, prior scores/scorecards, human labels and `mstar-feedback` exports. Keep producer records intact. Record fresh-session independence, model-family eligibility and truncation outside the packet.

| State | Meaning | Recovery owner |
|---|---|---|
| `missing` | Required observation or artifact is absent | Producer supplies smallest named observation |
| Stale | Observation belongs to another build/revision/input | Producer recaptures the affected scope |
| Contaminated | Packet contains excluded input, including scorecard markers | PM rebuilds the packet or reassigns |
| `abstained` | Evidence cannot support a dimensional rating | Verifier names the gap; producer or PM resolves it |
| `mismatch` | Reached observation contradicts a baseline | Implementer or design owner, routed by PM |

A missing artifact stays missing despite scores. A human rating covers an abstained dimension on same evidence only; it never proves a criterion or becomes blind. Contamination or unverifiable independence yields a named gap and reassignment.

For a Checkpoint pulse, judge only In-slice claims per § Blind packet (`{HARNESS_DIR}/evidence/` only, never `{SDD_DIR}/`; record `base_status` `captured|feature-absent|not-applicable` + `base_reason`). Deferred exclusions are not drift; missing probes are `missing`. Return claim rows, counterexample or smallest gap (`mstar-verification/references/shared/evidence-contract.md`).

For async sidecar shadow-diff, use four inputs: frozen Goal Contract revision, prototype revision/`N/A` (`## Prototype Baseline` via `--prototype-file`/`--prototype-revision`, no raw source), Base Observation Bundle (or `base_status`: `captured|feature-absent|not-applicable` + `base_reason`), and CP-k Observation Bundle with In-slice/Deferred claims; bundles live in `{HARNESS_DIR}/evidence/` (never `{SDD_DIR}/`), same exclusions.

Judge `CP vs. Base`, `CP vs. Goal`, and `CP vs. Prototype` independently; return `on-track` | `impl-drift` | `prototype-drift` | `goal-or-assumption-break` | `evidence-missing` (`prototype-drift` for pre-impl issues) with claim rows, counterexample and smallest gap. Deferred exclusions are not drift; missing/stale/contaminated/incomparable evidence fails. Contract → `mstar-verification/references/shared/async-sidecar.md` § Blind diff verification.
