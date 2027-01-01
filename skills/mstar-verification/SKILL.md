---
name: mstar-verification
description: "Use after implementing a non-trivial change, before commit or PR, to run one bounded independent read-only verifier round checking goal fit, missed requirements and real runtime/UI/CLI/API evidence; also supports blind packets and async sidecar capture. Not for unit tests, authorization or PM Acceptance."
---

# Verification Methods

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand (`mstar-harness-core` only for lifecycle/auth conflicts). Calling workflow sets actor, target and permitted actions. Project-local packs use `mstar verify bootstrap --app <name>`; owners check them with `mstar verify doctor --app <name>` before driving.

## Scope

Pick one method; load `references/shared/evidence-contract.md` with the chosen chapter only:

| Action | Load | Return |
|---|---|---|
| Collect observation | `## Execution` + surface practice | Producer evidence in owning report |
| Judge observations | `## Evaluation` (+ `evaluation/visual.md` for UI) | Claim rows + optional scorecard |
| Build blind packet | `shared/evidence-contract.md` § Blind packet | Three-input packet or gap |
| Checkpoint pulse (`sync-checkpoint`) | `shared/evidence-contract.md` § Verification checkpoints | In-slice claims, counterexample, gap |
| Async sidecar | `shared/async-sidecar.md` + selected practice | Base vs CP-k pair or 4-input blind return |

Verifier runs evaluation only. Pure-core `invariant-unit` stays put; `contract-integration`/`hermetic-e2e` prove behavior. `behavioral`/`none` owe no local visual capture; `async-sidecar` owes declared capture. `external-e2e` → `mstar-e2e`; capture gates → `mstar-phase-gates/references/verification.md`.

## Workflow

### Execution

1. Read `shared/evidence-contract.md` and `execution/methodology.md`.
2. Pick one surface via `execution/tool-selection.md`: `browser.md` (web), `desktop.md` (native/Electron) or `terminal.md` (TUI/CLI).
3. Record observations and provenance in the owning report, separate from judgment.

Done: every scenario has a reached-state observation or explicit `failed`/`blocked` gap with bounded recovery.

### Evaluation

1. Read `shared/evidence-contract.md` and `evaluation/methodology.md` (+ `evaluation/visual.md` for UI; `evaluation/blind-review.md` for blind packets).
2. Freeze claim rows before optional scoring (`evaluation/scoring-rubric.md`); owning workflow records via `verify record --scorecard-file <abs-path>`, with optional `--min-confidence <0..100>` failing closed without persisting below the floor.

Done: every goal/criterion has independent result, pointer, limitation and next check; missing stays missing.

## Decision Rules

- Owning workflow controls authority/scope/statuses; helpers never authorize browser, device, account, deploy or artifacts.
- Preserve evidence kind/provenance; repair or block failed capture; never substitute a still for flow video or fixture for installed product.
- Judge goal and prototype independently; report owed/reached/compared counts. Empty probe = unknown coverage, not zero defects.
- `verify-scorecard-v1.0-beta.1` separates anti-dilution health from independent confidence/caps. `beta / uncalibrated` scores are advisory, never auto-release or PM Acceptance; the Override Invariant rejects `on-track` with blocker mismatch.
- Single bounded round: stop at budget or full scope; leave uncovered scope `missing`, never re-open. Model locking never skips the verifier: run one round on the host/session default model (pass it explicitly when locked).
- **Anti-rubber-stamp:** cross-check the original request/issue (or confirmed Goal Contract) against declared `non-goals` FIRST to catch dropped core scenarios before ticking producer promises.
- **Hard blockers:** enforce `references/shared/evidence-contract.md` § Hard blockers (never `on-track`/`match` or ad-hoc `PASS-WITH-NOTES`; emit `impl-drift`/`mismatch`/`evidence-missing` when supplied evidence exposes them; route diff-only checks omitted from blind packets to the producer/coordinator).
- **Shell-less verifier:** lacking shell/exec tools, stay read-only (never dispatch/run product tests/builds); mark unrun build/test/runtime claims `missing`/unverified (never `on-track`/`match` or silent `PASS`) and return the gap for an authorized producer.
- `sync-checkpoint` is opt-in: judge In-slice claims only (Deferred ≠ drift); probes stay in development; PM routes the four states and `on-track` needs no human.
- Keep source, identities, producer verdicts, prior scores/scorecards and human labels out of blind packets; PM records reviewer eligibility separately.
- Visual loop (incl. Direct Contract): producer captures prototype/base/CP stills; missing captures → `evidence-missing` (`Prototype result: missing`); unattested deviation → `impl-drift` (`Prototype result: mismatch`).

## Evidence

Producers fill shared contract fields in reports; verifiers return one row per goal/criterion (expectation, observation, pointer, results, counterexample, next check, owner). Optional scorecard: five dimensions, health, confidence/caps; never replaces claim rows. Prose follows `mstar-conventions` (enums/paths ASCII).

## References

| When | Open |
|---|---|
| Either method | `references/shared/evidence-contract.md` |
| Collecting | `references/execution/methodology.md`, then `references/execution/browser.md`, `references/execution/desktop.md` or `references/execution/terminal.md` via `references/execution/tool-selection.md` |
| Judging behavior / UI / blind | `references/evaluation/{methodology,visual,blind-review}.md` |
| Async sidecar / scoring | `references/shared/async-sidecar.md` · `references/evaluation/scoring-rubric.md` |
| Project verify harness | `references/execution/project-verify-harness.md` |
