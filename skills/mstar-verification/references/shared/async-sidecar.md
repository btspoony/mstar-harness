# Async shadow-worktree verification sidecar

Authoritative sidecar contract. State transitions run through `mstar verify init|packet|record|resolve-memo|status --run <id>` (MCP `mstar_verify`; `resolve-memo` is coordinator-seat only — leaf seats refuse `verify.leaf-seat-forbidden`); no new role mapping, review seat or schema key; nothing tracked depends on gitignored evidence. Standalone for `mgr`/`drt` without a run/plan.

## Roles and authority

Layer 3 method; Layer 0/2 authority → `mstar-dispatch-gates/SKILL.md`, `mgr/references/async-shadow-verification.md`.

- **Primary PM.** Coordinates feature work and L4 Acceptance; never runs shadow orchestration.
- **`mgr` (non-delivery lead).** Runs sidecar orchestration: detached validation worktrees, dispatches Collector and fresh read-only Verifier as native host subagents (`mstar-host`), four-input packet, evidence root; `orche/references/channel.md` for Steering Memos to PM, digests to `orche`. Dispatch/teardown/patrol → `mgr/references/async-shadow-verification.md`.
- **Collector.** `drt` seat (`execute_as: ops-engineer`, `task_category: evidence-collection`) via product-read-only `mstar-verification` § Execution: runs `bootstrap`/`probe` in a supplied detached checkout, writes sanitized observations under `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/`, exits; never calls coordinator-seat verbs or edits branches.
- **Verifier.** Fresh read-only `drt` seat (`execute_as: verifier`) on the clean four-input packet only; never receives source, diffs, identities or plan/implementer/PM narrative.

## Async Verification

A plan selects `verification_cadence: async-sidecar` with `verification_surface` `visual`/`behavioral` (`none` invalid; `mstar-phase-gates/references/verification.md`) and `## Async Verification` before `plan(locked)`; missing section/field soft-lands as `recovery.warnings[]`. Fields:

- `base_sha` — immutable anchor from `branch.base`/`delivery.base_sha`; `mgr` records it in `manifest.json`.
- `bootstrap`/`probe` — deterministic local commands run identically in Base/CP-k checkouts. `visual` needs an ephemeral port, isolated temp state and real local visuals (no fake server); `behavioral` needs a deterministic command/state probe (no unit-test downgrade).
- `scenarios` — paired identical scenarios, inputs, viewport and theme across Base and CP-k.
- `redaction` — secrets, credentials, personal data excluded at capture; if redaction hides the decisive fact, record the gap.
- Dev-layer only: deployed, authenticated-account or real-device checks remain `mstar-e2e` exclusive (`external-e2e`).

## Shadow worktree and evidence

- **Validation worktrees.** Detached linked checkouts `../<repo>.worktrees/val-<run-id>-<base|cpK>` at immutable `base_sha`/`cp_sha`, tracked in `mgr`'s dispatch ledger (`mstar verify` owns `manifest.json` and regenerates `digest.md`; never hand-edit either). Creation/teardown → `skills/mgr/references/async-shadow-verification.md`.
- **Evidence root layout.** `mstar verify` (prepare-time gate → `mstar-phase-gates/references/verification.md`) owns `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/manifest.json` (never `{SDD_DIR}/`; `<plan-id>` when `--plan` differs from `--run`): `run_id`, `plan_id`, `verification_surface`, `base_sha`, `base_status` (`captured|feature-absent|not-applicable`), `base_reason`, `async_config` (`bootstrap`/`probe`/`scenarios`/`redaction`), `worktrees[]`, goal contract, `prototype_revision`, `prototype_file`, append-only `cp` `attempts[]` (`attempt_id`, `cp_sha`, pointers, verifier state, reusable-L4 tag, stamped `goal_contract_revision`/`prototype_revision`). `{base,cp-<k>}/<attempt>/` hold `observation.md`, `captures/<scenario-id>.png`, `report.md`; `diff-index.md` pairs Base<->CP-k; `steering/<memo-id>.md`; `digest.md` regenerated. `visual` without Base/`feature-absent`+reason refuses `verify.base-missing`; lone `--observation` refused unless `feature-absent`+reason.
- **Append-only attempts.** Keyed by immutable `cp_sha` + `attempt_id`, writing only fresh `base/<attempt>/` and `cp-<k>/<attempt>/` paths, never overwritten or reused; every capture/recapture opens a new attempt; a changed-head fix opens a new attempt at the new `cp_sha`, keeping failing pairs separate from recovery.
- **Reuse and invalidation.** Follow `mstar-verification/references/shared/evidence-contract.md`; missing, stale or contaminated evidence never passes.

## Blind diff verification

A clean four-input packet (`mstar-roles/references/verifier-methods.md` § Blind packet; per `mgr/references/async-shadow-verification.md`): frozen Goal Contract revision; confirmed prototype revision or `N/A` (`## Prototype Baseline` pointer to `prototype_file` when set, never raw source so no false `verify.packet-contaminated`); Base Observation Bundle; CP-k Observation Bundle plus In-slice/Deferred claims. Exclude source, diffs, identities, plan/implementer/PM narrative, prior verdicts/scores and `mstar-feedback`.
`mstar verify packet` is canonical provenance: `record --verdict on-track` on `visual`/`behavioral` requires `--packet <abs-path>` from it (`mstar verify journey` exempt); hand-authored, replayed or stale-revision packets refuse `verify.packet-contaminated`; `--base-observation`/`--cp-observation` also reject `code-review.md`, source extensions, `diff --git `, `@@ -` and prior-verdict markers. Packet build scans `--in-slice` and `--deferred` for prototype waiver language, refusing `verify.prototype-waiver-unattested` without a matching active Owner receipt (`--owner-waiver-receipt`/`--owner-decision-file`).

The read-only Verifier judges `CP vs. Base`, `CP vs. Goal`, `CP vs. Prototype` and returns one state `on-track` | `impl-drift` | `prototype-drift` | `goal-or-assumption-break` | `evidence-missing` (`prototype-drift` for baseline issues) with claim rows, any counterexample and the smallest missing gap. Deferred exclusions are not drift; missing, stale or contaminated evidence never passes and is a named gap.

## Steering and PM disposition gate

- **`on-track`.** Zero PM interruption: verified observation is reusable L4 evidence for its CP scope in `manifest.json`.
- **`impl-drift`, `prototype-drift`, or baseline regression.** `mstar verify record` writes `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/steering/<memo-id>.md` binding `cp_sha`, `attempt_id`, counterexample, Base<->CP and verdict pointers. `mstar verify resolve-memo --run <id> [--plan <plan-id>] --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> [--recovery-attempt <attempt-id>] [--reason <text>] [--owner-waiver-receipt <OD-NNN|dec-...>] [--owner-decision-file <abs-path>] [--harness <dir>]` (manifest and disk-only memos): `fixed-and-reverified` requires a post-failure `on-track` attempt for the same CP that is also the latest for that CP (`verify.recovery-invalid` otherwise); `owner-waived` requires non-empty `--reason` plus a matching active Owner receipt at current revisions (`verify.recovery-invalid` otherwise); `plan-reopened` closes the memo without waiving the CP (re-verification still required); failing/recovery pairs stay separate.
- **`goal-or-assumption-break`.** Pause and reopen via `mstar-phase-gates` §B / `mstar-prepare` (escalation card dispatch → `skills/mgr/references/async-shadow-verification.md`).
- **`evidence-missing`.** Bounded recapture; if still uncapturable, record the gap in the digest with no PM steering unless a gated task is blocked.
- **Acceptance, run land/archive & PR merge gate.** Gate semantics (soft-landing vs hard refusal; `coordination.steering-unresolved` blocks `run land`/`run archive`/`pr merge-gate`) → `mstar-phase-gates` + `mstar-artifacts/references/severity-and-findings.md`; inspect via `mstar verify status --run <id>`, clear memos via `mstar verify resolve-memo --run <id>`.
- **Standalone mode.** No run ledger/plan needed: `init|packet|record --run <id> [--goal <text>|--goal-file <abs-path>] [--prototype-revision <rev>] [--prototype-file <abs-path>]` (ad-hoc default `"ad-hoc"` with file else `"N/A"`; plan mismatch `verify.manifest-conflict`). `packet`/`record` lazy-init; `status`/`digest.md` show `base_status`, `base_reason`, `prototype_file`, memos, attempts and goal; `resolve-memo` needs no plan.

## Owner evidence digest

`{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/digest.md` holds the ≤10s owner view: `prototype_revision`/`prototype_file`, one row per CP attempt (`cp_sha`, `attempt_id`, verifier state, counterexample/gap, Base/CP, `diff-index.md`, bundle and verdict links; failing/recovery separate).
