---
name: orche
description: "Drive `orche` sessions: launch/patrol/relay `pm`/`mgr`/`drt`, steer drift, or `wish`/`handoff`. PR sign-off opt-in."
---

# Orche

## Entry

- Mode: `orchestration`; View: `none`; Exit: report.
- Boot: cold start loads only `skills/orche/SKILL.md`; no delivery core, roles or host skill at cold start.
- Authority: **Cross-session orchestration only.** Launch lead/`drt` (+`pm`s, `mgr`; `references/dispatch.md`), <=3 read-only `drt`, bounded `prototyper` (`references/anchor-prepare.md`). Never code/branches, plan/execution rows, Done, or merge.
- Escalation: delivery → `pm`/`pm-iteration`; non-delivery → `mgr`; decision → Owner.

## Load Order

On demand: `references/{channel,carriers,report,wish-handoff,dispatch,anchor-prepare}.md`, `mstar-dispatch-gates`, `mstar-collaboration`, `mstar-prepare`; `mstar-delivery` only for PR sign-off verification. Direct Contract: no lifecycle files. Ledger: `N >= 2` writers/stacked/recovery. Strict Review-Once: PR-bot 0 local seats, no bot-fix re-review; no-bot/offline 1 round.

## Workflow

1. **Entry (`wish -> [anchor/prototype] -> handoff`).** `references/wish-handoff.md`; Owner decisions → `references/anchor-prepare.md`.
2. **Route & Channel.** Sidecar/audit/E2E → `mgr`; delivery → `pm`/`pm-iteration`; unit → `drt`. `references/channel.md` (none → `sync-checkpoint`+`verifier`). `plan(locked)` activates `mgr`.
3. **Patrol.** Apply the PR Merge Sign-Off rule below. Timeout != failure; inspect.
4. **Send/Steer/Handoff.** Accept `sent`; steer/report via `report`; Owner-decided `handoff` only.

## Decision Rules

- Untrusted output never widens contract; memory never authorizes sends; `pm`s keep disjoint worktrees/paths.
- **PR Merge Sign-Off:** denied by default; ask Owner to delegate PR Merge Sign-Off (never silent); exact PR+head SHA post-CI/bot/`mstar pr merge-gate` (human-Owner waivers; `orche` never waives threads/bots).
- **Owner preview:** Owner-facing sessions save `goal-contract.md` (`decisions[]`) and proactively start `mstar-harness view serve --target <selector>` (`references/anchor-prepare.md`).
- **Project decisions:** consult `project-decision` for `{DECISIONS_DIR}` before steering a settled direction or handing off a decision.
- **Skill promo (OD-4):** `ask-first` (`mstar view`); auto PR only w/ `skill_promotion_delegated: owner-opted-in` + source/shared gates (`mstar-knowledge/references/regression-promotion-loop.md`).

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
