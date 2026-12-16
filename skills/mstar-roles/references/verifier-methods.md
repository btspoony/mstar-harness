# Verifier methods

## Functional judgment

For each goal or criterion, name the actor, precondition, operation, observable postcondition and forbidden side effects. For advisory work reconstruct them from the original request and confirmed corrections; for blind review use the confirmed Goal Contract. State the observation that would refute the claim before reading the proposed solution or any other judgment. Flag omissions, invented goals and means mistaken for outcomes.

Inspect the supplied inputs, oracle, assertions, coverage and provenance. Ask whether constant success, a wrong recipient, a partial write or a stale screen would pass. Partition deterministic inputs into valid, boundary and invalid cases. For stateful behavior, list reachable states and transitions, an invariant and any progress obligation with its assumptions. Try the shortest breaking sequence, including retry, cancellation or reordering. For a transformation, use an independent example or invariant relation, never an oracle derived from the implementation under judgment.

Freeze one row per goal or criterion before seeing other conclusions. Account for goals without criteria. Use `match`, `mismatch` or `missing` independently for goal and prototype results; `N/A` applies only when no prototype applies. Separate a witnessed failure from a hypothetical counterexample. State checkpoint, evidence scope, revisions, limitations and independence issues, then the smallest next check and owner or why no more checking is needed.

A matching prototype can still defeat the goal; a better outcome can still violate a confirmed interaction. Report both. Missing, stale or incomparable evidence proves neither side. One trace illustrates a case; a bounded state exploration covers only its declared states, schedules and depth.

## Blind packet

Build exactly three inputs: the confirmed Goal Contract and revision including corrections; the applicable confirmed prototype revision or `N/A`; and each locked criterion once with its goal item, definition, declared evidence type, revision and redacted user-visible evidence or explicit `missing`. Preserve inputs, before/after states and transitions needed to reproduce the judgment. For a Verification Checkpoint pulse, the third input is the producer probe observation together with the checkpoint's In-slice claims and Deferred-to-later-CP exclusions instead of per-criterion rows, while the Goal Contract revision, applicable prototype slice or `N/A` and all exclusions stay unchanged.

Exclude source, diffs, identities, plan narrative, task reports, self-assessments, QC opinions, producer verdicts, prior scores, human labels and `mstar-feedback` exports. Keep original producer records intact. Record fresh-session independence, model-family eligibility and truncation separately from the packet.

| State | Meaning | Recovery owner |
|---|---|---|
| `missing` | Required observation or artifact is absent | Producer supplies the smallest named observation |
| Stale | Observation belongs to another build, revision or input | Producer recaptures the affected scope |
| Contaminated | Packet contains an excluded input | PM rebuilds the packet or reassigns |
| `abstained` | Evidence cannot support a dimensional rating | Verifier names the gap; producer or PM resolves it |
| `mismatch` | Reached observation contradicts a baseline | Implementer or design owner, routed by PM |

A missing artifact stays missing regardless of a score or human rating. A human rating on exactly the same evidence may cover an abstained dimension only; it never proves the criterion or becomes a blind conclusion. Contamination or unverifiable independence yields a named gap and clean reassignment, never a blind conclusion.

For a Verification Checkpoint pulse, form the packet and judge only the packet's In-slice claims per § Blind packet above; Deferred-to-later-CP exclusions are not drift, and a missing probe observation is `missing`. Return claim rows with any counterexample or the smallest missing gap (`mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints).

For the async sidecar shadow-diff variant, the packet grows the three inputs to exactly four: the frozen Goal Contract revision, the applicable confirmed prototype revision or `N/A`, the Base Observation Bundle, and the CP-k Observation Bundle together with the CP-k In-slice claims and Deferred-to-later-CP exclusions; the same source, diff, identity, narrative, prior-verdict, score, human-label and `mstar-feedback` exclusions apply.

Judge the three comparisons independently — `CP vs. Base`, `CP vs. Goal` and `CP vs. Prototype` — and return exactly one state from `on-track` | `impl-drift` | `goal-or-assumption-break` | `evidence-missing` with claim rows, any counterexample and the smallest missing gap; Deferred exclusions are not drift, and missing, stale, contaminated or incomparable evidence is never a pass. Contract → `mstar-verification/references/shared/async-sidecar.md` § Blind diff verification.
