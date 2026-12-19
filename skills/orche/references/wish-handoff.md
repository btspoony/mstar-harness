# Wish and handoff stages
`orche` owns both; never plans/implements; `wish` writes nothing; `handoff` creates only Lead Design.

## Entry
Semantic feature/change/requirement/goal → `wish`, no keyword. Coordination/status/relay/patrol/launch/handoff → skip `wish`. Authority/refusals → `orche/SKILL.md`.

## `wish`
1. Goal + constraints; ask once if empty, else use repo/chat.
2. `mstar-wish`: no invented baseline (`unknown`+measure); keep constraints. Report: Evidence, Constraints, Problem-existence, 3 Approaches (Delusional lead), Metric/Falsifier, Track Split (`pm`s vs serialize), Open Decisions; omit Wish Prompt.
3. Read-only (no writes/agent/commit). Stop for Owner (no same-turn `handoff`); next `handoff` or `pm`/`pm-iteration`.

## `handoff`
### Dry-run
Stop after Discover+ACs; report design/lead/questions/session/cwd/carrier/first message; write/launch/send nothing; never claim handoff.
### Discover
Ask once if unclear: **Lead** (never guess); **Notes** `{NOTES_DIR}` (default `.mstar/notes/`, `.mstarc notes_dir`) dated `YYYY-MM-DD/`; **Design** (create-only) N=1 `<slug>-lead-design.md`, N>=2 `<slug>/00-overview.md`+`track-<id>-<slug>.md`; **Cwd/channel** repo root + unique carrier (`references/channel.md`).
### Save artifacts
Wish facts+date/source pre-launch; ACs pre-edit; no DB row/schema/gate.
- **N=1** `<slug>-lead-design.md`: track, worktree/branch, owned/forbidden paths, validation, cadence/`mgr`, approach (mechanism/feasibility/cost/risk), constraints, metric/guardrails/falsifier, ACs.
- **N>=2** `00-overview.md`: goal, Owner rulings, constraints, metric/falsifier, Track Matrix, dep/merge order, cadence/`mgr`, ACs; `track-<id>-<slug>.md`: scope, owned/forbidden paths, checkpoints, verification.
### Launch
1. `references/channel.md`: read carrier skill/`--help`; no invented flags. Launch `pm`/`mgr` interactively or parallel `pm`s in sibling worktrees (`async-sidecar`: co-launch `pm`+`mgr`, `references/dispatch.md`).
2. Confirm address; no duplicate; inspect before retry. Missing channel/choice: ask Owner; leave sessions running. Report paths, leads/addresses, worktrees, cadence, states/questions, `AC | Evidence | Result`.
### PR Merge Supervision & Sign-Off (opt-in)
- **Opt-in prompt & record:** Default: `orche` denies PR merge sign-off. At `handoff`/patrol startup, explicitly ask Owner whether to delegate **PR Merge Supervision & Sign-Off** (opt-in; silence = denied). Record `pr_merge_signoff_delegated: owner-opted-in` (scope + Owner confirmation) in Lead Design + report.
- **Boundary:** Only when delegated may `orche` verify goal alignment + merge-readiness and sign off **exact PR + current head SHA** (push invalidates); required CI, attached bot bar, and `mstar pr merge-gate` (0 unresolved threads or human-Owner named waivers) stay mandatory; `orche` never waives threads or bot bars. No product code/branch, `store.db` plan row, `Done`, or `git merge`/`gh pr merge` (`pm`/`pm-iteration`/Owner merges).
### Launch Prompt Template
Line 1 ONLY host trigger (skill spelling/read), shell-safe, no quotes/backticks; Boot line 2; pm+mgr → 2 messages.
<host-resolved pm skill trigger>
complete pm Boot chain before planning/editing. Lead pm: delegate implementation/test/QC by default; bounded facts-in-context stay-in-lead edits follow PM Execution Boundary (never bypass branch/QC/acceptance gates).
<host-resolved mgr skill trigger>
complete mgr Boot chain before planning/editing. Lead mgr: delegate bounded read-only non-delivery seats; never edit product code/branches/plan rows.
Pointers: track <id>, worktree <abs-worktree>, branch <branch>; <abs lead-design.md> or <abs 00-overview.md>+<abs track-<id>.md>; 1 Assignment=>1 invoke.
Guardrails: worktree-only; never touch primary checkout; no self-merge without recorded merge auth (Owner approval, recorded opt-in Owner-delegated orche PR Merge Sign-Off, or policy settled head) naming PR+exact head SHA + deterministic gates green; default orche denies sign-off; report via <channel> send <orche-id>; order: <track-row+merge-order>.
