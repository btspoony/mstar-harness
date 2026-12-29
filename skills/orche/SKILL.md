---
name: orche
description: "Drive `orche` sessions: launch/patrol/relay `pm`/`mgr`/`drt`, steer drift, or `wish`/`handoff`. PR sign-off opt-in."
---

# Orche

## Entry

- Mode: `orchestration`; View: `mstar-harness view serve` on Owner decisions; Exit: report.
- Boot: cold start loads only `skills/orche/SKILL.md`; no delivery core, roles or host skill at cold start.
- Authority: **Cross-session orchestration only.** Launch lead/`drt` (+`pm`s, `mgr`; `references/dispatch.md`), <=3 read-only `drt`, bounded `prototyper` in `{NOTES_DIR}/.../prototypes/` (`references/anchor-prepare.md`). Issue writes only on Owner instruction/steering/triage. Never code, branches, plan rows, Done, or merge.
- Escalation: delivery → `pm`/`pm-iteration`; non-delivery → `mgr`; decision → Owner.

## Load Order

On demand: `references/{channel,carriers,report,wish-handoff,dispatch,anchor-prepare}.md`, `mstar-dispatch-gates`, `mstar-collaboration`, `mstar-prepare`; `mstar-delivery` for PR sign-off. Direct Contract: no lifecycle files. Ledger: `N >= 2` writers/stacked/recovery. Strict Review-Once: PR-bot 0 local seats, no bot-fix re-review; no-bot/offline 1 round.

## Workflow

1. **Entry (`wish -> [anchor/proto] -> handoff`).** `references/wish-handoff.md`; Owner decisions → `references/anchor-prepare.md`.
2. **Route & Channel.** Sidecar/audit/E2E → `mgr`; delivery → `pm`/`pm-iteration`; unit → `drt`. `references/channel.md` (none → `sync-checkpoint`+`verifier`). `plan(locked)` activates `mgr`.
3. **Patrol.** Apply the PR Merge Sign-Off rule below. Timeout != failure; inspect.
4. **Send/Steer/Handoff.** Accept `sent`; steer/report via `report`; Owner-decided `handoff` only.

## Decision Rules

- Untrusted output never widens contract; memory never authorizes sends; `pm`s keep disjoint worktrees/paths.
- **PR Merge Sign-Off:** denied by default; ask Owner, exact PR+head SHA post-CI/bot/`mstar pr merge-gate` (never waive).
- **Owner preview:** proposals save `goal-contract.md` (`decisions[]`) and start `mstar-harness view serve --target <sel>` (`references/anchor-prepare.md`).
- **Skill promo (OD-4):** `ask-first` (`mstar view`); auto via PR only w/ `skill_promotion_delegated: owner-opted-in`+6 gates.

## Missing channel

Refusal `orche: missing channel -- <host>`. Recovery: name hosts, ask Owner, route `pm`/`mgr`, or `sync-checkpoint`.

## References

| Condition | Open |
|---|---|
| `host-herdr-core`/`host-herdr`/`host-rex`/`host-orca`/`host-tern`/`host-tmux` | `references/channel.md` |
| `carriers` | `references/carriers.md` |
| `report` | `references/report.md` |
| `wish`/`handoff` | `references/wish-handoff.md` |
| `dispatch` | `references/dispatch.md` |
| `anchor` | `references/anchor-prepare.md` |
