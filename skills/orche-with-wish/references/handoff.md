# Handoff stage

Opens on the `handoff` trigger: a self-contained Wish Prompt exists in the request or conversation and must be saved as a project reference and sent to a new PM agent session.

## Dry-run

When the request says `dry-run`, stop after Discover and the AC list: report the resolved or proposed project reference path, design file name, HC Agent choice or question, session name, cwd, carrier and the exact intended first message. Write no file, launch no session and send nothing; never claim a handoff.

## Discover before asking

Find each value from the invocation, Wish Prompt and workspace first; ask once only for what stays missing or ambiguous.

- **HC Agent** — the invocation context (for example the `orche-with-wish` skill with the HC Agent `omp` and the Wish Prompt), the Wish Prompt, or the user's words. Never guess or default one when none is named: ask which HC Agent to launch, using `hc templates` or the installed CLI list as context.
- **Project reference directory** — the project id under the harness projects root (default `.mstar/projects/<id>/references/`; honor `.mstarc` and the CLI path resolver when available). Use the existing matching project directory; when several match or none can be inferred, ask. Create the references directory when absent.
- **Design file name** — `<wish-slug>-lead-design.md` in that directory; never overwrite an existing file without asking.
- **Repository cwd and session name** — the current repository root and a short non-colliding `hc` name (read live terminals first); derive them when clear.
- **Channel** — the active host's carrier through `orche`; the request names herdr-core and its `hc` CLI.

## Save the lead design

Before launching or sending, write the lead-design reference: the Wish Prompt's lead approach (title, mechanism, feasibility/cost/risk and validation), hard constraints, metric, guardrails and falsifier, and the full Wish Prompt verbatim. Use only the Wish report's facts and evidence; add the project id, date and source note. Publish this write's AC list before editing and keep the write inside the references directory.

## Launch and hand off

1. Follow skill `orche` for the communication contract and its herdr-core channel page (`herdr-core` skill / its `hc` CLI authority) for exact discovery, launch, send, read and wait commands. Read `hc --skill` and the relevant `hc --help` before acting; never invent flags.
2. Launch the selected HC Agent as the PM session with herdr-core's interactive-agent form (for example `hc run --bg --name <name> --cwd <repo-root> <hc-agent> "<first task>"`; exact syntax from the carrier). Put the first task in the launch message so it cannot be dropped. That task names the PM role, gives the absolute lead-design reference path and includes the Wish Prompt verbatim.
3. If the user supplied an existing target address, address that session through `orche` instead of launching a duplicate; confirm the address through the carrier first.
4. Observe only what the carrier exposes: terminal or session identity, whether the first message was accepted, and any immediate reply. A timeout or unconfirmed state is not failure; inspect state (`hc get`, `hc read`, or orche observation) before any retry, never blind-resend. A missing channel or agent choice is reported with the exact recovery from `orche`; ask the user rather than inventing a carrier.
5. Leave the launched session running as the PM; do not kill, take over or operate it. This pack plans no work and dispatches no second seat: it only hands off to the lead PM session and stops.
6. Report the reference path, resolved HC Agent, session address and cwd, the exact message sent, observed states, open questions and the `AC | Evidence | Result` table.
