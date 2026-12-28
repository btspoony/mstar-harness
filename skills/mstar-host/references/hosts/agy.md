# Host Quirks: agy

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Entry & custom agents:** native plugins load `skills/` and `agents/` (omitting `tools:`; bare `agy plugin install` mounts read-only); `mstar-harness init --target agy` installs `agy/agents/*.md` with explicit `tools:` into `~/.gemini/config/agents/` (global) or `.agents/agents/` (project, also symlinking `/amazing-*` and `/codebase-*` into `.agents/skills/`).
- **Dispatch (`invoke_subagent`):** set `TypeName` to `<role-id>` when listed and equipped, else fall back to `TypeName: "self"` + C5b prompt binding when a role subagent lacks write/shell tools (keep `research` read-only); use `Model: "inherit"`, `Workspace: "inherit"` for pre-created worktree paths (`branch`/`share` only when isolating concurrent writers without one), `send_message` by `conversationId`, and `swarm` only for `/swarm`. Host hooks are no-op.
- **Default & identity:** Default entry: none; declare `MSTAR_SESSION_IDENTITY` / `pm+orche` (`mstar-dispatch-gates`).
- **Model override quirk:** custom agent files under `~/.gemini/config/agents/*.md` carrying `model: inherit` override `invoke_subagent`'s `Model` argument on `agy`; when a coordinator needs a non-inherited subagent model, dispatch via `TypeName: "self"` with C5b role-shell binding and the explicit `Model` argument (`self` inherits full write/shell tools, so read-only seats rely on `mstar-roles/references/_shared/leaf-executor-core.md` NEVER rules, not tool restriction).
