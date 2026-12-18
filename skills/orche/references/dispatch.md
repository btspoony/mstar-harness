# Orchestration dispatch and verification cadence

Open during `handoff` or lead-design review when the goal may need multiple leads or a cadence beyond `final`. `orche` recommends and launches; `pm`/`pm-iteration` own delivery and `mgr` owns persistent non-delivery orchestration.

## Multi-PM parallel multi-worktree dispatch

When a Lead Design splits into decoupled tracks or subsystems that can advance concurrently without file-ownership conflict, prioritize parallel `pm` sessions over one serial lead:

- **Parallelize only with disjoint ownership.** Each track names its owned paths and forbidden sibling paths; no two concurrent tracks edit one file or shared registry. Shared registries or ordered dependencies stay with one owner or serialize into batches (`Batch 1 → merge → Batch 2`).
- **One worktree and branch per track.** Create a sibling worktree (`../<repo>.worktrees/<date>-<slug>`) from the target base and a dedicated branch. Never share a worktree, branch or uncommitted tree across concurrent writers; keep the primary checkout untouched on its base branch.
- **Handoff records the track matrix.** Save track id, worktree/branch, owned paths, forbidden sibling paths, dependencies/merge order and validation surface in the lead design. Hand off each track to its own `pm` session with the absolute lead-design path and its track row.
- **Sequencing stays explicit.** Record which tracks launch concurrently, which wait for a dependency or merge to the integration branch, and who reconciles shared files after a merge. `orche` patrols and aggregates; it never implements, merges or approves a track.

## Goal-driven Checkpoint & Sidecar Manager (`mgr`) recommendation matrix

Declare the plan's `verification_surface` (`visual` | `behavioral` | `none`) × `verification_cadence` (`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`); this matrix recommends cadence and `mgr` allocation from the goal.

| Goal profile | Cadence | `mgr` allocation | What it means |
|---|---|---|---|
| `none` or unit-testable `behavioral`; low risk, short horizon, no UI/visual fidelity | `final` | No sidecar | Normal `pm` lifecycle; evidence is collected at completion/acceptance. |
| Short 1–2 task `visual`/prototype-fidelity, complex interactive `behavioral`, or one high-risk refactor | `sync-checkpoint` | Single lead (`pm`); no continuous `mgr` unless an independent audit is requested | Verify synchronously at 1–2 named task/checkpoint boundaries; `pm` waits before advancing the dependent task. |
| Long `visual`/UI/prototype-fidelity or complex interactive `behavioral` (≥3 tasks), iteration-scale work, or long-running multi-track work | `async-sidecar` | Co-launch `pm` + `mgr`; `mgr` runs detached-worktree Base-vs-CP-k verification continuously | `mgr` dispatches independent Collector and read-only Verifier seats in its generated detached validation worktrees, reviews each checkpoint while `pm` implements, and sends Steering Memos only on confirmed drift (Owner escalation on goal/assumption break). `pm` never blocks on polling. |
| Explicitly authorized real-environment, browser, device or installed-deployment verification | `external-e2e` | Only through the separately authorized `mstar-e2e` workflow (`/amazing-e2e-check`) | Routine development acceptance does not authorize E2E; the plan's evidence points to the authorized run. |

- The plan declaration is authoritative; this matrix is the recommendation `orche` records in the Lead Design and `handoff` first message. Do not launch a sidecar when `final` suffices.
- A `sync-checkpoint` or `async-sidecar` `visual` plan needs a confirmed `prototype_revision` baseline; an `async-sidecar` owner is always `mgr`, while `pm` keeps lifecycle rows, PM Acceptance, `Done` and merges.
- Policy → `mstar-phase-gates/references/verification.md`; sidecar contract → `mstar-verification/references/shared/async-sidecar.md` and `mgr/references/async-shadow-verification.md`; permission matrix → `mstar-dispatch-gates` § Layer 0.
