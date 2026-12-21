# Host Quirks: claude

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Plugin packaging:** `.claude-plugin/plugin.json` mounts this repository's `skills/`, `commands/` and `agents/` as a Claude-compatible plugin; project instructions in `CLAUDE.md` follow the same `AGENTS.md` contract. There is no separate `mstar init --target claude` adapter or host id in the CLI host table; resolve skills from the plugin-mounted tree rather than assuming cwd `skills/`.
- **Runtime boundary:** no host write-gate or native refusal channel is wired, so enforcement is advisory unless a separately installed extension supplies a verified gate. Inspect live tool schemas as SSOT; dispatch with the generic subagent plus **C5b** prompt binding unless a role field is exposed, and use `EnterPlanMode` / `ExitPlanMode` under the shared Plan-mode bridge when present (no host Todo tools).
- **Evidence:** plugin skill/command/agent loading in Claude Code is **unverified** by mstar checks; name that gap rather than claiming a green load.
