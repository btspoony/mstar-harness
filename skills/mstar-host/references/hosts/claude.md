# Host Quirks: claude

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Plugin packaging:** `.claude-plugin/plugin.json` mounts `skills/`, `commands/` and `agents/`; `CLAUDE.md` follows `AGENTS.md`. `claude` is in the CLI `HostId` table (`mstar host skill-root --host claude --skill <skill>` -> `$CLAUDE_PLUGIN_ROOT/skills/<skill>`), with no `mstar init --target claude` adapter; resolve skills from the plugin tree, not cwd `skills/`.
- **Runtime boundary:** no host write-gate or native refusal channel is wired, so enforcement is advisory unless a separately installed extension supplies a verified gate. Inspect live tool schemas as SSOT; dispatch with the generic subagent plus **C5b** prompt binding unless a role field is exposed, and use `EnterPlanMode` / `ExitPlanMode` under the shared Plan-mode bridge when present (no host Todo tools).
- **Evidence:** plugin skill/command/agent loading in Claude Code is **unverified** by mstar checks; name that gap rather than claiming a green load.
