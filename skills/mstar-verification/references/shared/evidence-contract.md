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

## Verification checkpoints

Reasoning default (adjust on risk) for 1-2 task UI, key contract, or cross-module pivot plans (`verification_cadence: sync-checkpoint` + `## Verification Checkpoints`, also single-session/no-channel fallback for `async-sidecar`); `final` fits docs, small fixes, or unit-only work. `plan prepare` warns `verification.cadence-active` -> `mstar verify init`/`status` (non-seat; MCP `mstar_verify`). Evidence lives exclusively under `{HARNESS_DIR}/evidence/<workflow-id>/{base,cp-<k>}/<attempt>/` (captures: `captures/<scenario-id>.png`), never `{SDD_DIR}/`. `plan done` soft-lands unlogged CPs/missing `manifest.json` (`recovery.warnings` `verification.incomplete`), refusing only `coordination.steering-unresolved` (`mstar verify resolve-memo`). No new role, seat, or score (`mstar-phase-gates/references/verification.md`).

Each Verification Checkpoint declares:
- Slice boundary: the tasks or plan that must land first (`delivery.head_ref` for an inter-plan checkpoint).
- First-tested Goal items (`G<N>`) and Assumptions this slice first exercises.
- One discriminating development-layer Verification Checkpoint Probe with its expected and disproving observation: no mock-only unit-test rerun, and no live provider, deployed environment, real device or authenticated account (separately authorized `mstar-e2e` stays unchanged).
- Gated dependent tasks or plans that may start only after the checkpoint is `on-track`.
- In-slice claims this slice makes and its probe can decide now.
- Deferred-to-later-CP exclusions: Goal items, prototype aspects or behavior this slice does not claim.

Capture Base before Task 1 (or via detached worktree) into `base/<attempt>/`; if absent at Base, pass `--base-status feature-absent --base-reason "<proof>"` (`visual` refuses `verify.base-missing` otherwise).

When a slice integrates or lands on `delivery.head_ref`, the producer runs the probe into `cp-<k>/<attempt>/`. PM runs `mstar verify init`/`packet` (refuses leaks incl. symlinks and `{SDD_DIR}/` paths), sends fresh read-only `verifier` the blind packet (Goal Contract revision, prototype slice/`N/A`, probe observation, In-slice/Deferred claims — no self-assessment, source or diff), and records the verdict via `mstar verify record` (generates `diff-index.md` for paired Base+CP in both cadences; `--report`/`--cp-sha` optional in-conversation; `verifier-methods.md` § Blind packet). Deferred exclusions are not drift; missing observations are `evidence-missing`.

PM records one state and its recovery:
- `on-track`: auto proceed with zero human interruption; tag the verified observation reusable L4 evidence for its CP scope, invalidated only when a later commit touches that scope.
- `impl-drift`: halt only gated/dependent downstream work, dispatch a surgical fix to the owning implementer, and re-run only the affected probe; no human interruption.
- `goal-or-assumption-break`: halt affected downstream work and invoke the existing `mstar-phase-gates` §B / `mstar-prepare` reopen path with the counterexample; escalate to the human only for a material change to the five owner-confirmed Goal Contract fields or `Blocked`.
- `evidence-missing`: halt dependent scope and have the producer re-run or repair the probe.

Unrelated ready work stays parallel. Inter-plan Verification Checkpoints evaluate cumulative `delivery.head_ref` goal and prototype alignment on gated plan landing and stay separate from `mstar-iteration` § Phase 2's scheduling-only `Rescheduling trigger`. PM Acceptance remains the sole L4 authority, `verifier` stays strictly read-only, and review-seat selection, budgets and truncation are untouched.

## Async shadow sidecar

The async shadow-worktree verification sidecar lives in `mstar-verification/references/shared/async-sidecar.md`: `mgr` owns orchestration, keeps paired sanitized Base vs CP-k observations and `diff-index.md` in `{HARNESS_DIR}/evidence/<workflow-id>/`, and dispatches a fresh read-only verifier with the four-input packet. It is the async counterpart to `sync-checkpoint` (which pulses inside the plan flow at high-risk pivots) and shares § Producer observation and § Blind packet (`mstar-roles/references/verifier-methods.md` § Blind packet).
