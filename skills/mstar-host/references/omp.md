# omp host reference

Load when **`mstar-host`** detection resolves **omp** (Oh My Pi / `omp` session, **`task`** tool with **`agent`** / **`tasks[]`** batch shape, **`ask`** tool, **`hub`** tool, or `/skill:pm` / `/skill:drt` / `/iteration-*` from this plugin).

Plan mode: read **`omp-plan-mode-bridge.md`** when `/plan`, plan-yolo, or plan-model / read-only-with-resolve plan UX is active. Parallel PM dispatch: read **`parallel-dispatch.md`** when dispatching **N ≥ 2** concurrent `task` invocations.

## omp-only context

- Plugin markers: **`.omp-plugin/plugin.json`** (Morning Star host marker) and **`.claude-plugin/plugin.json`** (Claude-compatible marketplace discovery). The **npm package** (`@mstar-harness/omp`) ships its own package-root `plugin.json` + `skills/` + `commands/` + `agents/` + `hooks/` + `tools/` mirrors; the **maintainer link path** is `<repo>/packages/omp` (built) — hooks/tools moved into the package, so linking the repo root provides skills/commands/agents only, with NO runtime gates.
- Runtime skills: package `skills/` (or repo `skills/` on the link path) discovered after `omp plugin install` / `omp plugin link` (OMP extension-package sub-discovery) or Claude marketplace install. Plugin commands: `commands/<name>.md` → slash **`/<name>`** — the filename is the command name, with no `morning-star-harness:` prefix (`/iteration-start`, `/iteration-drive`, `/iteration-loop`).
- Plugin agents: **`agents/*.md`** are discovered into the live **`task.agent`** list after install/link + reload. `project-manager` and `drt` ship **no agent shell here** — their `mode: primary` seats are OpenCode-only (`packages/opencode/agents/`); PM enters via the `pm` skill, a direct entry via the `drt` skill, and neither is a `task` dispatch target.
- **No Kimi-style `sessionStart.skill`** — enter manually: **`/skill:pm`** (or the `pm` skill) for lead, **`/skill:drt`** (or the `drt` skill) for a direct entry.
- Install (user-scoped, recommended): `omp plugin install @mstar-harness/omp`, or `npx @mstar-harness/cli init --target omp --scope global` (links `~/.mstar/harness`). Project scope: `omp plugin install @mstar-harness/omp --scope project` or `npx @mstar-harness/cli init --target omp --scope project`. Afterwards `omp plugin list` shows package **`@mstar-harness/omp`** (npm) or **`morning-star`** (root `package.json` name, link path) — reload / new session to pick up skills, commands and agents.
- Local maintainers: `omp plugin link /path/to/mstar-harness/packages/omp` (or the CLI-managed `~/.mstar/harness/packages/omp` checkout) — the linked package tree resolves the engine via the workspace member, so run `bun install && bun run engine:build && bun run --cwd packages/omp build` in the checkout first; the npm install stays the primary path.

## Runtime contracts

Runtime/upgrade, MCP delivery, in-process gates, model handoff, Phase-2 observation, coordinator identity and host-hook declarations → **`references/omp-runtime.md`**. Read only the section required by runtime diagnosis, MCP/session identity, model handoff, Phase-2 or a host-hook anchor.

## Host hooks

The four required OMP declarations → **`references/omp-runtime.md` § Host hooks**. Read that section at a shared anchor; this forwarding section preserves the lookup without loading runtime details during startup.

## Skill loading

An entry is skill-form (**`/skill:pm`** or the `pm` skill → lead; **`/skill:drt`** or the `drt` skill → a direct entry) or command-form (`/<name>`: `/iteration-*` lead, `/amazing-*` direct); invoke it, then follow the Boot chain in `mstar-harness-core/references/entry-contract.md`. A command is never a `task` target, never a change to the declared work mode, and a direct entry is not promoted to PM orchestration. Host facts for that chain: read this omp reference; if Plan mode is active, read `omp-plan-mode-bridge.md`. Name skills in prompts and references, and prefer `skill://<name>/…` / `/skill:<name>` over absolute local paths unless maintaining this repository. Full skill-root table → `mstar-host/references/host-session-contract.md` § Skill root.

## Internal URLs

omp resolves **internal URL schemes** natively (<https://omp.sh/#urls>), so skills and shared content stay addressable wherever omp installs the plugin — prefer URLs over absolute local paths: `skill://<name>` (a skill's `SKILL.md`) · `skill://<name>/<path>` (a file inside it) · `local://<name>.md` (shared context / assignments — prefer over pasting large payloads inline) · `artifact://<id>` / `agent://<id>` (a subagent's / a nested child's output) · `history://<id>` (read-only transcript of a (sub)agent session). `/skill:<name>` (invoke) and `skill://<name>` (Read) resolve to the same skill: put URLs in `task` assignment bodies and skill **Read next** lists so a role subagent loads the right skill regardless of install path — this is what makes cross-host skill references portable on omp.

## Tools map (default agent)

| omp tool | Harness use |
|----------|-------------|
| **`task`** | Primary dispatch — fan out one or more subagents (`agent` = live-schema id; prefer the Morning Star role id; batch via `tasks[]` + shared `context`) |
| **`ask`** | Structured clarify (options + recommended); prefer over free-form when choices are known |
| **`hub`** | Optional peer messaging / long-running process control among subagents — not a substitute for Assignment + `task` |

Ordinary I/O, search and external facts use the host's own tools (prefer grep/glob over shell find/grep; host AST/edit variants when present). OpenCode **`question`** / **`task`+`subagent`**, Cursor **Task**+`subagent_type`, and Kimi/ZCode **Agent** / **AskUserQuestion** are **not** omp tools — do not assume them.

### `task` shape

```text
task(context: "<shared batch context>",
     tasks: [{ name: "CamelCaseId", agent: "<execute_as role-id>", task: "<full Assignment document>" }])
```

Prefer the live schema every session (single-task shorthand may exist). Parallel **N** assignees ⇒ **one** `task` call with **N** `tasks[]` entries **or** **N** `task` calls in one assistant message; count emitted dispatches = **N**. **Envelope-first**: write `agent` + `name` as the first fields of each entry — the long body crowds them out and `agent` gets silently dropped (omp defaults to generic `task`, no error) → `parallel-dispatch.md` § Mandatory order. Which `agent` value to send, and the prompt binding that travels with it → **§ Role agents and binding** (the single body; nothing else in this file restates it).

## Role agents and binding (C5 / C5b — single body)

**The live `task` tool schema is SSOT every session**: exact `agent` names vary by omp version and which `agents/*.md` were discovered. Read the Available Agents list before dispatch — never invent names, never hard-code a stale table over the live list.

**Role-binding field: `agent`**, on the `tasks[]` entry (`task(context: "…", tasks: [{name, agent, task}])`). This field name is omp's; no other host's invoke tool uses it. A round that writes the role only in the prompt body has set no binding.

Selection order:

1. **Role match first** — Assignment front matter `execute_as: <role-id>` present in the live `task.agent` list ⇒ **`agent: "<role-id>"`**. Commonly present after Morning Star plugin discovery: `product-manager`, `architect`, `frontend-dev`, `fullstack-dev`, `fullstack-dev-2`, `ops-engineer`, `prompt-engineer`, `qc-specialist`, `qc-specialist-2`, `qc-specialist-3`, `writing-specialist`. PM Acceptance stays in the primary session, never a dispatch target.
2. **Generic built-in only as fallback** when the role id is absent: `scout` / `explore` (read-only orientation, codebase survey, Prepare explore) · `reviewer` / `security-reviewer` (QC assist **only if** the matching `qc-specialist*` is missing) · `designer` (UI-heavy work when `frontend-dev` is missing) · `librarian` (external library/API research) · `sonic` / `quick_task` (mechanical, low-reasoning transcription only) · `task`, or omitting `agent` where the schema says omit means general worker (last resort).
3. **Anti-pattern** — `agent: "task"`, or omitting `agent`, while a matching role agent is listed. Host generics remain useful for non-role orientation/assist; they never replace a listed role agent for a role-owned deliverable.

**C5b — prompt binding, required even when `agent` already matches the role id** (an agent shell is not the full role prompt, and skill load is not automatic). Every role dispatch carries: (1) **`execute_as: <role-id>`** in the Assignment front matter (harness routing SSOT) · (2) **`Act as <role-id>`** at the top of the `task` body · (3) the **skill load list** — read `mstar-roles` → `references/<role-id>.md` (or shared reference + parameters), then topic skills per that reference · (4) **`agent`** per C5.

Paste-only Assignment **without** a `task` invoke is **not** dispatch. Assignment template → `mstar-roles/references/project-manager/dispatch-and-assignment.md`; invoke shapes and counting → `parallel-dispatch.md`. PM is the primary orchestration seat via the `pm` skill and `drt` is the direct seat via the `drt` skill (neither is a bundled `task` target): never dispatch `project-manager` or `drt` through `task`, and never launch another per-row primary.

## PM dispatch (`task`)

Harness **dispatch** on omp = one or more `task` calls with the role-binding field set per § Role agents and binding; N-parallel / 1-Assignment-1-invoke / paste-only mechanics → **`parallel-dispatch.md`**.

- **QC** — `execution_mode: sdd`: **N=3** entries, `agent: "qc-specialist"` / `"qc-specialist-2"` / `"qc-specialist-3"` when listed; each body still **Act as** its QC role + QC skill load, and a seat missing from the live schema falls back for that seat only per C5. `inline`: **N=1**. Cannot emit required **N** → **`Blocked`**.
- **SDD implement** — one implementer entry per task id with `agent` matching the implementer role when listed; task reviewer = a new entry with `agent: "code-reviewer"` (omp L2 review; not `qc-specialist*`) or `"reviewer"`/`"task"` fallback + C5b — no sticky resume unless host resume/id is available and recorded. Ready-task scheduling → `parallel-dispatch.md` § SDD implement. Independent ready implementers use isolated parallel tracks; never share a writable worktree or session.

## Clarify

Prefer **`ask`** for 1–3 high-impact choices with known options (`recommended` when there is a default); the fallback is one concise Markdown question after codebase exploration cannot answer it. Plan approval in Plan mode follows **`omp-plan-mode-bridge.md`** — a casual `ask` is not plan lock. "Question asked" ≠ clarify done; blocking ambiguity → **`Blocked`** or escalation.

## Files, shell, git and evidence

- Prefer host search/edit tools over shell find/sed; respect omp approval prompts (`approval-mode`, write/yolo) for destructive operations; do not edit `~/.omp/` credentials, plugin lockfiles or user secrets without explicit consent.
- Git follows `mstar-branch-worktree` and the Assignment front matter `working_branch` / `branch_policy`; completion reports cite concrete commands, artifacts and commit lines when required.
- Native task isolation (`task.isolation`) or `~/.omp/wt` remains host-owned: assignments record canonical absolute source paths/branches under the authorized sibling-root worktrees and ordinary row metadata, and host isolation never grants coordinator state authority.

## Gotchas

- Installed npm plugin package name is **`@mstar-harness/omp`** (git/link path root **`morning-star`**); the Morning Star display name remains **`morning-star-harness`**. Marketplace (Claude) installs and `omp plugin install` are different discovery providers — prefer one install path per machine to avoid duplicate skill listings.
- Session plan UI / todos are not durable SSOT unless mirrored to `{HARNESS_DIR}`.
- After install/link, **reload / new session** so `agents/*.md` appear in the live `task.agent` list — stale sessions may only show host generics and wrongly push you to `agent: "task"`.
- **Sequential N=1 Review-&-Edit turns are where `agent` gets dropped**: the "all N in one message" pressure is absent and the count gate passes trivially — re-verify **`agent: "<execute_as value>"`** on every single dispatch; `tasks:[{task:"…"}]` with no `agent` is a silent generic fallback, not a valid role invoke.
- omp has no `sessionStart.skill`, so new sessions do **not** auto-load PM — invoke `/skill:pm` manually (or `/skill:drt` for a direct entry). Do not confuse omp **`task.agent`** with OpenCode **`subagent`** or Cursor **`subagent_type`**, and do not treat Kimi/ZCode "built-ins only → always `coder`/`task`" habits as omp defaults when Morning Star role agents are listed.
