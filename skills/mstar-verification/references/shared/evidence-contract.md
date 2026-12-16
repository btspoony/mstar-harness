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

Opt-in only: a plan opts in by declaring `verification_cadence: sync-checkpoint` and `## Verification Checkpoints` with Verification Checkpoint (CP) entries; absence leaves the current continuous flow unchanged and imposes no checkpoints on 1–2 task plans, hotfixes or pure low-level atomic refactors. Declare a Verification Checkpoint only at a high-risk pivot boundary: first exercise of a load-bearing Assumption, a cross-plan contract handoff, or an irreversible/expensive-to-unwind integration point. This adds no new role, review seat, numeric gate, score or store/frontmatter key beyond the orthogonal verification declaration (`mstar-phase-gates/references/verification.md`).

Each Verification Checkpoint declares:
- Slice boundary: the tasks or plan that must land first (`delivery.head_ref` for an inter-plan checkpoint).
- First-tested Goal items (`G<N>`) and Assumptions this slice first exercises.
- One discriminating development-layer Verification Checkpoint Probe with its expected and disproving observation: no mock-only unit-test rerun, and no live provider, deployed environment, real device or authenticated account (separately authorized `mstar-e2e` stays unchanged).
- Gated dependent tasks or plans that may start only after the checkpoint is `on-track`.
- In-slice claims this slice makes and its probe can decide now.
- Deferred-to-later-CP exclusions: Goal items, prototype aspects or behavior this slice does not claim.

When a declared slice integrates (within a plan) or a gated plan lands on `delivery.head_ref` (inter-plan), the owning producer runs the probe and records factual producer observations under this contract's § Producer observation in the owning report (no verdict). PM sends the read-only `verifier` a clean bounded blind packet containing the frozen Goal Contract revision, applicable confirmed prototype slice or `N/A`, probe observation, In-slice claims and Deferred-to-later-CP exclusions — no implementer self-assessment, source or diff; packet rules come from `mstar-roles/references/verifier-methods.md` § Blind packet. The verifier judges only In-slice claims and returns claim rows, any counterexample and the smallest missing gap; Deferred exclusions are not drift, and a missing probe observation is `missing`.

PM records one state and its recovery:
- `on-track`: auto proceed with zero human interruption; tag the verified observation reusable L4 evidence for its CP scope, invalidated only when a later commit touches that scope.
- `impl-drift`: halt only gated/dependent downstream work, dispatch a surgical fix to the owning implementer, and re-run only the affected probe; no human interruption.
- `goal-or-assumption-break`: halt affected downstream work and invoke the existing `mstar-phase-gates` §B / `mstar-prepare` reopen path with the counterexample; escalate to the human only for a material change to the five owner-confirmed Goal Contract fields or `Blocked`.
- `evidence-missing`: halt dependent scope and have the producer re-run or repair the probe.

Unrelated ready work stays parallel. Inter-plan Verification Checkpoints evaluate cumulative `delivery.head_ref` goal and prototype alignment on gated plan landing and stay separate from `mstar-iteration` § Phase 2's scheduling-only `Rescheduling trigger`. PM Acceptance remains the sole L4 authority, `verifier` stays strictly read-only, and review-seat selection, budgets and truncation are untouched.

## Async shadow sidecar

The async shadow-worktree verification sidecar contract lives once in `mstar-verification/references/shared/async-sidecar.md`: `mgr` owns shadow-verification orchestration and dispatch, keeps paired sanitized Base vs CP-k observations in `.mstar/evidence/<workflow-id>/`, and dispatches a fresh read-only verifier with the four-input packet. It is the async counterpart to § Verification checkpoints (`sync-checkpoint`): Verification Checkpoints pulse synchronously inside the plan flow at declared high-risk pivots, while the sidecar (`async-sidecar`) captures paired Base vs CP-k evidence asynchronously off the Primary PM's critical path and uses this contract's § Producer observation and § Blind packet rules; packet rules grow in `mstar-roles/references/verifier-methods.md` § Blind packet.
