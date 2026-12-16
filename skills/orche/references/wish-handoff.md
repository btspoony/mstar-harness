# Wish and handoff stages

`orche` owns both stages, never plans/implements/accepts work. `wish` writes nothing; `handoff` writes only the lead-design reference.

## `wish` — no Wish Prompt exists yet

1. Take the user's goal and fixed constraints as the subject. If empty, ask once; resolve subject, constraints or baseline from the repository/conversation instead of asking.
2. Run the `mstar-wish` method (`SKILL.md` § Workflow and § Evidence): evidence/assumptions, hard constraints, problem-existence challenge, one user-value target, delusional lead + ambitious/conservative alternatives, metric/falsifier package, and a self-contained Wish Prompt.
3. Label every claim evidence or hypothesis; never invent a baseline — write `unknown` with its first measurement. Keep every hard constraint intact.
4. Return the report with its `Wish Prompt` ready to reuse; write nothing, start no agent, commit nothing. Tell the user to call `orche` again with the `Wish Prompt` and target agent/lead for `handoff` (or use `pm`/`pm-iteration` here). Stop after the report.

## `handoff` — a self-contained Wish Prompt must be saved and launched

### Dry-run

When the request says `dry-run`, stop after Discover and the AC list: report the resolved/proposed reference path, design file name, lead choice or question, session name, cwd, carrier and intended first message. Write no file, launch/send nothing; never claim a handoff.

### Discover before asking

Find each value from the invocation, Wish Prompt and workspace first; ask once only for what stays missing or ambiguous.

- **Lead choice** — the invocation context, Wish Prompt or user's words. Never guess when none is named: ask which agent to launch, using `hc templates` or the installed CLI list as context.
- **Project reference directory** — the project id under the harness projects root (default `.mstar/projects/<id>/references/`; honor `.mstarc` and the CLI path resolver). Use the existing matching project directory; ask when several match or none can be inferred. Create it when absent.
- **Design file name** — `<wish-slug>-lead-design.md` in that directory; never overwrite an existing file without asking.
- **Repository cwd and session name** — the current repository root and a short non-colliding channel name (read live sessions first); derive when clear.
- **Channel** — the active host's carrier from `references/channel.md`.

### Save the lead design

Before launching or sending, write the lead-design reference: the Wish Prompt's lead approach (title, mechanism, feasibility/cost/risk and validation), hard constraints, metric, guardrails, falsifier and the full Wish Prompt verbatim. Use only the Wish report's facts; add project id, date and source note. Publish this write's AC list before editing and keep the write inside the references directory.

### Launch and hand off

1. Follow `references/channel.md` for discovery, launch, send, read and wait. Read the carrier's own skill and `--help` before acting; never invent flags.
2. Launch the selected lead (delivery → `pm`; persistent non-delivery orchestration → `mgr`) as the session with the carrier's interactive-agent form; put the first task in the launch message so it cannot be dropped. That task names the role, gives the absolute lead-design reference path and includes the Wish Prompt verbatim.
3. If the user supplied an existing target address, address that session through the channel instead of launching a duplicate; confirm it first.
4. Observe only what the carrier exposes: session identity, first-message acceptance and any reply. A timeout or unconfirmed state is not failure; inspect before retry, never blind-resend. A missing channel or choice reports the exact recovery; ask the Owner rather than inventing a carrier.
5. Leave the launched session running as the lead; do not kill, take over or operate it. This stage plans no work and dispatches no second seat.
6. Report the reference path, resolved lead, address, cwd, message sent, observed states, open questions and the `AC | Evidence | Result` table.
