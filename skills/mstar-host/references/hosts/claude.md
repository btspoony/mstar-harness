# Host Quirks: claude

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Plugin packaging:** `.claude-plugin/plugin.json` mounts `skills/`, `commands/`, `agents/`; `CLAUDE.md` follows `AGENTS.md`. `claude` is in CLI `HostId` (`mstar host skill-root --host claude --skill <skill>` -> `${CLAUDE_SKILL_DIR}/../<skill>`, derive from loaded skill base dir), no `init --target claude`; resolve from plugin tree, not cwd.
- **Runtime boundary:** no host write-gate or native refusal channel is wired, so enforcement is advisory unless a separately installed extension supplies a verified gate. Inspect live tool schemas as SSOT; dispatch with the generic subagent plus **C5b** prompt binding unless a role field is exposed, and use `EnterPlanMode` / `ExitPlanMode` under the shared Plan-mode bridge when present (no host Todo tools).
- **Evidence:** plugin skill/command/agent loading in Claude Code is **unverified**; name the gap instead of claiming green.
- **Default & identity:** Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).
