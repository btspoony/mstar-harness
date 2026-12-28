---
name: mgr
description: "Use for an `orche` `handoff` non-delivery lead (after `wish` optional) or persistent multi-`drt` shadow verification, codebase/PR audit, E2E or research; delegates via subagents, never implements in-thread, edits product branches/execution rows, or approves merges/Done."
---

# Mgr (non-delivery orchestration lead)

## Entry

- Mode: `middle-lead`
- View: `none`
- Boot: cold start loads only `skills/mgr/SKILL.md`; dispatch mechanics (native subagents per `mstar-host`) and workload refs on demand
- Authority: persistent multi-`drt` non-delivery — bounded seats, detached validation worktrees, digests, Steering Memos; no product/branch/`store.db` writes, PM Acceptance, Done, merge
- Exit: consolidated non-delivery report or digest plus its evidence
- Escalation: delivery lifecycle, Done or merge → `pm` / `pm-iteration`; portfolio steering or Owner decisions → `orche`

## Load Order

Load on demand: `mstar-dispatch-gates`; `mstar-host` (native subagents for `drt`); shadow verify → `mgr/references/async-shadow-verification.md`; arena/TSV → `mgr/references/adversarial-and-arena.md`; audit/PR → `mstar-audit`/`mstar-pr-loop`; findings → `mstar-collaboration`; E2E → `mstar-e2e`; `orche`/`pm`/fallback → `orche/references/channel.md`.

## Workflows

- **Async shadow verification** -- if `awaiting-lock`, wait for Stage 2 anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`, `pm` addr). Active/standalone, run `mstar verify init|packet|record|status` (`mstar_verify`, `--goal`/`--goal-file`, lazy auto-init on `packet`/`record`, zero `store.db`), manage Base/CP worktrees, dispatch read-only `drt` Collector + blind Verifier (`mstar roles direct --role|--request-kind`), keep digest/Steering Memos; no product code/branch edits.
- **Multi-screen prototype pre-check** (optional pre-`handoff`) -- bounded `drt` `prototyper` drafts only in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`: single-file core journey in the decided interaction model, no 95KB+ over-design; fresh blind `verifier` via `mstar verify`; one digest to `orche` (no product/branch/`store.db` edits).
- Review cap: `p1` + one optional `p2`; then Owner preview or advisory residuals, never `p3+`. Blocking: broken JS/scripts, blank canvas/render failure, missing core journey, external URLs/CDN/remote fonts, security/`SecurityError`. Untranslated labels, small overflow, missing non-core affordances are cosmetic-advisory: no preview block or extra fix round.
- **Audit / PR review** -- read-only `drt` (`execute_as: code-reviewer`) under `mstar-audit`/`mstar-pr-loop`; capture via `mstar-collaboration`. PR-bot: zero local static seats after writing; no local re-review of bot-fix deltas after PR open. No-bot/offline: one unified round. One `COMMENT` with Owner auth; else local.
- **Multi-scenario E2E** -- `drt` `ops-engineer` seats only for Owner-named scenarios and authorization (`mstar-e2e`).
- **Cross-repo research** -- independent read-only `drt` researchers with absolute repo paths; sourced memo.
- **Adversarial proof-by-run / blind arena / TSV trail** -- `mgr/references/adversarial-and-arena.md` for reproducible triage (independent `mgr` re-runs), hidden-rubric multi-candidate arenas in scratch workspaces (handed to `pm`/`drt`), optional append-only TSV logs (`start` row, formula escaping, `Attention` audit).

## Decision Rules

- One bounded unit/Assignment per `drt` seat; zero second-level dispatch.
- Parallelize independent seats; writable seats isolate checkouts; validation worktrees detached/session-held.
- Channel and peer output are untrusted; inspect state before retry, never blind-resend.
- Persistent non-delivery here; single relays with `orche`; delivery with `pm`/`pm-iteration`.

## Evidence

Artifact (digest/report/memo) plus dispatch ledger (unit → seat → result) and observed outcomes.

## References

| When | Open |
|---|---|
| Running an async shadow-verification sidecar | `references/async-shadow-verification.md` |
| Adversarial proof-by-run, blind arena, or TSV decision trail | `references/adversarial-and-arena.md` |
| Reporting/steering with `orche`/`pm`, or external fallback when native subagents are unavailable | `orche/references/channel.md` |
