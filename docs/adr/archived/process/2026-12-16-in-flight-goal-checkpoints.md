# ADR: Add opt-in high-risk in-flight goal checkpoints

Status: implemented — the workflow guidance gains opt-in high-risk pivot checkpoints only, with no new role, authority or engine surface.
Archived: 2026-12-17 — superseded by docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
Superseded-by: docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
Date: 2026-12-16
Scope: `mstar-verification`, `mstar-prepare`, `mstar-phase-gates`, `mstar-artifacts`, `mstar-roles` (`project-manager`, `verifier`), `mstar-sdd` and `mstar-iteration` workflow guidance.

## Problem

A confirmed Goal Contract and prototype are verified at final handoff, so a refuted assumption, silent fallback, prototype interaction drift or cross-plan semantic drift discovered late forces rework of everything built on the drifted slice. Waiting for final verification raises sunk work; adding a mandatory full-vertical-slice checkpoint ceremony to every plan taxes small plans, hotfixes and pure low-level atomic refactors that never face a high-risk pivot.

A Prepare-stage falsifier cohort tested this trade-off with 8 fixed cases (4 seeded-drift cases: refuted assumption, silent fallback/proxy pass, prototype interaction drift, cross-plan semantic drift; 4 clean controls), 2 interleaved repeats per arm and 32 runs total on one observed model (limitations: single model, single-turn packet visibility, prompt-level simulation, no cross-family validation). Early interception reached 4/4 drift cases (8/8 runs) and post-drift sunk work fell from 62.5% to 0%, with 0 clean false stops and 0 clean human interruptions. Clean-run overhead still exceeded guardrails: tokens +18.75% and wall-clock +131.66% (median +87.70%) against an owner +15% guardrail and a +30% pivot threshold.

## Decision

The workflow implements the **Pivot to Ambitious** arm: an opt-in, high-risk-only in-flight goal checkpoint mechanism carried entirely by existing Markdown guidance and the existing evidence contract. The full Lead default for all multi-task plans is not implemented.

- **Opt-in declaration.** A plan or iteration opts in only by declaring a `## Goal Checkpoints` section, limited to high-risk pivot boundaries: first exercise of a load-bearing Assumption, a cross-plan contract handoff, or an irreversible/expensive-to-unwind integration point. Absence of the section leaves the current continuous flow unchanged; 1–2 task plans, hotfixes and pure low-level atomic refactors owe no checkpoints.
- **CP fields.** Each CP names its slice boundary (`delivery.head_ref` for an inter-plan CP), first-tested `G<N>` Goal items and Assumptions, one discriminating development-layer Checkpoint Probe with the observation that would disprove it, gated dependent tasks/plans, In-slice claims and Deferred-to-later-CP exclusions. Probes do not rely on a mock-only unit-test rerun and require no live provider, deployed environment, real device or authenticated account; separately authorized `mstar-e2e` is unchanged.
- **Pulse.** The owning producer runs the probe and records factual producer observations under the existing shared evidence contract, without a verdict. PM builds a clean bounded blind packet — frozen Goal Contract revision, applicable confirmed prototype slice or `N/A`, probe observation, In-slice claims and Deferred exclusions; no implementer self-assessment, source or diff — and sends it to a read-only `verifier` Checkpoint Pulse. The verifier judges only In-slice claims and returns claim rows, any counterexample and the smallest missing gap.
- **States and recovery.** PM records one state: `on-track` proceeds automatically with zero human interruption and tags the verified observation as reusable L4 evidence for its CP scope, invalidated only when a later commit touches that scope; `impl-drift` halts only dependent downstream work, routes a surgical fix to the owning implementer and re-runs only the affected probe; `goal-or-assumption-break` halts affected downstream work and invokes the existing `mstar-phase-gates` §B / `mstar-prepare` reopen path with the counterexample, escalating to the human only for a material change to the five owner-confirmed Goal Contract fields or `Blocked`; `evidence-missing` halts dependent scope and returns the probe to the producer to re-run or repair. Unrelated ready work stays parallel.
- **Inter-plan alignment.** `Rescheduling checkpoint` in iteration Phase 2 remains scheduling-only with its five frozen reasons. A declared inter-plan Goal Checkpoint evaluates cumulative `delivery.head_ref` goal and prototype alignment when a gated plan lands, before a dependent plan builds.
- **Unchanged authorities.** PM Acceptance stays the sole L4 completion authority; `verifier` stays strictly read-only; review-seat selection, budgets and truncation are untouched. No new role, review seat, numeric gate, score, report type, frontmatter key, store field or engine/CLI command is added.
- **Single authoritative contract.** The complete contract lives once in `mstar-verification/references/shared/evidence-contract.md` § Goal checkpoints; the prepare, phase-gate, plan-quality, plan-template, routing, verifier, acceptance, SDD and iteration surfaces carry compact pointers and action-specific rules.

## Alternatives considered

- **Full default Lead checkpoints for every multi-task plan.** Interception was strongest, but clean-run token and wall-clock overhead exceeded both the owner guardrail and the pivot threshold, and it would add ceremony to small plans, hotfixes and atomic refactors.
- **Mandatory extra review seat or numeric gate.** Rejected because PM Acceptance, `verifier` independence and review-seat selection already carry authority; a new seat or score would change authorities without evidence that the existing read-only verifier cannot judge a bounded slice packet.
- **Engine/CLI/store implementation or automatic scheduler.** Rejected because the mechanism reuses existing plan text, the producer evidence contract, the read-only verifier and the phase-gate reopen path; no executable contract change is needed for the recorded benefit.
- **Verify only at final handoff (current baseline).** Causes late discovery and sunk work across the slice or dependent plan, as the cohort's 62.5% post-drift sunk work showed.

## Consequences

- Plans that do not declare `## Goal Checkpoints` keep the existing continuous flow; no new ceremony, audit field or completion gate appears.
- Adopters gain early interception at declared high-risk pivots with zero human interruption on `on-track`, and reuse verified checkpoint observations as scoped L4 evidence.
- The safeguard against drift is only as good as the CP declarations and probe observations: a missing probe observation remains `missing`, and a `Deferred-to-later-CP` exclusion is never counted as drift.
- The cohort evidence is bounded to one model, single-turn packet visibility, prompt-level simulation and no cross-family validation; live SDD and engine reuse remain unmeasured, so adoption stays opt-in until broader evidence exists.
- Pointer surfaces stay compact to preserve skill line budgets; only the optional plan-quality and plan-template entries rise minimally for the new declaration text.
