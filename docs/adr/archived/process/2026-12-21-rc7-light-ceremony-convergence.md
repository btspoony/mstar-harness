# ADR: RC7 light-ceremony convergence across verification, workflow, UI, and review

Status: implemented — passive workflow advisories, standalone `mstar verify`, collaboration-only dashboard views, and two-seat PR-bot-aware QC are the standing RC7 contract; the former `2026-12-11` proposed ADR is rejected as superseded.
Archived: 2026-12-31 — superseded by the single-UI clean cut, Strict Review-Once, and file-native run retirement decisions
Superseded-by: docs/adr/implemented/architecture/2026-12-27-single-ui-clean-cut.md, docs/adr/implemented/process/2026-12-28-contract-verify-review-once.md, docs/adr/implemented/architecture/2026-12-29-retire-execution-store-for-file-native-runs.md
Date: 2026-12-21
Supersedes: ../../rejected/process/2026-12-11-goal-driven-delivery.md
Scope: `mstar verify`, passive workflow lifecycle (`plan.run`, `plan.done`, `plan.prepare`, `workflow.close`, `milestone.*`), dashboard/UI/DSH collaboration-only views, hooks/host/agent alignment, and two-seat PR-bot-aware review selection (`mstar review seats`).

## Problem

After the passive workflow deceremony landed, four areas still carried heavy pre-RC7 ceremony or conflicting contracts:

1. **Unresolved proposed verification ADR.** The `2026-12-11` goal-driven delivery proposal remained `proposed` because it required human-rated anchor calibration and fixed-cohort adoption evidence before promotion, even though the runtime had already unified blind verification onto standalone `mstar verify` and moved Goal Contract and prototype baselines into Layer 3 `mstar-prepare` Anchor Bundles. Keeping the proposal alive implied an unshipped calibration gate and conflicted with the light-ceremony delivery model.
2. **Remaining workflow friction.** `assertPlanAdmission` still hard-refused non-parse ceremony findings in `lint.plan.*`; `workflow close` required a temporary JSON file for `delivery.compound` and refused deleted merged worktrees; `milestone.*` demanded explicit `--operation` UUIDs and `--expect-store` tokens; iteration compass `start_date`/`end_date` were mandatory; and `prototyper` lacked a non-branch `{NOTES_DIR}` write path.
3. **Execution views in UI surfaces.** Standalone `mstar dashboard`, `@mstar-harness/ui`, and the DSH panel still maintained six execution screens (`Runtime`, `Workflows`, `WorkflowDetail`, `Iterations`, `IterationDetail`, `Focus`), API routes, and projection freshness warnings that duplicated CLI status reads and emitted misleading stale banners on collaboration pages.
4. **Oversized local QC defaults.** Keeping a three-seat QC trio (`qc-specialist`, `qc-specialist-2`, `qc-specialist-3`) and `--tri` override duplicated automated PR review bots on low-risk diffs while adding seat overhead and stale `dispatch.tri-identity.invalid` terminology.

## Decision

The RC7 light-ceremony contract resolves all four areas with clean cuts and no compatibility aliases:

### 1. Unify blind verification on `mstar verify` and supersede the `2026-12-11` proposal

- Goal Contracts, confirmed prototype revisions, and independent blind product review remain supported as lightweight artifacts — anchored upstream under `{NOTES_DIR}/YYYY-MM-DD/<slug>/` when authored via Layer 3 `mstar-prepare` and verified through standalone `mstar verify init|packet|record|resolve-memo|status` (with no `store.db` or plan file required).
- `mstar verify record` includes the `prototype-drift` verdict for pre-implementation prototype baseline issues without forcing `impl-drift`, and shares `assertPrototypeRevisionMatches` for revision consistency checks.
- Heavy offline human-rated anchor calibration and fixed-cohort adoption evidence are retired as promotion gates. The five-dimension rubric (`docs/product-review-rubric.md`) and rating-record template (`docs/product-review-rating-record.md`) remain optional advisory documents labeled `uncalibrated` when used without recorded agreement; no score gates completion or merge.
- `docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md` moves to `docs/adr/rejected/process/` with `Status: rejected`, a frozen body, and `Superseded-by:` pointing here (per `adr.md`, `proposed/` records transition to `rejected/` and never archive).

### 2. Three-step light-ceremony passive workflow

- `assertPlanAdmission` downgrades non-parse/ceremony `lint.plan.*` and `lint.plan-quality.*` findings (Goal Contract prose, acceptance table formatting, prototype/cadence prose, optional frontmatter ceremonies) to Yellow `recovery.warnings[]`, reserving hard refusals for unreadable/unparseable documents, missing or invalid `plan_id`, path containment, and Red-line boundaries (safety/merge/store-integrity locks, `verify.packet-contaminated`, `coordination.steering-unresolved`).
- `plan.run` and `plan.done` derive a matching non-protected checkout scope cleanly (`plan.scope-derived`, `plan.scope-advisory` when scope differs advisories apply), and `plan.prepare` auto-resolves an unambiguous `--workflow` from `--plan`.
- `workflow.close` accepts inline `--compound-outcome <created|updated|skipped>` and `--compound-reason <text>` without requiring a temporary JSON file; omitting `delivery.compound` soft-lands as `delivery.compound-advisory`. Deleted merged worktrees soft-land as `delivery.merge-unverified-locally` after checking target-branch Git proof from the control checkout. Standalone plan close status checks report `PLAN_DELIVERY_*` codes (distinct from iteration `PHASE6_*`).
- `milestone.*` auto-generates `--operation` UUIDs and derives `--expect-store` when omitted while still enforcing explicit CAS values. Iteration compass `start_date`/`end_date` are optional (still validated as `YYYY-MM-DD` when supplied). `prototyper` has a non-branch notes-write path via shared `effectiveDirectTriggers` and `isPrototyperNotesWrite`.

### 3. Collaboration-only dashboard, UI, and DSH panel

- All six execution screens (`Runtime`, `Workflows`, `WorkflowDetail`, `Iterations`, `IterationDetail`, `Focus`), their view-models, API routes (`/api/runtime`, `/api/workflows`, `/api/iterations`), and the false execution-projection freshness banner on `Overview` are retired.
- Standalone `mstar dashboard`, `@mstar-harness/ui`, and the DSH panel expose three collaboration tabs: `Overview`, `Issues`, and `Milestones`. Retired URL hashes normalize to `#overview`.
- Engine `DashboardView` narrows to five collaboration-only views — `overview`, `issues`, `issue-detail`, `issue-flow`, and `milestones` — all with zero execution-store or projection dependency.

### 4. Two-seat QC and PR-bot-aware review seat selection

- `qc-specialist-3` (`qc3.md`) and all its host agent shells are retired as a clean cut with no alias. Two QC seats remain:
  - Seat 1: `qc-specialist` (`Architecture, contracts, and maintainability risk`, `qc1`) — owns `public-api-compatibility` and `cross-domain`.
  - Seat 2: `qc-specialist-2` (`Security, correctness, concurrency, and reliability risk`, `qc2`) — absorbs `concurrency` alongside `security`, `permission`, `destructive-action`, `compliance`, `authorization`, `data-migration`, and `pm-acceptance`.
- `--tri`, `assertTriIdentity`, `dispatch.tri-identity.invalid`, and the DSH read-only fan-out workflow `mstar-qc-tri` are renamed to `--dual`, `assertDualIdentity`, `dispatch.dual-identity.invalid`, and `mstar-qc-dual`. Targeted re-review caps at `N = 1–2` seats.
- `mstar review seats` adds `--pr-bot` (`prBotPresent`): when an active PR review bot handles routine diff review and `risks: []`, it returns `seats: []` (`0` local QC seats); without a bot it defaults to `1` seat (`qc-specialist`); declared risks add only their mapped lens seat(s) (`1–2` max); `--dual "<owner>: <reason>"` overrides to both seats regardless of `--pr-bot`. Per-task L2 review (`code-reviewer`) remains strictly opt-in (`taskReview: "none"` by default unless handoffs or protected risks are declared).

### 5. Companion hook, host, and agent alignment

- Reviewer agent shells (`agents/code-reviewer.md`, `agents/qc-specialist*.md`) allow live v6 commands (`review validate-qc-report`, `roles dispatch`, `audit validate`) in place of removed v5 entries.
- `hooks/git-guard.mjs` checks each `commit`/`push` invocation's own `-C` directory independently against default-branch protection and blocks `git checkout .` / `git checkout HEAD .` working-tree discards; `hooks/src/session-context.ts` treats storeless `{HARNESS_DIR}` directories cleanly as standalone workspaces and extracts shared pure Node-stdlib helpers into `hooks/src/_shared.ts`.
- `@mstar-harness/omp` recognizes confirmed Layer 3 `mstar-prepare` Anchor Bundles under `{NOTES_DIR}/YYYY-MM-DD/<slug>/goal-contract.md`; `@mstar-harness/dsh` enables authorized `mgr` child sessions to dispatch leaf seats while blocking `drt`/grandchild recursion and `mgr -> mgr` recursion, and surfaces visible seat launch/mount diagnostics.

## Alternatives considered

- **Keep the `2026-12-11` ADR in `proposed/` indefinitely until offline anchor calibration runs.** Rejected because it leaves the authoritative ADR tree contradicting the shipped standalone `mstar verify` workflow and implies unshipped gating obligations on ordinary plans.
- **Keep a three-seat QC trio and only add `--pr-bot`.** Rejected because `qc-specialist-3` duplicated reliability and concurrency concerns better consolidated into Seat 2, and maintaining three role shells across all hosts carried ongoing drift cost with no compensating risk coverage.
- **Keep retired execution views as read-only tabs behind a flag.** Rejected because execution state is already served read-only by `mstar plan status` / `mstar workflow status`, and maintaining duplicate projection-backed views violates the clean-cut rule and recreates stale-banner confusion.
- **Relax Red lines alongside ceremony gates.** Rejected because default-branch protection, unauthorized-merge guards, store integrity, blind-packet contamination, and unresolved Steering Memos protect safety and evidence boundaries that PR bots do not replace.

## Consequences

- **ADR tree coherence.** One implemented standing decision covers RC7 light-ceremony convergence; the `2026-12-11` proposal is preserved as a frozen `rejected/` record with matching two-way `Supersedes:` / `Superseded-by:` pointers, and the live implemented ADRs (`2026-09-17-bounded-review-seats.md`, `2026-12-06-zero-ceremony-intent-kernel.md`) match the two-seat `--dual` contract.
- **Lower delivery friction without losing backstops.** Clean plans proceed through the 3-step passive workflow (`plan run`, optional `plan progress`, `plan done`) plus `workflow close` with inline compound flags; non-parse lint, missing compound evidence, and deleted merged worktrees emit visible Yellow warnings, while PR CI, review bots, Red-line refusals, and Steering Memos remain enforced.
- **Simpler UI and review surfaces.** Collaboration dashboards depend solely on the collaboration authority (no execution-store or projection dependency), and local QC scales from `0` to `2` seats based on PR-bot presence and declared risks.
- **Migration cost.** Callers passing `--tri` or naming `qc-specialist-3` / `mstar-qc-tri` / `dispatch.tri-identity.invalid` fail immediately and must switch to `--dual` / `qc-specialist-2` / `mstar-qc-dual` / `dispatch.dual-identity.invalid`; scripts calling retired execution dashboard routes (`/api/runtime`, `/api/workflows`, `/api/iterations`) must use the CLI status commands instead.
- **Reconsider if** removing the third QC seat or defaulting to `0` local QC seats under `--pr-bot` allows concurrency, security, or cross-domain defects past PR bots and Steering Memos, or if retiring the calibration mandate creates conflicting product-review judgments that require a formal anchor set.
