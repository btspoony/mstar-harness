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

Use the role-owned `mstar-roles/references/verifier-methods.md` § Blind packet for the three inputs, exclusions, eligibility record and missingness table. That chapter is loaded by PM Acceptance and the verifier; this shared contract supplies the producer observation mapping above.
