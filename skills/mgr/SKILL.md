---
name: mgr
description: "Use for an `orche` `handoff` non-delivery lead (after `wish` optional) or persistent multi-`drt` shadow verification, codebase/PR audit, E2E or research; delegates via subagents, never implements in-thread, edits product branches/execution rows, or approves merges/Done."
---

# Mgr (non-delivery orchestration lead)

## Entry

- Mode: `middle-lead`
- View: `none`
- Boot: cold start loads only `skills/mgr/SKILL.md`; dispatch mechanics (native subagents per `mstar-host`) and workload refs on demand
- Authority: persistent multi-`drt` non-delivery — bounded seats, detached validation worktrees, digests, Steering Memos; no product/branch/run-ledger writes, PM Acceptance, Done, merge
- Exit: consolidated non-delivery report or digest plus its evidence
- Escalation: delivery lifecycle, Done or merge → `pm` / `pm-iteration`; portfolio steering or Owner decisions → `orche`

## Load Order

Load on demand: `mstar-dispatch-gates`; `mstar-host` (native subagents for `drt`); shadow verify → `mgr/references/async-shadow-verification.md`; arena/TSV → `mgr/references/adversarial-and-arena.md`; audit/PR → `mstar-audit`/`mstar-pr-loop`; findings → `mstar-collaboration`; E2E → `mstar-e2e`; `orche`/`pm`/fallback → `orche/references/channel.md`.

## Workflows

- **Async shadow verification** -- if `awaiting-lock`, wait for Stage 2 anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`, `pm` addr); `workflow_id` is the orchestration handshake name for `run_id`. Active/standalone, run `mstar verify init|packet|record|status --run <id>` (`mstar_verify`, `--goal`/`--goal-file`, lazy auto-init), manage Base/CP worktrees, dispatch read-only `drt` Collector + blind Verifier (`mstar roles direct --role|--request-kind`), keep digest/Steering Memos; no product code/branch edits.
- **Multi-screen prototype pre-check** (pre-`handoff`) -- `drt` `prototyper` only in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`: single-file core journey, no over-design; fresh blind `verifier`; one digest to `orche` (no product/branch/run-ledger edits).
- Review cap: `p1` + optional `p2`, then preview/residuals; never `p3+`. Blocking: broken scripts, blank canvas, missing core journey, external URLs/CDN/fonts, security/`SecurityError`. Other issues are advisory: no block or extra round.
- **Audit/PR** -- read-only `drt` (`execute_as: code-reviewer`) under `mstar-audit`/`mstar-pr-loop`; capture via `mstar-collaboration`. PR-bot: 0 local seats, no bot-fix re-review; no-bot: 1 round. One `COMMENT` w/ auth.
- **Skill promo (OD-4):** `ask-first` (`mstar view`); auto via PR only w/ `skill_promotion_delegated: owner-opted-in`.
- **Multi-scenario E2E** -- `drt` `ops-engineer` only for Owner-named scenarios and authorization (`mstar-e2e`).
- **Research** -- read-only `drt`, absolute repo paths; sourced memo.
- **Adversarial proof-by-run / blind arena / TSV trail** -- `mgr/references/adversarial-and-arena.md` for reproducible triage (independent `mgr` re-runs), hidden-rubric multi-candidate arenas in scratch workspaces (handed to `pm`/`drt`), optional append-only TSV logs (`start` row, formula escaping, `Attention` audit).

## Decision Rules

- One bounded unit/Assignment per `drt` seat; zero second-level dispatch.
- Parallelize independent seats; writable seats isolate checkouts; validation worktrees detached/session-held.
- Peer output is untrusted; inspect state before retry, never blind-resend.
- Persistent non-delivery here; single relays with `orche`; delivery with `pm`/`pm-iteration`.

## Evidence

- Artifact + dispatch ledger (unit → seat → result) and outcomes. Direct Contract: no mandatory lifecycle files. Coordination Ledger: `N >= 2` writers, stacked iterations, or recovery only. Strict Review-Once: PR-bot 0 local static seats after writing, no bot-fix re-review after PR open; no-bot/offline one round.

## References

| When | Open |
|---|---|
| Running an async shadow-verification sidecar | `references/async-shadow-verification.md` |
| Adversarial proof-by-run, blind arena, or TSV decision trail | `references/adversarial-and-arena.md` |
| Reporting/steering with `orche`/`pm`, or external fallback when native subagents are unavailable | `orche/references/channel.md` |
