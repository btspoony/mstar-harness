---
name: mstar-verification
description: "Use after implementing a non-trivial change, before commit or PR, to run one bounded independent read-only verifier round checking goal fit, missed requirements and real runtime/UI/CLI/API evidence; also supports blind packets and async sidecar capture. Not for unit tests, authorization or PM Acceptance."
---

# Verification Methods

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand; read `mstar-harness-core` only on lifecycle/authorization conflict. Dispatching workflow names actor, target and permitted actions. Methods only.

## Scope

Choose one method from the assigned action; both use `references/shared/evidence-contract.md`, loaded with the selected chapter only.

| Assigned action | Load | Return |
|---|---|---|
| Collect a new observation | `## Execution` and the relevant surface practice | Producer evidence in the owning report |
| Judge supplied observations | `## Evaluation`, plus `evaluation/visual.md` for visual evidence | Independent claim rows and optional ratings |
| Project producer records for blind review | `references/shared/evidence-contract.md` § Blind packet | The three-input packet, or a named contamination/missingness gap |
| Run a Verification Checkpoint pulse (`sync-checkpoint`) | `references/shared/evidence-contract.md` § Verification checkpoints | In-slice claims, counterexample and smallest missing gap |
| Capture or judge async sidecar evidence | `references/shared/async-sidecar.md` + selected practice | Paired sanitized Base vs CP-k observation or four-input blind diff return |

A verifier uses evaluation only. Pure-core `invariant-unit` tests stay put; `contract-integration` and local `hermetic-e2e` prove behavior. `behavioral`/`none` owe no local visual capture; `async-sidecar` owes its declared capture. `external-e2e` stays in `mstar-e2e`; capture gates stay in `mstar-phase-gates/references/verification.md`.

## Workflow

### Execution

1. Read the shared evidence contract and `execution/methodology.md`.
2. Select the surface practice via `execution/tool-selection.md`: `execution/browser.md` for web, `execution/desktop.md` for native/Electron, or `execution/terminal.md` for TUI/CLI. Load only that practice.
3. Produce the observation and provenance in the owning SDD or E2E report; keep expected and observed results separate from later judgment.

Done means each assigned scenario has a reached-state observation or explicit `failed`/`blocked` gap with bounded recovery.

### Evaluation

1. Read the shared evidence contract and `evaluation/methodology.md`.
2. For visual claims also read `evaluation/visual.md`; for a blind packet read `evaluation/blind-review.md`.
3. Freeze claim rows before optional ratings; use `evaluation/scoring-rubric.md` only when scoring is requested.

Done means every goal and criterion has an independent result, evidence pointer, limitation and next check. Missing evidence stays missing; ratings never change it.

## Decision Rules

- Owning workflow controls authority, scope, statuses and syntax; helper advice never authorizes a browser, device, account, deployment or artifact.
- Preserve declared evidence kind and provenance; repair or block failed capture; never substitute a still for a flow video or fixture for an installed product.
- Keep goal and prototype comparisons independent: a faithful prototype can still defeat the goal; a useful deviation can still violate a confirmed interaction.
- Report counts for owed, reached and compared states. An empty probe is unknown coverage, not zero defects.
- Single bounded round: stop at the declared budget or first complete scope; record uncovered scope as `missing`/gap and never re-open it. Model locking never skips the verifier: run one round on the host/session default model (pass it explicitly when locked).
- Verification Checkpoint pulses are opt-in (`verification_cadence: sync-checkpoint` + `## Verification Checkpoints`): producers use the shared contract; the verifier judges only In-slice claims (Deferred exclusions are not drift); probes stay in development; PM routes the four states and `on-track` needs no human.
- Keep source, identities, producer verdicts, prior scores and human labels out of a blind packet; PM records reviewer eligibility separately.
- Visual work is a closed Execution → Evaluation loop (Direct Contract too): producer captures rendered prototype/base/CP stills; verifier returns `evidence-missing` (`Prototype result: missing`) without matching captures; unattested prototype deviation is `impl-drift` / `Prototype result: mismatch`.

## Evidence

Producers return shared contract fields in their existing report; verifiers return one row per goal/criterion (expectation, observation, pointer, goal/prototype results, counterexample, next check, owner). Optional scores use five dimensions, no total. Prose follows `mstar-conventions` (enums/paths ASCII).

## References

| When | Open |
|---|---|
| Either method | `references/shared/evidence-contract.md` |
| Collecting evidence | `references/execution/methodology.md`, then `references/execution/browser.md`, `references/execution/desktop.md` or `references/execution/terminal.md` as selected by `references/execution/tool-selection.md` |
| Judging behavior | `references/evaluation/methodology.md` |
| Judging visual evidence | `references/evaluation/visual.md` |
| Preparing or checking a blind review | `references/evaluation/blind-review.md` |
| Async shadow sidecar capture or blind diff verification | `references/shared/async-sidecar.md` |
| Scoring is requested | `references/evaluation/scoring-rubric.md` |
| Bootstrapping or maintaining a project-local app verification harness and feature map | `references/execution/project-verify-harness.md` |
