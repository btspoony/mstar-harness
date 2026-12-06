---
category: Fixed
packages: root, cli, commands
---

- Shipped `agy/agents/*.md` custom subagent shells with explicit `tools:` (`read_file`, `write_file`, `edit_file`, `run_command`), `subagent: true`, `mainAgent: false`, and `model: inherit` so Antigravity role subagents retain write and shell access without hanging.
- Updated `mstar-harness init --target agy` and `doctor --target agy` (`--scope global|project`) to install and validate `agy/agents/*.md` into `~/.gemini/config/agents/` or `.agents/agents/`, added `agyAgentsRoot()`, and documented the bare-plugin read-only trap and `TypeName: "self"` + C5b fallback in `skills/mstar-host/references/host-quirks.md`.

<!-- CN -->
- 新增 `agy/agents/*.md` 自定义子代理路由壳，显式声明 `tools:`（`read_file`、`write_file`、`edit_file`、`run_command`）、`subagent: true`、`mainAgent: false` 与 `model: inherit`，使 Antigravity 角色子代理获得写入与命令执行权限且不挂起。
- 更新 `mstar-harness init --target agy` 与 `doctor --target agy`（`--scope global|project`）以在 `~/.gemini/config/agents/` 或 `.agents/agents/` 安装与校验 `agy/agents/*.md`，新增 `agyAgentsRoot()`，并在 `skills/mstar-host/references/host-quirks.md` 记录纯插件只读陷阱及 `TypeName: "self"` + C5b 回退。
