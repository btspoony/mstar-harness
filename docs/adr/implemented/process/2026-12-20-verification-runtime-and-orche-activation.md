# ADR: Deterministic verification runtime and orchestrator checkpoint activation
Status: implemented — ships deterministic `mstar verify` state transitions, `plan done` enforcement, default verification topology thresholds, and the two-stage `plan(locked) -> mgr` handshake.
Date: 2026-12-20
Scope: `skills/orche`, `skills/mgr`, `skills/mstar-wish`, `skills/mstar-verification`, `skills/mstar-phase-gates`, `skills/mstar-prepare`, `skills/mstar-sdd`, `skills/mstar-iteration`, `skills/mstar-roles`, `skills/mstar-use-cli`, `docs/runtime-reference.md`, and `.agents/skills/skills-routing-eval`.

## Problem

Three gaps caused in-flight verification checkpoints and async shadow sidecars to be skipped in practice:

1. **Conservative recommendation bias.** Orchestrator guidance told agents not to launch a sidecar when `final` could suffice, leaving multi-task UI and interactive deliveries without checkpoint verification or independent `mgr` oversight.
2. **Broken cross-session timing and missing fallback.** Co-launching `mgr` at handoff occurred before `plan(locked)` produced immutable anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`), and single-session hosts without an external channel had no explicit downgrade path besides failing or dropping back to `final`.
3. **Unenforced prose-only evidence flow.** Maintaining manifests, blind four-input packets, verdicts, and Steering Memos by hand made checkpoint verification error-prone and allowed `plan done` to proceed without checking open Steering Memos or incomplete verification.

## Decision

The verification workflow pairs deterministic CLI/engine primitives with explicit skill-level activation defaults:

- **Deterministic `mstar verify` runtime.** Five non-seat verbs (`mstar verify init`, `packet`, `record`, `resolve-memo`, `status`; MCP folded tool `mstar_verify` in the runtime profile) replace hand-authored manifests, blind packets, verdicts, and Steering Memo updates. `mstar plan done` enforces two hard refusal codes: `coordination.verification-incomplete` and `coordination.steering-unresolved`.
- **Default `Verification Topology` thresholds.** `mstar-wish` Wish Reports and `orche` Lead Designs emit `Verification Topology` (`verification_surface x verification_cadence x mgr`) by default:
  - `pm-iteration`, multi-track parallel work, or `>=3` tasks with UI or complex interactive behavior -> default recommend `async-sidecar` + independent `mgr` (detached Base vs CP-k validation worktrees + fresh blind `verifier`).
  - `1-2` tasks with UI, key behavioral contracts, or cross-module interface pivots -> default recommend `sync-checkpoint` (`pm` invokes a fresh blind `verifier` at declared CP boundaries).
  - Pure docs, small fixes, or unit-testable utilities -> `final`.
- **Single-session fallback.** When no external cross-session channel (`herdr`, `herdr-core`, `omp`, or `dsh`) is active, `async-sidecar` recommendations explicitly downgrade to `sync-checkpoint` (`pm` running a fresh read-only `verifier` subagent at declared CP boundaries) rather than failing dead or falling back to `final`.
- **Two-stage `plan(locked) -> mgr` handshake.** Stage 1 (`handoff`) writes the Lead Design with locked `Verification Topology` and launches `pm` (optionally co-launching `mgr` in `awaiting-lock` mode, idle until anchors arrive). Stage 2 (`plan(locked)`) requires `pm` to report `workflow_id`, `plan_id`, `plan_path`, `base_sha`, and `branch` back to `orche`, which immediately activates or launches `mgr` with those exact anchors and `pm`'s channel address.
- **Explicit loop touchpoints without new UI surfaces.** SDD loops run CP boundary checks between Steps 8 and 9 and verify `mstar verify status` before PM Acceptance / `plan done`. Iteration checklists declare verification topology in Phase 1 and process Steering Memos continuously without blocking unrelated ready work. Passive phrasing that invited skipping declared `verifier` pulses as discretionary review is removed. No dashboard or sidebar UI view is added for checkpoints or sidecars.

## Alternatives considered

- **Keep prose-only verification with stronger reminders.** Rejected because manual JSON/packet/memo authoring drifts across sessions and cannot enforce `plan done` deterministically.
- **Always force `async-sidecar` even on small or single-session tasks.** Rejected because spawning a sidecar for pure docs or unit-only utilities wastes coordination budget, and single-session hosts lack a cross-session channel to host an independent `mgr` process.
- **Silently fall back to `final` when no cross-session channel exists.** Rejected because dropping all in-flight verification on complex UI or interactive work forfeits early drift detection when synchronous checkpoints still work inside one session.
- **Add dashboard/sidebar visualization for checkpoints and sidecars.** Rejected as out of scope; operators inspect `mstar verify status` and the pre-materialized Owner digest directly without introducing a second UI surface to maintain.

## Consequences

- `orche` and `mstar-wish` carry slightly more decision structure in Wish Reports and Lead Designs while staying within task-pack byte budgets; `skills/orche/SKILL.md` keeps disjoint closure tokens (`wish+handoff` -> `references/wish-handoff.md`, `dispatch` -> `references/dispatch.md`) required by `task-packs.ts` while directing `wish`/`handoff` to load `references/dispatch.md` for full threshold details.
- `pm` incurs one additional Stage 2 anchor message on `plan(locked)` and a deterministic `mstar verify status` / `resolve-memo` check before `plan done`, preventing premature completion with open drift memos.
- Single-session runs retain in-flight blind verification via `sync-checkpoint` at the cost of synchronous pauses only on gated dependent tasks; unrelated ready work stays parallel.
- The MCP runtime profile expands by the five `verify.*` command ids (`85` total in `mstar_verify`).
- Maintainers regress routing behavior via six new cases in `.agents/skills/skills-routing-eval/assets/routing-evals.json` (including a `final` control group and an open Steering Memo refusal case).
