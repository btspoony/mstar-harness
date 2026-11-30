# Antigravity CLI (`agy`) host reference

Load when **`mstar-host`** detection resolves **agy** (`invoke_subagent`, `define_subagent`, `manage_subagents`, `ask_question`, or `update_steps` tools in an Antigravity CLI session).

Parallel PM dispatch: **`parallel-dispatch.md`** (read in dispatch rounds).

## Antigravity-only context

- Plugin manifest: **`.antigravity-plugin/plugin.json`** (repo root = plugin root; skills `./skills/`, role agents `./agents/`, MCP `./mcp_config.json`, hooks `./hooks.json`).
- Native install (global): `agy plugin install https://github.com/btspoony/mstar-harness` (or local checkout path), landing under `~/.gemini/config/plugins/morning-star-harness/`.
- CLI install: `npx @mstar-harness/cli init --target agy --scope <global|project>`. `--scope project` additionally symlinks the 9 `commands/*.md` entrypoints under `.agents/skills/<name>/SKILL.md` because Antigravity native plugins load `skills/` and `agents/`, not `commands/`.
- **`/pm`** or **`pm` skill**: the lead entry. **`drt` skill** (`/skill:drt`): direct entry — one View completes one bounded unit and ends. Project-linked command skills expose the lead commands `/iteration-start`, `/iteration-drive`, `/iteration-loop` and the direct commands `/amazing-audit`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`.
- Root `AGENTS.md` applies only when maintaining this harness repository, not consumer projects.

## Entry resolution

An entry is **skill-form** (**`/pm`** or **`pm` skill** → lead; **`drt` skill** → a direct entry) or **command-form** (`commands/<name>.md`, reached as the project-linked `/<name>` skills); either way follow the Boot chain in `mstar-harness-core/references/entry-contract.md`. Frontmatter (**`agent`**) is only this host's default seat — it never changes the declared work mode, and a direct entry is not promoted to PM orchestration.

## Runtime and upgrade

- **Runtime**: `agy` loads skills, rules and agents as text, while bundled plugin hooks (`hooks.json`) execute via `node` and inherit the Node floor → `_shared/host-runtime-contract.md` § Node floor.
- **Upgrade / reload**: re-run `mstar-harness init --target agy --scope <global|project>` (or `agy plugin install https://github.com/btspoony/mstar-harness`) to refresh `~/.gemini/config/plugins/morning-star-harness/`, then start a new `agy` session. Verify with `mstar-harness doctor --target agy --scope <global|project>`. Readiness semantics → same file § Readiness, not an action.

## MCP delivery

- **Native install and loading**: root `mcp_config.json` ships `mcpServers.morning-star` launching `npx @mstar-harness/cli mcp`, active whenever the plugin is enabled; manual global setup uses `agy mcp add morning-star npx @mstar-harness/cli mcp` (`~/.gemini/config/mcp_config.json`). Context boundary → `_shared/host-runtime-contract.md` § MCP delivery.
- **Doctor and evidence**: `mstar-harness doctor --target agy --scope <global|project>` → `_shared/host-runtime-contract.md` § MCP delivery.

## Coordination transport (no host-native seat)

No host-native execution seat exists: every coordinated write goes through the shared CLI (`mstar`) or MCP tools under an independently acquired execution identity → `_shared/host-runtime-contract.md` § Coordination transport.

## Skill loading

Invoke the entry by skill name (`/pm`, `pm`, `/skill:drt`) or as a project-linked `/<name>` command skill, then follow the Boot chain in `mstar-harness-core/references/entry-contract.md`. If `--mode plan` is active, read `references/_shared/plan-mode-bridge-core.md`.

Prefer skill names (`mstar-harness-core`, `/mstar-harness-core`, `/pm`, `/skill:drt`). Filesystem fallback (`~/.gemini/config/plugins/morning-star-harness/skills/<name>/`, project command skills `.agents/skills/<name>/`) → `mstar-host` § Resolve loaded skill root.

## Tools map

| Antigravity tool | Harness use |
|------------------|-------------|
| **`invoke_subagent`** | Primary dispatch (`TypeName`, `Role`, `Prompt`, `Model`, `Workspace`: `inherit` \| `branch` \| `share`) |
| **`send_message`** | Follow-up message to an existing live subagent by `conversationId` |
| **`manage_subagents`** | Inspect or terminate active direct subagents (`list` / `kill` / `kill_all`) |
| **`ask_question`** | Structured multiple-choice clarify (`questions[]`); prefer over free-form when choices are known |
| **`update_steps`** | Live session checklist UI only; **not** SSOT (`{HARNESS_DIR}/store.db` and `{PLAN_DIR}` remain authoritative) |
| **`run_command`** / **`manage_task`** | Shell, git, tests, and background tasks — evidence per `mstar-coding-behavior` |
| **`read_file`** / **`write_file`** / **`edit_file`** | File inspection and edits |
| **`search_web`** | External docs / facts |
| **`swarm`** | Only when the user explicitly started `/swarm` (`mstar-host` rule does not override) |

`--mode plan` and `update_steps` are session UX projections only: mirror durable plans into `{PLAN_DIR}` and `store.db` via `mstar` before claiming durable state.

## Dispatch execution (`invoke_subagent`)

Plugin `agents/*.md` shells load into `agy` as custom subagent `TypeName`s (alongside built-ins `self`, `research`, `image-generator`).

| Harness | Antigravity (`invoke_subagent`) |
|---------|---------------------------------|
| `execute_as: <role-id>` | **`TypeName`** = `<role-id>` when available in the session (else `self` + C5b prompt binding; never `research` for writable tasks) |
| Short UI title | **`Role`**: 2–5 word role title (e.g. `Fullstack Implementer`) |
| Assignment body | **`Prompt`**: full Assignment Markdown body + mandatory `Load:` instructions |
| Model policy | **`Model`**: `"inherit"` by default (host-owned; omit or keep `"inherit"` unless Assignment explicitly requests another tier) |
| Workspace isolation | **`Workspace`**: `"inherit"` when reading or operating inside an Assignment-specified `Worktree path`; `"branch"` / `"share"` only when isolating concurrent writers without a pre-created worktree |
| Parallel batch **N** | **N `invoke_subagent`** calls in **one assistant message** (`parallel-dispatch.md`) |

**Role-binding field:** **`TypeName`** on **`invoke_subagent`** — must equal Assignment `execute_as` when the role subagent is loaded.
**Engine scope (#156):** `invoke_subagent` carries the spawn target (`TypeName`), not a caller identity, so caller-scoped `antiRecursionPrecheck` stays prompt-level (`mstar-dispatch-gates` § 承接方反递归红线).

- **1 Assignment ⇒ 1 `invoke_subagent`**; paste-only `## Assignment` does not start child work.
- **QC default**: `Execution mode: sdd` → **N=3** (`qc-specialist`, `qc-specialist-2`, `qc-specialist-3`); `inline` → **N=1** (`qc-specialist`). Cannot emit required N → **`Blocked`**.
- **SDD implement / sticky**: fresh `invoke_subagent` per independent ready task (or `send_message` to an existing live `conversationId` when `SDD implementer session: sticky` is active); task reviewer is always a **new** `invoke_subagent` with `TypeName: "code-reviewer"`.

## Bundled hooks (`hooks.json`)

Root `hooks.json` registers three command hooks run via `node` with `--host agy`:

- **`SessionStart`** (`hooks/session-context.mjs --host agy`): injects ACTIVE execution authority summary and `mstar-harness-core` load reminder via `injectSteps[].systemMessage`.
- **`PreToolUse` (`run_command`)** (`hooks/git-guard.mjs --host agy`): blocks direct `git commit` on the default protected branch (override with `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`) and bare `git push --force`; disable with `MSTAR_BRANCH_GUARD=off`.
- **`PreToolUse` (`write_file|edit_file`)** (`hooks/mstar-write-gate.mjs --host agy`): enforces issue/execution store authority invariants unconditionally and hard-mode coordination-document checks via `{"decision": "deny", "reason": "..."}`; disable with `MSTAR_WRITE_GATE=off`.

## Host hooks (anchor contract)

All four shared anchors (`direction-lock`, `phase-1-lock`, `phase-2-entry`, `rescheduling-checkpoint`) are **no-op** for host-specific actions; shared gates and checkpoints still run.

## Gotchas

- `agy` native plugins do **not** load `commands/` directly — use `--scope project` on `init --target agy` (or `/pm` / `mstar-iteration`) when `/iteration-*`, `/amazing-*` and `/codebase-*` slash skills are needed. The `pm` and `drt` entries are plugin skills and need no project link.
- `update_steps` and `--mode plan` do not create `{PLAN_DIR}` files or `store.db` rows.
- Do not modify `~/.gemini/antigravity-cli/settings.json` or credentials without explicit user consent.
