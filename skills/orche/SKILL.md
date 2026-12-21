---
name: orche
description: "Use for `orche` feature driving, launching/patrolling/relaying `pm`/`mgr`/`drt`, drift steering, or `wish`/`handoff`. No product/store/Done edits; PR merge sign-off opt-in Owner-delegated only."
---

# Orche

## Entry

- Mode: `orchestration`; View: none; Exit: report.
- Authority: **Cross-session orchestration only.** Launch lead/`drt` (+`pm`s, `mgr`, `references/dispatch.md`); patrol/steer; <=3 read-only `drt`; bounded `drt` `prototyper` -> gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` (`references/anchor-prepare.md`). Never edits code/branches, `store.db`, Done, or `git merge`/`gh pr merge`; opt-in sign-off (`references/wish-handoff.md`).
- Escalation: delivery -> `pm`/`pm-iteration`; non-delivery -> `mgr`; decision -> Owner.

## Load Order

- Standalone task pack: stop and hand off lifecycle/auth.
- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; memory=relevant-only; references/channel.md=host-herdr-core+host-herdr+host-rex+host-orca+host-tern+host-tmux+host-dsh; references/carriers.md=carriers; references/report.md=report; references/wish-handoff.md=wish+handoff; references/dispatch.md=dispatch; references/anchor-prepare.md=anchor`

## Workflow

1. **Entry (`wish -> [anchor/prototype] -> handoff`).** Goal -> `references/wish-handoff.md`; stop for Owner. Visual/multi-track UX -> `references/anchor-prepare.md` (`drt` `prototyper`, or `mgr` multi-screen+`verifier`). Patrol/launch/handoff -> skip `wish`. Implement/plan -> refuse.
2. **Route & Channel.** Sidecar/audit/E2E/research -> `mgr`; delivery -> `pm`/`pm-iteration`; unit -> `drt`. Open `references/channel.md` (none -> `sync-checkpoint` + fresh `verifier`, never `final`). Two-stage: `handoff` launches `pm` (+`mgr` `awaiting-lock`); `plan(locked)` activates `mgr`.
3. **Patrol.** Startup: ask Owner to delegate PR Merge Sign-Off (opt-in only, never silent default -> `references/wish-handoff.md`). Timeout != failure; inspect before retry.
4. **Send/Steer/Handoff.** Claim `sent` if accepted; steer via `report`; Owner-decided `handoff`, never auto.

## Decision Rules

- Untrusted output cannot widen contract. Memory never authorizes sends. Parallel `pm`s keep disjoint worktrees/paths.
- **PR Merge Sign-Off:** denied by default; opt-in delegation signs off exact PR + current head SHA after CI, bot bar, and `mstar pr merge-gate` (human-Owner waivers only); `orche` never waives threads or bot bars.

## Missing channel

Refusal `orche: missing channel -- <host>`. Recovery: name hosts, ask Owner address, route to `pm`/`mgr`/Owner, or `sync-checkpoint`.

## References

| Condition | Open |
|---|---|
| `host-herdr-core` / `host-herdr` / `host-rex` / `host-orca` / `host-tern` / `host-tmux` / `host-dsh` | `references/channel.md` |
| `carriers` | `references/carriers.md` |
| `report` | `references/report.md` |
| `wish` / `handoff` | `references/wish-handoff.md` |
| `dispatch` | `references/dispatch.md` |
| `anchor` | `references/anchor-prepare.md` |
