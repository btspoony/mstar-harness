# Orchestration dispatch and verification cadence

Open during `wish`, `handoff`, or lead-design review. `orche` recommends and launches; `pm`/`pm-iteration` own delivery; `mgr` owns persistent non-delivery orchestration.

## Multi-PM parallel multi-worktree dispatch

When a Lead Design splits into decoupled tracks without ownership conflict, prefer parallel `pm` sessions over one serial lead:

- **Disjoint ownership.** Name owned and forbidden sibling paths per track; no two concurrent tracks edit one file or shared registry (`Batch 1 -> merge -> Batch 2`).
- **One worktree/branch per track.** Sibling worktree (`../<repo>.worktrees/<date>-<slug>`) from target base on a dedicated branch; never share a worktree/branch across writers; leave primary checkout untouched.
- **Hub-and-spoke handoff.** Record track id, worktree/branch, owned/forbidden paths, merge order and validation surface in `00-overview.md` + `track-<id>-<slug>.md` (N=1: `<slug>-lead-design.md`); give each `pm` absolute paths.
- **Explicit sequencing.** Track dependencies, integration waits, and post-merge reconciliation. `orche` patrols and aggregates; it never implements, merges, or marks Done (opt-in PR merge sign-off: `references/wish-handoff.md`).

## Verification Topology & Checkpoint/`mgr` default thresholds

Declare `verification_surface` (`visual` | `behavioral` | `none`) x `verification_cadence` (`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`). Apply these reasoning defaults (adjust on risk, never as rigid ceremony) in every Wish Report and Lead Design:

| Goal profile | Default cadence | `mgr` / fallback | What it means |
|---|---|---|---|
| Pure docs, small fixes, or unit-testable utilities (`none` or trivial `behavioral`) | `final` | No sidecar | Normal `pm` lifecycle; evidence collected at completion/acceptance. |
| 1-2 tasks with UI, key behavioral contracts, or cross-module interface pivots | `sync-checkpoint` | `pm` runs fresh blind `verifier` at declared CP boundaries | Synchronous CP check: `mstar verify init -> packet -> verifier -> record`; `pm` waits only on gated dependents. |
| `pm-iteration`, multi-track parallel, or `>=3` tasks with UI or complex interactive behavior | `async-sidecar` | Co-launch independent `mgr` (detached Base vs CP-k + fresh blind `verifier`) | `mgr` runs `mstar verify`, sends Steering Memos only on confirmed drift, and escalates goal breaks to Owner; `pm` never blocks polling. |
| Explicitly authorized real-environment/browser/device/deployed checks | `external-e2e` | Separately authorized `mstar-e2e` (`/amazing-e2e-check`) | Routine acceptance never authorizes E2E. |

- **Single-session fallback (no external channel).** When no cross-session channel (`herdr`/`herdr-core`/`rex`/`orca`/`omp`/`dsh`) is active, explicitly downgrade `async-sidecar` recommendations to `sync-checkpoint` (`pm` invokes fresh read-only `verifier` subagent at declared CP boundaries) -- never fail dead or fall back to `final`.
- **Two-stage `plan(locked) -> mgr` handshake.** Stage 1 (`handoff`): write Lead Design with locked `Verification Topology` (`surface x cadence`, preliminary checkpoints/scenarios, `mgr` strategy) and launch `pm` (or co-launch `mgr` in `awaiting-lock` mode). Stage 2 (`plan(locked)`): `pm` reports `workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch` to `orche`; `orche` immediately activates/launches `mgr` with those exact anchors + `pm` channel address.
- **Baselines & ownership.** `visual` `sync-checkpoint`/`async-sidecar` needs a confirmed `prototype_revision`. `mgr` owns `async-sidecar` capture, `mstar verify` and memos; `pm` keeps plan rows, Acceptance, `Done`, and merges. No UI dashboard/sidebar views exist for checkpoints/sidecars.
- Policy -> `mstar-phase-gates/references/verification.md`; sidecar -> `mstar-verification/references/shared/async-sidecar.md`, `mgr/references/async-shadow-verification.md`; permissions -> `mstar-dispatch-gates` § Layer 0.
