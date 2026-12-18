# Wish and handoff stages

`orche` owns both stages; never plans/implements/accepts. `wish` writes nothing; `handoff` only Lead Design.

## `wish`

1. Take goal + fixed constraints; ask once only if empty (else resolve from repo/chat).
2. Run `mstar-wish` method: never invent baseline (`unknown` + first measurement); keep hard constraints. Return decision-ready Wish Report: Evidence, Constraints, Problem-existence challenge, three Approaches (Delusional lead), Metric/Falsifier package, Candidate Track Split preview (what decouples for concurrent `pm`s vs serialize), Open Decisions; omit monolithic Wish Prompt by default.
3. Write nothing, start no agent, commit nothing. Tell the user to call `orche` for `handoff` (or `pm`/`pm-iteration`). Stop.

## `handoff`

### Dry-run
On `dry-run`, stop after Discover + AC list: report reference path, design file, lead choice/question, session, cwd, carrier, first message. Write/launch/send nothing; never claim handoff.

### Discover before asking
Resolve from invocation/report/workspace; ask once only if missing/ambiguous.
- **Lead choice** — invocation/report/user; never guess unnamed (carrier templates/CLI list as context).
- **Notes dir** — `{NOTES_DIR}` (default `.mstar/notes/`; honor `.mstarc notes_dir`, `mstar harness paths`), dated `{NOTES_DIR}/YYYY-MM-DD/`; create if absent; no project id.
- **Design artifacts** — N=1: `{NOTES_DIR}/YYYY-MM-DD/<slug>-lead-design.md`; N>=2: `{NOTES_DIR}/YYYY-MM-DD/<slug>/` with `00-overview.md` + one `track-<id>-<slug>.md` per track; create-only, never overwrite without asking.
- **Repo cwd/session** — repo root, short unique channel name (read live sessions first); derive when clear. **Channel** — host carrier (`references/channel.md`).

### Save artifacts
Write Wish facts + date/source note before launch; AC list before editing; dated folder; no DB row, schema or gate.
- **N=1** — `<slug>-lead-design.md`: lead approach (mechanism, feasibility/cost/risk, validation), hard constraints, metric/guardrails/falsifier, AC list.
- **N>=2** — `00-overview.md`: goal, Owner rulings, hard constraints, metric/falsifier, Parallel Track Matrix, dependency/merge order, cadence/`mgr` recommendation (`references/dispatch.md`), Handoff AC list; each `track-<id>-<slug>.md` self-contained: scope, owned/forbidden paths, checkpoints, verification; no unrelated noise.

### Launch
1. Follow `references/channel.md`: read carrier skill + `--help`; never invent flags.
2. Launch selected lead (delivery `pm`; non-delivery `mgr`) via interactive form; or one `pm` per decoupled track in isolated sibling worktrees/branches; `async-sidecar`: co-launch `pm`+`mgr` per `references/dispatch.md`; include track row + merge order.
3. User-supplied address: use after confirmation, never duplicate. Observe only exposed facts; timeout/unconfirmed is not failure—inspect before retry, never blind-resend. Missing channel/choice: report recovery; ask Owner, never invent carrier. Leave sessions running; never kill/take over/operate them. Report path, leads, addresses, worktrees/branches, cadence, message, states, questions, `AC | Evidence | Result` table.

### Launch Prompt Template
Host-resolved trigger: exact skill-load spelling (positional token expands vs explicit skill read) is owned by active host page. Fill angle fields; shell-safe (no quotes/backticks):

- <host-resolved pm skill trigger>; complete the pm Boot chain before planning or editing.
- Middle-layer lead <pm or mgr>, track <id>, worktree <abs-worktree>, branch <branch>: delegate implementation/testing/QC via subagents (1 Assignment => 1 invoke); never edit product code in-thread.
- Absolute pointers: <abs lead-design.md (N=1)> or <abs 00-overview.md> + <abs track-<id>.md (N>=2)>.
- Guardrails: worktree-only edits; never touch the primary checkout; never self-merge without explicit orchestrator authorization naming PR + exact head SHA; report checkpoints, blockers, PR readiness via <channel> send <orche-id>.
- Include the track row and merge order: <track-row + merge-order>.
