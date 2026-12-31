# Host Quirks: codex

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Agents & invoke:** skills mount from `skills/`, while role subagents require regular TOML files installed into `~/.codex/agents/` or `.codex/agents/` from `codex/agents/*.toml` (`mstar-harness init --target codex`). Bind roles via the live invoke schema (such as `agent_type` on `collaboration.spawn_agent`); discovery does not prove agent load, and missing invoke tools follow the `capability-protocol.md` fallback (external carrier, else `Blocked` unless overridden).
- **Directives & discovery:** Codex app git directives emit only after real git actions succeed; `tool_search` availability does not override Assignment `delegation`.
- **Headless / non-interactive (`codex exec`):** skills mount from `skills/` in the marketplace checkout, but role subagents need installed TOMLs in `~/.codex/agents/` or `.codex/agents/`. Default 0 MCP; `mcp_servers.mstar` only with `--with-mcp`. Assert with `mstar doctor --target codex [--scope <global|project>]` (marketplace registration plus `mstar` under `mcp_servers` when opted in), `mstar host skill-root --host codex --skill drt`, and `mstar roles direct --role <id> --host codex`. Live `codex exec` loading **unverified**; checkout discovery proves neither load nor binding.
- **Default & identity:** Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).
