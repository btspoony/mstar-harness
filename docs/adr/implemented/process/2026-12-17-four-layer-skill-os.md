# ADR: Four-layer orthogonal skill OS and four-identity execution hierarchy

Status: implemented — the runtime contract is organized into four orthogonal layers and four execution identities with one permission matrix, one cross-session channel contract and one verification declaration.
Date: 2026-12-17
Supersedes: docs/adr/archived/architecture/2026-12-09-orche-communication-entry.md, docs/adr/archived/process/2026-12-16-async-shadow-worktree-verification-sidecar.md, docs/adr/archived/process/2026-12-06-frontend-verification-mode.md, docs/adr/archived/process/2026-12-16-in-flight-goal-checkpoints.md, docs/adr/archived/architecture/2026-11-30-entry-work-modes.md
Scope: `skills/` runtime contract, entry contract and inventory, dispatch gates, orchestrator/middle-lead/delivery/leaf entries, cross-session channel references, verification declarations and PM/method references.

## Problem

Cross-layer authority patches accumulated across `skills/`: "Shadow Orchestrator" was named as a one-off exception inside PM-only dispatch rules, `mstar-audit` and `mstar-e2e` carried "lead entries only" carve-outs, the PM role absorbed non-delivery orchestration, three near-duplicate `herdr-core`/`omp`/`dsh` channel manuals drifted apart, and four overlapping verification mechanisms used two `N/A` meanings and three `Checkpoint` meanings. Each patch made routing and authority harder to predict and every new identity or host added another copy.

## Decision

The runtime contract is reorganized into four orthogonal layers with a clean identity hierarchy:

- **Layer 0 — Four execution identities.** `orche` faces the Owner and owns cross-session launch, read-only patrol, progress/evidence aggregation, Steering Memos on confirmed drift and bounded relays. `mgr` is a lightweight middle-layer lead for persistent multi-`drt` non-delivery orchestration (async shadow verification, multi-seat audits, multi-scenario E2E, cross-repo research). `pm` / `pm-iteration` own the software delivery lifecycle only. `drt` is the single-seat leaf with zero delegation. Every entry is registered in the entry inventory with zero orphans; `orche-with-wish` folds into `orche`'s `wish`/`handoff` references; `grill-me` is classified as a bundled auxiliary skill.
- **Layer 1 — One permission matrix and one channel contract.** `mstar-dispatch-gates` carries one four-row Identity × Permission matrix (launch/dispatch, product branch, store rows, PR comment review, Done/merge) instead of a PM-only rule plus a bounded exception. `orche/references/channel.md` is the single cross-session channel contract for launch, send, read, timeout/retry, optional read-only patrol and cleanup across six standard mux carriers (`tern`, `tmux`, `herdr`, `herdr-core`, `rex`, `orca`) plus the `dsh` Agent Teams path; carrier detail lives in `orche/references/carriers.md`. omp is a supported host without a carrier and reaches cross-session work only through an external carrier; host-specific inline `On dsh:` patches return to `mstar-host`.
- **Layer 2 — Delivery lifecycle and one orthogonal verification declaration.** Plans declare `verification_surface` (`visual` | `behavioral` | `none`) × `verification_cadence` (`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`), replacing `ui_verification_mode`, `## Evidence Surface`, `## Goal Checkpoints` and the separate `mstar-e2e` policy split. The scheduling term is `Rescheduling trigger`; the verification term is `Verification Checkpoint`. Policy → `mstar-phase-gates/references/verification.md`.
- **Layer 3 — Pure domain methods.** Pure domain skills declare `Lifecycle-independent (Layer 3 pure domain method)` in their Load Order and load on demand as methods; `lintLoadOrder` recognizes that layer rule instead of a hardcoded four-name exemption list. Method skills describe *how*; the Layer 0 matrix decides *who* may fan out seats, post a PR review, capture an issue or write lifecycle rows.

## Alternatives considered

- **Keep the PM-only + bounded Shadow Orchestrator exception.** Rejected: every new orchestration identity would need another named carve-out, and the permission answers stay scattered across dispatch gates, audit and E2E skills.
- **Approach 2: three identities (`orche` / `pm` / `drt`) with `orche` owning direct `drt` orchestration.** Retained as the falsifier pivot; the 12-case boundary routing test routed 11/12 correctly under the four-identity arm (one `orche`/`mgr` steering-memo boundary ambiguity, below the 15% kill threshold), and the contract now states that an active sidecar's Steering Memo belongs to `mgr` while a standalone relay belongs to `orche`.
- **Keep per-carrier channel pages and the lead/direct verification split.** Rejected: they duplicated the same invariants and made method skills carry identity authority that Layer 0 owns.

## Consequences

- `store.db` plan/execution rows, feature branches, PM Acceptance, Done and merge execution remain `pm`-only; `pm` may execute bounded `facts-in-context` stay-in-lead edits only when preserved branch/QC/acceptance gates and a recorded `DelegationDecision` hold, whereas `orche` keeps a strict zero-edit boundary (no tracked files, product branches, or lifecycle rows). `drt` never dispatches; the blind read-only `verifier` stays independent.
- `orche` PR Merge Sign-Off is denied by default and allowed only under recorded opt-in Owner delegation bound to an exact PR and current head SHA with mandatory deterministic gates and human-Owner-only waivers (see [`2026-12-19-orche-delegated-pr-merge-signoff.md`](2026-12-19-orche-delegated-pr-merge-signoff.md)).
- Engine/CLI churn is limited to the plan front-matter schema and trace/baseline checks, the load-order layer rule and the coordination card constraint; no new store field or command is added.
- A plan's verification is now one declaration with explicit cadence; `none` is only valid with `final`, `external-e2e` belongs only to a separately authorized `mstar-e2e` workflow, and `async-sidecar` is owned by `mgr`.
- Skill descriptions shrink by over a quarter of their always-loaded length, and oversized branch-worktree/knowledge detail moves under `references/`.
