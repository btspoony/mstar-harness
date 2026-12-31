# Host Quirks: stepcode

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Entry & resources:** mounts `skills/` + `commands/`; enter via `/skill:{orche,pm,pm-iteration,mgr,drt}` (no core cold start). Verify loaded `commands/` list after install.
- **Dispatch:** inspect the live `subagent` schema. A declared `agents/` path does not prove role-profile discovery; when a Morning Star role is exposed, bind it through the live role field, otherwise use the host's generic subagent plus **C5b** prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`). Detect via `stepcode` identity or StepCode-only `cron_create`/`create_goal`; a shape-only `subagent`+`goal` pair is ambiguous with dsh.
- **Runtime boundary:** StepCode plugin `entry` is record-only and the host has no file-style hooks. The manifest installs skills, agents, commands and no default `mcpServers` (opt-in `--with-mcp`); it does **not** provide a runtime refusal channel. Keep enforcement advisory unless a separate StepCode extension supplies a verified gate; never claim hard blocking from this manifest.
- **MCP & plans:** restart after install/remove; check `/mcp` only when `--with-mcp` opted in. Follow the shared Plan-mode bridge for `/plan`; host plan and `/goal` state are UX projections, not Morning Star authority.
- **Default & identity:** Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).
