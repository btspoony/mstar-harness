# Wish and handoff stages
`orche` owns both; never plans/implements/accepts; `wish` writes nothing; `handoff` creates only Lead Design.

## Entry
Semantic feature/requirement/improvement-goal → `wish`, no keyword. Coordination/status/relay/patrol/launch/already-decided handoff → skip `wish`. Asking `orche` to implement/plan → refuse, name owner (implement → executor/`drt`/`pm`; plan → `pm`/`architect`). Approval/acceptance/goal judgment is not refused.

## `wish`
1. Goal + fixed constraints; ask once if empty, else use repo/chat.
2. `mstar-wish` method: never invent baseline (`unknown`+measure first); keep hard constraints. Wish Report: Evidence, Constraints, Problem-existence, 3 Approaches (Delusional lead), Metric/Falsifier, Track Split (`pm`s vs serialize), Open Decisions; omit monolithic Wish Prompt.
3. No writes/agent/commit. Return Wish Report, stop; Owner decides (no same-turn `handoff`); next `orche` `handoff` or `pm`/`pm-iteration`.

## `handoff`
### Dry-run
`dry-run`: stop after Discover+AC list; report reference/design/lead/question/session/cwd/carrier/first message; write/launch/send nothing; never claim handoff.
### Discover
Resolve invocation/report/workspace; ask once if unclear.
- **Lead choice** — invocation/report/user; never guess.
- **Notes dir** — `{NOTES_DIR}` (default `.mstar/notes/`; `.mstarc notes_dir`), dated `YYYY-MM-DD/`; create if absent.
- **Design artifacts** — N=1 `{NOTES_DIR}/YYYY-MM-DD/<slug>-lead-design.md`; N>=2 `<slug>/`: `00-overview.md`+`track-<id>-<slug>.md`; create-only, no overwrite.
- **Repo cwd/session** — repo root, unique channel (sessions first). **Channel** — host carrier (`references/channel.md`).
### Save artifacts
Wish facts+date/source pre-launch; AC list pre-edit; no DB row/schema/gate.
- **N=1** — `<slug>-lead-design.md`: track id, sibling worktree/branch, owned/forbidden paths, validation surface, cadence/`mgr`, approach (mechanism/feasibility/cost/risk), hard constraints, metric/guardrails/falsifier, AC list.
- **N>=2** — `00-overview.md`: goal, Owner rulings, hard constraints, metric/falsifier, Parallel Track Matrix, dep/merge order, cadence/`mgr`, AC list; each `track-<id>-<slug>.md`: scope, owned/forbidden paths, checkpoints, verification.
### Launch
1. Follow `references/channel.md`: read carrier skill/`--help`; never invent flags.
2. Launch lead (delivery `pm`/non-delivery `mgr`) interactively, or `pm` per decoupled track in sibling worktrees/branches; `async-sidecar`: co-launch `pm`+`mgr` (`references/dispatch.md`).
3. Address: confirm first, never duplicate. Timeout/unconfirmed ≠ failure—inspect before retry, never blind-resend. Missing channel/choice: report/ask Owner; never invent carrier. Leave sessions running; never kill/operate. Report path, leads/addresses, worktrees/branches, cadence, message/states/questions, `AC | Evidence | Result`.
### Launch Prompt Template
Line 1 ONLY host-resolved trigger (active host exact skill-load spelling; else explicit skill read). Shell-safe, no quotes/backticks; Boot line 2. Each message: role trigger, Boot/responsibility (pm/mgr), shared Pointers/Guardrails; pm+mgr → 2 messages.
<host-resolved pm skill trigger>
complete the pm Boot chain before planning or editing. Lead pm: delegate implementation/test/QC; no in-thread product edits.
<host-resolved mgr skill trigger>
complete the mgr Boot chain before planning or editing. Lead mgr: delegate bounded read-only non-delivery seats; never edit product code/branches/plan rows.
Pointers: track <id>, worktree <abs-worktree>, branch <branch>; <abs lead-design.md (N=1)> / <abs 00-overview.md>+<abs track-<id>.md (N>=2)>; subagents 1 Assignment=>1 invoke.
Guardrails: worktree-only; never touch primary checkout; no self-merge except plan/iteration recorded merge-authorization predicate (human owner approval or recorded policy settled head evidence) naming PR+exact current head SHA; orche never approves merges; report checkpoints/blockers/PR readiness via <channel> send <orche-id>; include track row+merge order: <track-row+merge-order>.
