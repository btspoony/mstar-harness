---
module: dashboard read model + dsh panel write surface
date: 2026-11-09
problem_type: architecture_pattern
category: architecture-patterns
severity: high
---

# Dashboard read truth and the milestone write channel

Status: active · Scope: dashboard read model + dsh panel write surface · Derived from iteration
`iter-<plan-id>`

## Problem

The dashboard answered three iteration facts from the wrong authority: lifecycle from a retired
document-registry row (`active` until archived), plan membership from sparse registry links, and execution state
from a projection that only carried active-registered workflows. Separately, the project page had no write
surface although the engine already owned milestone verbs.

## Read-model decisions

- **Execution lifecycle is a DTO member, derived once.** `IterationDTO.executionLifecycle` is
  `active | completed | stopped | failed | none`, computed only in `composeIteration` from the workflow row
  (`none` when no workflow exists). No second registration lifecycle exists: the workflow row's
  execution lifecycle is the only lifecycle shown on the iteration detail. Do not re-derive the arm in
  a reader or in the UI.
- **Plan membership is the authored compass list.** The compass `plans:` frontmatter is projected
  (`plans_json`, projection format version bump + migration) and read as the membership. No link
  registry exists and no link-backfill migration ships.
- **Terminal iteration workflows join the projection.** The projection carries active-registry workflows plus
  terminal `type === "iteration"` headers (`activeRegistration: false`); the workflows list keeps explicit
  active-registration membership at the read. Terminal plan workflows never widen it.
- **Multi-project membership is one truth.** The iteration workflow snapshot carries `projects` from
  the registration's repeated `--project` values; later changes go through ordinary
  registration/prepare facts. There is no separate link registry and no member array on the read DTO.

## Write-channel decisions (dsh panel)

- All milestone writes ride the existing `mstarPanelSnapshot` typert service (add / update / assign / remove),
  call the engine verbs with the store revision read in the same read envelope, and pass engine refusals
  through verbatim (`{ ok: false, code, message }`). The UI never re-words a store refusal.
- **Idempotency is per logical write.** One `operationId` is reused across retries while the answer is
  transport-ambiguous (deadline abort); it is settled only on a terminal answer (success or a non-transport
  refusal). A retry after an ambiguous timeout therefore replays the store receipt instead of duplicating the
  write. Do not mint a fresh id per attempt.
- The read reloads on both success and refusal; no optimistic read-model state survives a refusal. The write
  surface is absent when the host supplies no write channel — the page stays read-only.
- Milestone creation always inserts `planned` (the engine add verb has no status field); status changes belong
  to the edit control.

## Migration note

The compass-plans projection adds a column and bumps the projection format. A projection recorded at an
older format is dropped and rebuilt on the next read — never reinterpreted across formats — so no
operator step is owed. There is no execution schema upgrade: a store recorded at another execution
generation refuses `store.schema-unsupported`, and the supported move is a fresh `mstar store init`,
because Git documents and the collaboration lane hold the durable facts.
