# Verifier methods

## Functional judgment

For each goal or criterion, name the actor, precondition, operation, observable postcondition and forbidden side effects. For advisory work reconstruct them from the original request and confirmed corrections; for blind review use the confirmed Goal Contract. State the observation that would refute the claim before reading the proposed solution or any other judgment. Flag omissions, invented goals and means mistaken for outcomes.

Inspect inputs, oracle, assertions, coverage, and provenance. Ask if constant success, wrong recipient, partial write, or stale screen would pass. Partition deterministic inputs (valid, boundary, invalid). For stateful behavior, list reachable states, transitions, invariants, and progress obligations; try shortest breaking sequences (retry, cancel, reorder). For transforms, use independent examples or invariants, never an oracle derived from the implementation.

Freeze one row per goal or criterion before seeing other conclusions. Account for goals without criteria. Use `match`, `mismatch` or `missing` independently for goal and prototype results; `N/A` applies only when no prototype applies. Separate a witnessed failure from a hypothetical counterexample. State checkpoint, evidence scope, revisions, limitations and independence issues, then the smallest next check and owner or why no more checking is needed.

A matching prototype can still defeat the goal; a better outcome can still violate a confirmed interaction. Report both. Missing, stale or incomparable evidence proves neither side. One trace illustrates a case; a bounded state exploration covers only its declared states, schedules and depth.

## Blind packet

Build exactly three inputs: the confirmed Goal Contract and revision including corrections; the applicable confirmed prototype revision or `N/A`; and each locked criterion once with its goal item, definition, declared evidence type, revision and redacted user-visible evidence or explicit `missing`. Preserve inputs, before/after states and transitions needed to reproduce the judgment. For a Verification Checkpoint pulse, the third input is the producer probe observation together with the checkpoint's In-slice claims and Deferred-to-later-CP exclusions instead of per-criterion rows, while the Goal Contract revision, applicable prototype slice or `N/A` and all exclusions stay unchanged.

Exclude source, diffs, identities, plan narrative, task reports, self-assessments, reviewer opinions, producer verdicts, prior scores, human labels and `mstar-feedback` exports. Keep original producer records intact. Record fresh-session independence, model-family eligibility and truncation separately from the packet.

| State | Meaning | Recovery owner |
|---|---|---|
| `missing` | Required observation or artifact is absent | Producer supplies the smallest named observation |
| Stale | Observation belongs to another build, revision or input | Producer recaptures the affected scope |
| Contaminated | Packet contains an excluded input | PM rebuilds the packet or reassigns |
| `abstained` | Evidence cannot support a dimensional rating | Verifier names the gap; producer or PM resolves it |
| `mismatch` | Reached observation contradicts a baseline | Implementer or design owner, routed by PM |

A missing artifact stays missing despite scores or human ratings. A human rating on the same evidence covers an abstained dimension only; it never proves a criterion or becomes blind. Contamination or unverifiable independence yields a named gap and reassignment.

For a Verification Checkpoint pulse, judge only In-slice claims per § Blind packet (`{HARNESS_DIR}/evidence/` only, never `{SDD_DIR}/`; record `base_status` `captured|feature-absent|not-applicable` + `base_reason`). Deferred exclusions are not drift; missing probes are `missing`. Return claim rows, counterexample, or smallest gap (`mstar-verification/references/shared/evidence-contract.md`).

For the async sidecar shadow-diff variant, the packet grows to four inputs: frozen Goal Contract revision, prototype revision/`N/A` (`## Prototype Baseline` pointer via `--prototype-file`/`--prototype-revision`, no raw source), Base Observation Bundle (or `base_status`: `captured|feature-absent|not-applicable` + `base_reason`), and CP-k Observation Bundle plus In-slice/Deferred claims; all bundles live exclusively in `{HARNESS_DIR}/evidence/` (never `{SDD_DIR}/`), same exclusions apply.

Judge `CP vs. Base`, `CP vs. Goal`, and `CP vs. Prototype` independently; return one state `on-track` | `impl-drift` | `prototype-drift` | `goal-or-assumption-break` | `evidence-missing` (`prototype-drift` for pre-impl prototype issues) with claim rows, counterexample, and smallest gap. Deferred exclusions are not drift; missing/stale/contaminated/incomparable evidence never passes. Contract → `mstar-verification/references/shared/async-sidecar.md` § Blind diff verification.
