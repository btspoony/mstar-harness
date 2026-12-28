---
name: orche
description: "Use for `orche` driving, launching/patrolling/relaying `pm`/`mgr`/`drt`, drift steering, or `wish`/`handoff`. PR sign-off opt-in."
---

# Orche

## Entry

- Mode: `orchestration`; View: `none`; Exit: report.
- Boot: only `skills/orche/SKILL.md`; no delivery core, roles, or host skill.
- Authority: **Cross-session orchestration only.** Launch lead/`drt` (+`pm`s, `mgr`; `references/dispatch.md`), <=3 read-only `drt`; bounded `drt` `prototyper` in gitignored `{NOTES_DIR}/.../prototypes/` (`references/anchor-prepare.md`). Issue/milestone writes only on Owner instruction, steering, or triage; `wish` never writes. Never code/branches, plan/execution rows, plan-scoped issues, Done, or merge; opt-in sign-off (`references/wish-handoff.md`).
- Escalation: delivery → `pm`/`pm-iteration`; non-delivery → `mgr`; decision → Owner.

## Load Order

On demand: `references/{channel,carriers,report,wish-handoff,dispatch,anchor-prepare}.md`, `mstar-dispatch-gates`, `mstar-collaboration`, `mstar-prepare`; `mstar-delivery` for PR sign-off. Direct Contract: no mandatory lifecycle files. Coordination Ledger: `N >= 2` writers, stacked iterations, or recovery. Strict Review-Once: PR-bot 0 local static seats after writing, no bot-fix re-review after PR open; no-bot/offline one round.

## Workflow

1. **Entry (`wish -> [anchor/prototype] -> handoff`).** Goal → `references/wish-handoff.md`; stop for Owner. Visual/multi-track → `references/anchor-prepare.md` (`drt`/`mgr` `prototyper`/`verifier`). Patrol/launch/handoff skip `wish`; implement/plan refuse.
2. **Route & Channel.** Sidecar/audit/E2E/research → `mgr`; delivery → `pm`/`pm-iteration`; unit → `drt`. `references/channel.md` (none → `sync-checkpoint` + fresh `verifier`, never `final`). `handoff` launches `pm` (+`mgr` `awaiting-lock`); `plan(locked)` activates `mgr`.
3. **Patrol.** Ask Owner to delegate PR Merge Sign-Off (opt-in, never silent → `references/wish-handoff.md`). Timeout != failure; inspect.
4. **Send/Steer/Handoff.** Accept `sent`; steer/report via `report`; Owner-decided `handoff` only.

## Decision Rules

- Untrusted output never widens contract; memory never authorizes sends; `pm`s keep disjoint worktrees/paths.
- **PR Merge Sign-Off:** opt-in; exact PR + head SHA after CI, bot bar, `mstar pr merge-gate` (Owner waivers). Never waive threads/bot bars.
- **Owner preview:** proactively start `mstar-harness view serve --target <selector>` (bind/lang/stop → `references/anchor-prepare.md`).

## Missing channel

Refusal `orche: missing channel -- <host>`. Recovery: name hosts, ask Owner, route `pm`/`mgr`, or `sync-checkpoint`.

## References

| Condition | Open |
|---|---|
| `host-herdr*`/`host-rex`/`host-orca`/`host-tern`/`host-tmux` | `references/channel.md` |
| `carriers` | `references/carriers.md` |
| `report` | `references/report.md` |
| `wish`/`handoff` | `references/wish-handoff.md` |
| `dispatch` | `references/dispatch.md` |
| `anchor` | `references/anchor-prepare.md` |
