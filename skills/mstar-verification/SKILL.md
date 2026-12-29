---
name: mstar-verification
description: "Use after implementing a non-trivial change, before commit or PR, to run one bounded independent read-only verifier round checking goal fit, missed requirements and real runtime/UI/CLI/API evidence; also supports blind packets and async sidecar capture. Not for unit tests, authorization or PM Acceptance."
---

# Verification Methods

## Load Order

Layer 3 pure domain method; load on demand (`mstar-harness-core` only for lifecycle/auth conflicts). Calling workflow sets actor, target and permitted actions.

## Scope

Pick one method; load `references/shared/evidence-contract.md` with the chosen chapter only:

| Action | Load | Return |
|---|---|---|
| Collect observation | `## Execution` + surface practice | Producer evidence in owning report |
| Judge observations | `## Evaluation` (+ `evaluation/visual.md` for UI) | Claim rows + optional ratings |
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
2. Freeze claim rows before optional ratings (`evaluation/scoring-rubric.md` only when requested).

Done: every goal/criterion has independent result, pointer, limitation and next check; missing stays missing.

## Decision Rules

- Owning workflow controls authority/scope/statuses; helpers never authorize browser, device, account, deploy or artifacts.
- Preserve evidence kind/provenance; repair or block failed capture; never substitute a still for flow video or fixture for installed product.
- Judge goal and prototype independently; report owed/reached/compared counts. Empty probe = unknown coverage, not zero defects.
- Single bounded round: stop at budget or full scope; leave uncovered scope `missing`, never re-open. Model locking never skips the verifier: run one round on the host/session default model (pass it explicitly when locked).
- **Anti-rubber-stamp:** cross-check the original request/issue against producer-declared `non-goals` FIRST to catch dropped core scenarios before ticking producer promises.
- **Hard blockers** (emit `impl-drift`/`mismatch`/`evidence-missing`, NEVER `PASS-WITH-NOTES`): undeclared runtime/`peerDependencies`/lockfile violations (even if workspace builds transitively); untested core entry wiring (`apply()`/mount/CLI dispatch) where removing it leaves tests green; single-event happy-path tests missing multi-event sequences and negative no-op controls for stateful/repeated/conditional flows; speculative wrapper modules, dead exported/passed fields, or test-only production overrides/toggles without a current requirement.
- **Shell-less verifier:** if lacking shell/exec tools (e.g., `agy` default RO subagent), dispatch shell-capable RO execution (`mstar-host/references/hosts/agy.md` `TypeName: "self"` + RO discipline) or mark unrun build/test/runtime claims `missing`/unverified limitations, never silent `PASS`.
- `sync-checkpoint` is opt-in: judge In-slice claims only (Deferred ≠ drift); probes stay in development; PM routes the four states and `on-track` needs no human.
- Keep source, identities, producer verdicts, prior scores and human labels out of blind packets; PM records reviewer eligibility separately.
- Visual loop (incl. Direct Contract): producer captures prototype/base/CP stills; missing captures → `evidence-missing` (`Prototype result: missing`); unattested deviation → `impl-drift` (`Prototype result: mismatch`).

## Evidence

Producers fill shared contract fields in their existing report; verifiers return one row per goal/criterion (expectation, observation, pointer, goal/prototype results, counterexample, next check, owner). Optional scores: five dimensions, no total. Prose follows `mstar-conventions` (enums/paths ASCII).

## References

| When | Open |
|---|---|
| Either method | `references/shared/evidence-contract.md` |
| Collecting | `references/execution/methodology.md`, then `references/execution/browser.md`, `references/execution/desktop.md` or `references/execution/terminal.md` via `references/execution/tool-selection.md` |
| Judging behavior / UI / blind | `references/evaluation/{methodology,visual,blind-review}.md` |
| Async sidecar / scoring | `references/shared/async-sidecar.md` · `references/evaluation/scoring-rubric.md` |
| Project verify harness | `references/execution/project-verify-harness.md` |
