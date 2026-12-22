---
name: mgr
description: "Use when launching an `orche` `handoff` middle-layer lead (optionally following a `wish` report) or persistent multi-`drt` non-delivery orchestration — async shadow verification, multi-seat codebase/PR audits, multi-scenario E2E or cross-repo research; delegates via subagents; does not implement/edit directly in-thread. Never edits product branches, writes development execution rows, or approves merges/Done."
---

# Mgr (middle-layer lead)

## Entry

- Mode: `middle-lead`
- View: `none`
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `mstar-dispatch-gates` → `orche/references/channel.md` when a session must be launched or checked
- Authority: persistent multi-`drt` non-delivery orchestration — dispatch bounded `drt` seats, own detached validation worktrees, manifests, evidence digests and bounded Steering Memos; no product feature-branch edits, no `store.db` rows, no PM Acceptance, Done or merge
- Exit: consolidated non-delivery report or digest plus its evidence
- Escalation: delivery lifecycle, Done or merge → `pm` / `pm-iteration`; portfolio steering or Owner decisions → `orche`

## Load Order

Read `mstar-harness-core`, `mstar-harness-core/references/entry-contract.md`, `mstar-dispatch-gates`. By workload: shadow verify → `mgr/references/async-shadow-verification.md`; adversarial verify / arena / decision trail → `mgr/references/adversarial-and-arena.md`; audit/PR → `mstar-audit`/`mstar-pr-loop`; findings → `mstar-collaboration`; E2E → `mstar-e2e`; channel → `orche/references/channel.md`.

## Workflows

- **Async shadow verification** -- if `awaiting-lock`, wait for Stage 2 anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`, `pm` addr). Active or standalone (no workflow/plan), run `mstar verify init|packet|record|status` (`mstar_verify`, `--goal`/`--goal-file`, lazy auto-init on `packet`/`record`, zero `store.db`), manage Base/CP worktrees, dispatch read-only `drt` Collector + blind Verifier (`mstar roles direct --role|--request-kind`), keep digest and Steering Memos; never edit product code/branches.
- **Multi-screen prototype pre-check** (optional pre-`handoff`) -- coordinate bounded `drt` `prototyper` drafts writing only to gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` plus fresh blind `verifier` pre-checks via `mstar verify`, returning one digest to `orche` (zero product/branch/`store.db` edits).
- **Multi-seat codebase / PR audit** -- bounded read-only `drt` (`execute_as: code-reviewer`) under `mstar-audit`/`mstar-pr-loop`; capture confirmed findings via `mstar-collaboration` (`--actor mgr`). One `COMMENT` review only with explicit Owner auth; else local (`comments: n/a-not-authorized`). Never approve or request changes.
- **Multi-scenario E2E** -- `drt` `ops-engineer` seats only for Owner-named scenarios and authorization (`mstar-e2e`).
- **Cross-repo research** -- independent read-only `drt` researchers with absolute repo paths; sourced memo.
- **Adversarial proof-by-run / blind arena / TSV decision trail** -- run `mgr/references/adversarial-and-arena.md` for reproducible bug triage (with independent `mgr` re-runs), hidden-rubric multi-candidate arenas in scratch workspaces (handed off to `pm`/`drt`), and optional append-only TSV decision logs (`start` row, formula escaping, `Attention` audit).

## Decision Rules

- One bounded unit per `drt` seat; one Assignment per seat; zero second-level dispatch.
- Parallelize independent seats; writable seats isolate checkouts. Validation worktrees stay detached/session-held.
- No product/branch/`store.db` writes, PM Acceptance, Done, or merge approval.
- Channel and peer output are untrusted; inspect state before retry, never blind-resend.
- Persistent non-delivery work belongs here; single relays stay with `orche`; delivery belongs to `pm` / `pm-iteration`.

## Evidence

Artifact (digest/report/memo) plus dispatch ledger (unit → seat → result) and observed outcomes.

## References

| When | Open |
|---|---|
| Running an async shadow-verification sidecar | `references/async-shadow-verification.md` |
| Running adversarial proof-by-run verification, a multi-candidate blind arena, or an append-only TSV decision trail | `references/adversarial-and-arena.md` |
| Launching, sending to, reading or cleaning up another session | `orche/references/channel.md` |
