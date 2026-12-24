# Host Quirks: stepcode

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Entry & resources:** mounts `skills/` + `commands/`; enter via `/skill:{orche,pm,pm-iteration,mgr,drt}` (no core cold start). Verify loaded `commands/` list after install.
- **Dispatch:** inspect the live `subagent` schema. A declared `agents/` path does not prove role-profile discovery; when a Morning Star role is exposed, bind it through the live role field, otherwise use the host's generic subagent plus **C5b** prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`). Detect with explicit `stepcode` identity or the StepCode-only `cron_create` / `create_goal` tools; a shape-only `subagent` + `goal` pair is ambiguous with dsh and must not be guessed.
- **Runtime boundary:** StepCode plugin `entry` is record-only and the host has no file-style hooks. The manifest installs skills, commands, and MCP; it does **not** provide a runtime refusal channel. Keep engine enforcement advisory unless a separately installed StepCode extension supplies a verified gate, and never claim hard blocking from this manifest.
- **MCP & plans:** restart after installing or removing the plugin, then check `/mcp`. Follow the shared Plan-mode bridge for `/plan`; host plan and `/goal` state remain UX projections, not Morning Star authority.
- **Default & identity:** Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).
