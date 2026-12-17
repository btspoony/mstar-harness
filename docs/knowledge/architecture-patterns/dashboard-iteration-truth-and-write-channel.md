---
module: dashboard read model + dsh panel write surface
date: 2026-11-09
last_updated: 2026-12-17
problem_type: architecture_pattern
category: architecture-patterns
severity: high
---

# Dashboard read truth and the repository milestone write channel

## Problem

The dashboard once answered iteration facts from the wrong authority: lifecycle from a retired
document-registry row, plan membership from sparse links, and execution state from a projection that
carried only active-registered workflows. Its collaboration pages also exposed a project selector and
project detail route even though collaboration is repository-scoped.

## Read-model decisions

- **Execution lifecycle is a DTO member, derived once.** `IterationDTO.executionLifecycle` is
  `active | completed | stopped | failed | none`, computed in `composeIteration` from the workflow row.
  Do not re-derive it in a reader or in the UI.
- **Plan membership is the authored compass list.** The compass `plans:` frontmatter is projected
  and read as membership. No link registry exists and no link-backfill migration ships.
- **Terminal iteration workflows join the projection.** The projection carries active-registry
  workflows plus terminal `type === "iteration"` headers; terminal plan workflows never widen it.
- **Repository scope replaces project membership.** Collaboration views take no project selector.
  Overview has exactly `residuals`, `milestones` and `issueFlow`; it reads no execution store,
  projection or document source. The `projects` view, project detail route and project-option request
  are removed.
- **Runtime reads the current execution graph.** It uses the authoritative decoder inside the read
  transaction, pages with `limit`/`offset`, and establishes no coordinator or lease.

## Write-channel decisions (dsh panel)

- All repository milestone writes ride the existing `mstarPanelSnapshot` typert service (add / update /
  assign / remove), use the store revision from the same read envelope, and pass engine refusals
  through verbatim (`{ ok: false, code, message }`). The UI never re-words a store refusal.
- **Idempotency is per logical write.** Reuse one `operationId` while the answer is
  transport-ambiguous; settle it only on a terminal answer. A retry after an ambiguous timeout
  replays the store receipt instead of duplicating the write.
- The read reloads on success and refusal; no optimistic state survives a refusal. The write surface
  is absent when the host supplies no write channel.
- Milestone creation inserts `planned`; status changes belong to the edit control.

## Migration note

A projection recorded at an older format is dropped and rebuilt on the next read, never reinterpreted
across formats. The v12 collaboration upgrade is separate: it runs through
`mstar store upgrade --operator <name>`, records its deterministic maps in the upgrade receipt, and
refuses unsafe state before DDL. A repository with no Linear binding remains usable.
