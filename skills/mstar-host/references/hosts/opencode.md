# Host Quirks: opencode

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **OpenCode v2 (`@mstar-harness/opencode-v2`; pin from package):** host id `opencode`; `subagent` `{agent, description, prompt}`; real `Tool.Error` on `write`/`edit` via shared `evaluateHostWriteGate` (tamper-lock `.mstar/locked-paths.json`/`MSTAR_LOCKED_PATHS` + `write.verification-state-protected` blocks direct ledger/manifest/memo writes; excludes `patch`/`shell`/Code Mode) and `subagent`; caller-scoped anti-recursion via readonly `event.agent`; plural keys (`plugins`, `agents.<role>.model`, `mcp.servers`); v1 retired; leaf shells export `MSTAR_LEAF_SEAT=1` (CLI `*.leaf-seat-forbidden`).
- **Entry & models:** primary overlay `orchestrator.md` (`id: orchestrator`, `mode: primary`, loads `orche`); `pm`/`pm-iteration`/`mgr`/`drt` use `Build` + `/skill:<name>`. `editor.default("orchestrator")` respects `default_agent`; `--orche-model` -> `agents.orchestrator.model`; doctor warns retired `agents.project-manager.model`; host behavior unverified.
- **Skill tier:** `MSTAR_SKILL_LEVEL=core` selects core tier (no `orche`; invalid fail closed); default full.
- **Role-mention hygiene:** write plain role ids in prose without stacked prefix mentions so OpenCode skips `task`/`subagent` boilerplate.
- **Headless (`opencode run`):** skills/agents resolve in plugin package (`harness-skills/`, `harness-agents/`); default 0 MCP; `--with-mcp [--mcp-profile runtime|full]` writes `mcp.servers["morning-star"]` via `init`. Check: `mstar doctor --target opencode`, `mstar host skill-root --host opencode --skill drt`, `mstar roles direct --role <id> --host opencode`; live loading unverified.
- **Default & identity:** Default: `orchestrator`->`orche`; `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).
