# Evidence contract

Use this mapping with the owning report; it introduces no new report or evidence file.

## Producer observation

Retain these facts for each scenario in the SDD or E2E report's existing fields:

- Scenario and criterion IDs, goal item, contract revision and applicable prototype revision.
- Declared evidence kind, captured build/head, environment, tool and version, viewport/container and theme where applicable.
- Input data, before state or why unavailable, driven steps and reached state.
- Expected and observed results, outcome, stable artifact references, coverage and exclusions.

Count **owed**, **reached** and **compared** states separately. Keep failures and blocked attempts. Exclude secrets, credentials and personal data at capture; if redaction removes the decisive fact, report the gap instead of exposing it.

Reuse evidence only with its original input identity, provenance and a reason it still applies. A changed build, input, revision or runtime invalidates the affected observation; recapture or re-judge that scope rather than relabeling an old artifact.

## Existing report mappings

- **SDD visual evidence** keeps `Contract result` and `Prototype result`, each independently `match | mismatch | missing`. Its scenario syntax and validators remain owned by `mstar-sdd`; capture obligations remain owned by `mstar-phase-gates`.
- **E2E evidence** keeps one scenario outcome of `passed | failed | not-run | blocked`, with actual build/environment identity, actions and artifact links. Its authorization and report remain owned by `mstar-e2e`.
- A unit/component/integration check keeps its exact command, selector and observed result. It does not acquire a scenario block or a visual claim.

Neither a full SDD report nor an E2E report is a blind packet.

## Blind packet

PM projects the producer observations into exactly three inputs:

1. The confirmed Goal Contract and revision, including confirmed corrections.
2. The applicable confirmed prototype revision or `N/A`.
3. Each locked criterion exactly once, with its definition, goal item, declared evidence type, revision and redacted user-visible evidence or explicit `missing`.

Preserve the inputs, before/after states and transitions needed to reproduce each judgment. Omit source, diffs, identities, plan narrative, task reports, self-assessments, QC opinions, producer verdicts, prior scores, human labels and `mstar-feedback` exports.

Keep the original producer records intact. Record fresh-session independence, model-family eligibility and truncation separately from the packet. Contamination or unverifiable independence means no blind result: request a clean reassignment or disclose the uncovered claims.

## Missingness

| State | Meaning | Recovery owner |
|---|---|---|
| `missing` | Required observation or artifact is absent | Producer supplies the smallest named observation |
| Stale | Observation belongs to another build, revision or input | Producer recaptures the affected scope |
| Contaminated | Blind packet contains an excluded input | PM rebuilds the packet or reassigns |
| `abstained` | Supplied evidence cannot support a dimensional rating | Verifier names the gap; producer or PM resolves it |
| `mismatch` | Reached observation contradicts a baseline | Implementer or design owner, routed by PM |

A missing artifact stays missing regardless of a score or human rating. A human rating on exactly the same evidence may cover an abstained dimension only; it never proves the criterion or becomes a blind conclusion.
