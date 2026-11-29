---
category: Added
packages: root, cli, commands, engine
---

- Added **Antigravity CLI (`agy`)** host support: `.antigravity-plugin/plugin.json` manifest (registered in `VERSION_SURFACES`), root `mcp_config.json`, and root `hooks.json` (`SessionStart`, `PreToolUse(run_command)`, `PreToolUse(write_file|edit_file)` via `--host agy` in the shared hook bundles).
- Added `agy` host detection (`invoke_subagent` / `define_subagent` / `manage_subagents` / `ask_question` / `update_steps`) and skill-root resolution in `@mstar-harness/engine`, health/MCP/version checks in `@mstar-harness/commands`, and `init --target agy` / `doctor --target agy` in `@mstar-harness/cli` (including project-scoped `.agents/skills/` command symlinks).
- Added `mstar-host` reference `skills/mstar-host/references/agy.md` and updated `INSTALL.md`, `docs/runtime-reference.md`, `README.md`, and `README_CN.md`.

<!-- CN -->
- 新增 **Antigravity CLI（`agy`）** 宿主支持：添加 `.antigravity-plugin/plugin.json` 清单（纳入 `VERSION_SURFACES`）、根级 `mcp_config.json` 与根级 `hooks.json`（通过共享 hook 产物的 `--host agy` 模式支持 `SessionStart`、`PreToolUse(run_command)` 与 `PreToolUse(write_file|edit_file)`）。
- 在 `@mstar-harness/engine` 新增 `agy` 宿主检测（`invoke_subagent` / `define_subagent` / `manage_subagents` / `ask_question` / `update_steps`）与 skill root 解析；在 `@mstar-harness/commands` 新增健康/MCP/版本对齐检查；在 `@mstar-harness/cli` 新增 `init --target agy` 与 `doctor --target agy`（支持 `--scope project` 软链命令 skill 至 `.agents/skills/`）。
- 新增 `mstar-host` 宿主参考 `skills/mstar-host/references/agy.md`，并同步更新 `INSTALL.md`、`docs/runtime-reference.md`、`README.md` 与 `README_CN.md`。
