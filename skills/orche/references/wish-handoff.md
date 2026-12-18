# Wish and handoff stages
`orche` owns both; never plans/implements/accepts. `wish` writes nothing; `handoff` takes report/request, creates only Lead Design.

## `wish`
1. Take goal + fixed constraints; ask once if empty, else resolve from repo/chat.
2. Run `mstar-wish` method: never invent baseline (`unknown` + measure first); keep hard constraints. Return Wish Report: Evidence, Constraints, Problem-existence challenge, three Approaches (Delusional lead), Metric/Falsifier package, Track Split preview (decouples `pm`s vs serialize), Open Decisions; omit monolithic Wish Prompt.
3. Write nothing, start no agent, commit nothing; tell user: call `orche` `handoff` (or `pm`/`pm-iteration`). Stop.

## `handoff`
### Dry-run
`dry-run`: stop after Discover+AC list: report reference path, design file, lead/question, session, cwd, carrier, first message; write/launch/send nothing, never claim handoff.
### Discover before asking
Resolve from invocation/report/workspace; ask once if missing/ambiguous.
- **Lead choice** — invocation/report/user; never guess unnamed.
- **Notes dir** — `{NOTES_DIR}` (default `.mstar/notes/`; `.mstarc notes_dir`/paths), dated `{NOTES_DIR}/YYYY-MM-DD/`; create if absent; no project id.
- **Design artifacts** — N=1: `{NOTES_DIR}/YYYY-MM-DD/<slug>-lead-design.md`; N>=2: dated `<slug>/` with `00-overview.md`+`track-<id>-<slug>.md`; create-only, no silent overwrite.
- **Repo cwd/session** — repo root, unique channel name (sessions first). **Channel** — host carrier (`references/channel.md`).
### Save artifacts
Write Wish facts + date/source note before launch, AC list before editing; no DB row/schema/gate.
- **N=1** — `<slug>-lead-design.md`: lead approach (mechanism, feasibility/cost/risk, validation), hard constraints, metric/guardrails/falsifier, AC list.
- **N>=2** — `00-overview.md`: goal, Owner rulings, hard constraints, metric/falsifier, Parallel Track Matrix, dep/merge order, cadence/`mgr` rec (`references/dispatch.md`), AC list; each `track-<id>-<slug>.md` self-contained: scope, owned/forbidden paths, checkpoints, verification.
### Launch
1. Follow `references/channel.md`: read carrier skill + `--help`; never invent flags.
2. Launch lead (delivery `pm`/non-delivery `mgr`) interactively; or one `pm` per decoupled track in sibling worktrees/branches; `async-sidecar`: co-launch `pm`+`mgr` (`references/dispatch.md`).
3. Address: confirm first, never duplicate. Timeout/unconfirmed ≠ failure—inspect before retry, never blind-resend. Missing channel/choice: report recovery, ask Owner, never invent carrier. Leave sessions running; never kill/operate. Report path, leads/addresses, worktrees/branches, cadence, message/states/questions, `AC | Evidence | Result`.
### Launch Prompt Template
Line 1 is ONLY the host-resolved trigger (exact skill-load spelling in active host page; if not expanded, explicit skill read on line 1). Shell-safe, no quotes/backticks; Boot is line 2. Each message renders only its receiver block: line 1 role trigger, line 2 its Boot/responsibility (pm block for pm, mgr block for mgr), then shared Pointers/Guardrails; pm+mgr sends 2 separate messages.
<host-resolved pm skill trigger>
complete the pm Boot chain before planning or editing. Lead pm: delegate implementation/test/QC; no in-thread product edits.
<host-resolved mgr skill trigger>
complete the mgr Boot chain before planning or editing. Lead mgr: delegate bounded read-only non-delivery seats; never edit product code/branches/plan rows.
Pointers: track <id>, worktree <abs-worktree>, branch <branch>; <abs lead-design.md (N=1)> or <abs 00-overview.md>+<abs track-<id>.md (N>=2)>; subagents 1 Assignment=>1 invoke.
Guardrails: worktree-only; never touch primary checkout; no self-merge except plan/iteration recorded merge-authorization predicate (human owner approval or recorded policy settled head evidence) naming PR+exact current head SHA; orche never approves merges; report checkpoints/blockers/PR readiness via <channel> send <orche-id>; include track row+merge order: <track-row+merge-order>.
