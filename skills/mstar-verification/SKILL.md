---
name: mstar-verification
description: "Use to collect product evidence or independently judge supplied evidence across browser, desktop, terminal, API or plugin surfaces. Not for unit tests, authorization, QC or PM Acceptance."
---

# Verification Methods

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the dispatching identity; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict. The dispatching workflow names the actor, target and permitted actions. Methods only; no execution authority.

## Scope

Choose one method from the assigned action. Both use `references/shared/evidence-contract.md`; load it with the selected chapter, not as a second workflow.

| Assigned action | Load | Return |
|---|---|---|
| Collect a new observation | `## Execution` and the relevant surface practice | Producer evidence in the owning report |
| Judge supplied observations | `## Evaluation`, plus `evaluation/visual.md` for visual evidence | Independent claim rows and optional dimensional ratings |
| Project producer records for blind review | `references/shared/evidence-contract.md` § Blind packet | The three-input packet, or a named contamination/missingness gap |
| Run a declared high-risk Verification Checkpoint pulse (`sync-checkpoint`) | `references/shared/evidence-contract.md` § Verification checkpoints | Independent judgment of only the In-slice claims, any counterexample and the smallest missing gap |
| Capture or judge async shadow sidecar evidence | `references/shared/async-sidecar.md` and the selected Execution or Evaluation practice | Paired sanitized Base vs CP-k observation or the four-input blind diff return |

A verifier uses evaluation only. Pure-core `invariant-unit` tests stay in their suite; `contract-integration` and local isolated `hermetic-e2e` prove development behavior. `behavioral` and `none` owe no local visual capture; `async-sidecar` owes its declared capture. `external-e2e` authorization stays in `mstar-e2e`; capture/publication gates stay in `mstar-phase-gates/references/verification.md`.

## Workflow

### Execution

1. Read the shared evidence contract and `execution/methodology.md`.
2. Select the surface practice from `execution/tool-selection.md` before acting: `execution/browser.md` for web, `execution/desktop.md` for native/Electron, or `execution/terminal.md` for TUI/CLI. Load only that practice.
3. Produce the observation and provenance in the owning SDD or E2E report; keep expected and observed results separate from later judgment.

Done means each assigned scenario has a reached-state observation or explicit `failed`/`blocked` gap with bounded recovery; an attempt or wrong-kind artifact is not completed.

### Evaluation

1. Read the shared evidence contract and `evaluation/methodology.md`.
2. For visual claims also read `evaluation/visual.md`; for a blind packet read `evaluation/blind-review.md`.
3. Freeze claim rows before optional ratings; use `evaluation/scoring-rubric.md` only when scoring is requested.

Done means every goal and criterion has an independent result, evidence pointer, limitation and smallest next check. Missing evidence stays `missing`; a rating never changes it.

## Decision Rules

- The owning workflow controls authority, scope, statuses and report syntax; helper advice never authorizes a browser, device, account, deployment or installed artifact.
- Preserve the declared evidence kind and provenance; repair or block failed capture, and never substitute a still for a flow video or a fixture for an installed product.
- Keep goal and prototype comparisons independent: a faithful prototype can still defeat the goal; a useful deviation can still violate a confirmed interaction.
- Report counts for owed, reached and compared states. An empty probe is unknown coverage, not zero defects.
- Single bounded round: stop at the round's declared budget or first complete scope, record uncovered scope as `missing`/gap and never re-open it. Inherit the host default model; no default cross-family model switch.
- Verification Checkpoint pulses are opt-in (`verification_cadence: sync-checkpoint` + `## Verification Checkpoints`): producer observations use the shared contract, the verifier judges only In-slice claims with Deferred-to-later-CP exclusions not counted as drift, and probes stay in the development layer; PM routes the four states and `on-track` needs no human.
- Keep source, identities, producer verdicts, prior scores and human labels out of a blind packet. PM records reviewer eligibility separately.

## Evidence

Producers return the shared contract fields in their existing report; verifiers return one row per goal/criterion (expectation, observation, pointer, goal/prototype results, counterexample, smallest next check and owner). Optional scores use five dimensions, no total. Prose follows `mstar-conventions` process lane (enums/paths ASCII).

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
