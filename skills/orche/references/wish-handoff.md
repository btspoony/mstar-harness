# Wish and handoff stages

`orche` owns both stages, never plans/implements/accepts work. `wish` writes nothing; `handoff` writes only the lead-design reference.

## `wish` — no Wish Prompt exists yet

1. Take the user's goal and fixed constraints as the subject. If empty, ask once; resolve subject, constraints or baseline from the repository/conversation instead of asking.
2. Run the `mstar-wish` method (`SKILL.md` § Workflow, § Evidence): evidence/assumptions, constraints, problem-existence challenge, one user-value target, delusional + ambitious/conservative alternatives, metric/falsifier package, reusable Wish Prompt. Label claims evidence or hypothesis; never invent a baseline — write `unknown` with its first measurement. Keep every hard constraint intact.
3. Return the report with its Wish Prompt; write nothing, start no agent, commit nothing. Tell the user to call `orche` with the Wish Prompt for `handoff` (or use `pm`/`pm-iteration`). Stop.

## `handoff` — save and launch a self-contained Wish Prompt

### Dry-run

On `dry-run`, stop after Discover and the AC list: report reference path, design file name, lead choice or question, session name, cwd, carrier and intended first message. Write no file, launch/send nothing; never claim a handoff.

### Discover before asking

Find values from the invocation, Wish Prompt and workspace; ask once only for what stays missing or ambiguous.

- **Lead choice** — from invocation, Wish Prompt or user's words; never guess when unnamed (use `hc templates` or CLI list as context).
- **Notes directory** — `{NOTES_DIR}` (default `.mstar/notes/`; honor `.mstarc notes_dir` and `mstar harness paths`), dated `{NOTES_DIR}/YYYY-MM-DD/`; create when absent; no project id.
- **Design file** — `<wish-slug>-lead-design.md` under that date; create-only, never overwrite without asking.
- **Repository cwd and session name** — current repository root and a short non-colliding channel name (read live sessions first); derive when clear.
- **Channel** — active host's carrier from `references/channel.md`.

### Save the lead design

Before launch, write the lead-design reference: lead approach (title, mechanism, feasibility/cost/risk, validation), hard constraints, metric, guardrails, falsifier and full Wish Prompt verbatim. When decoupled tracks can advance concurrently, add the parallel track matrix and goal-driven verification cadence / `mgr` sidecar recommendation (`final`, `sync-checkpoint`, `async-sidecar`, `external-e2e`) from `references/dispatch.md`. Use only Wish facts; add date/source note; publish the AC list before editing; keep the file in `{NOTES_DIR}/YYYY-MM-DD/`; no DB row, schema or gate applies.

### Launch and hand off

1. Follow `references/channel.md`; read the carrier's skill and `--help` before acting; never invent flags.
2. Launch the selected lead (delivery → `pm`; persistent non-delivery orchestration → `mgr`) with the carrier's interactive-agent form; put the first task in the launch message. It names the role, the absolute lead-design path and the Wish Prompt verbatim.
3. For a parallel Lead Design, launch one `pm` per decoupled track in separate sessions with isolated sibling worktrees (never shared worktrees/branches); for `async-sidecar`, co-launch `pm` + `mgr` per `references/dispatch.md`. Put each track row and merge order in the first message.
4. An existing user-supplied address is addressed directly after confirmation, never duplicated.
5. Observe only exposed facts: session identity, first-message acceptance, replies. Timeout/unconfirmed is not failure; inspect before retry; never blind-resend. Missing channel/choice reports exact recovery; ask the Owner, never invent a carrier.
6. Leave each launched session running; never kill, take over or operate it. This stage plans no work and launches only what the track/cadence matrix directs.
7. Report reference path, lead(s), addresses, worktrees/branches, cadence recommendation, message sent, observed states, open questions and the `AC | Evidence | Result` table.
