# Host Quirks: agy

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Entry & custom agents:** native plugins load `skills/` and `agents/` (omitting `tools:`; bare `agy plugin install` mounts read-only); `mstar-harness init --target agy` installs `agy/agents/*.md` with explicit `tools:` into `~/.gemini/config/agents/` (global) or `.agents/agents/` (project, also symlinking `/amazing-*` and `/codebase-*` into `.agents/skills/`).
- **Dispatch primitives (3-way split):** host hooks are no-op.
  - `invoke_subagent`: default for bounded leaf seats and mandatory isolated carrier for blind `verifier`. Set `TypeName` to `<role-id>` when listed and equipped, else `TypeName: "self"` + C5b prompt binding when a role subagent lacks write/shell tools (keep `research` read-only). Use `Model: "inherit"`, `Workspace: "inherit"` for pre-created worktree paths, and `send_message` by `conversationId`.
  - `/swarm` (`swarm`, `post_message`, `read_board`, `swarm_wait`): in-session Native Team / Swarm Coordination (slot 6).
  - `run_workflow`: deterministic Python DAG (`agent`/`parallel`/`pipeline`/`phase`) for scripted isolated fan-out and aggregation.
- **Native Team / Swarm (slot 6):**
  - `activation`: `user-swarm-only` — Morning Star skills never silently invoke `swarm`; govern only after an explicit user `/swarm`.
  - `visibility`: single public board unless live `swarm` exposes `channel` — never put coordinator metadata or blind `verifier` on the public board; route blind `verifier` via isolated `invoke_subagent`.
  - `recursion_control`: prompt-enforced (no host hooks; `mstar-dispatch-gates` stays authoritative) — Morning Star leaf seats (`drt` and canonical leaf roles) and writable leaves MUST NOT call `swarm{action:"add"}`; read-only helpers are allowed only for authorized non-leaf/`mgr` read-only swarm workers (never writable leaves; clean up orphans since `kill` does not cascade).
  - `workspace_ownership`: host-managed `share`/`branch` worktrees (e.g. `~/.gemini/antigravity-cli/worktrees/`) are valid writable checkouts because Git resolves the `.mstar/` control root to `main`; `share` auto-creates a named branch (not detached HEAD); commit and land/merge before `kill` permanently deletes the workspace.
- **Swarm runtime traps:** `status: waiting` can mask a quota/capacity failure and workers never auto-restart (inspect errors / `swarm{action:"models"}`). `swarm_pane` (`plan.json`) and `swarm_monitor` are non-SSOT UX/stall helpers — `{RUNS_DIR}/<run-id>/ledger.json` and `{PLAN_DIR}` stay authoritative; `add`/`post_message` enqueue is not completion.
- **Default & identity:** Default entry: none; declare `MSTAR_SESSION_IDENTITY` / `pm+orche` (`mstar-dispatch-gates`).
- **Model override quirk:** custom agent files under `~/.gemini/config/agents/*.md` carrying `model: inherit` override `invoke_subagent`'s `Model` argument on `agy`; when a coordinator needs a non-inherited subagent model, dispatch via `TypeName: "self"` with C5b role-shell binding and the explicit `Model` argument (`self` inherits full write/shell tools, so read-only seats rely on `mstar-roles/references/_shared/leaf-executor-core.md` NEVER rules, not tool restriction).
