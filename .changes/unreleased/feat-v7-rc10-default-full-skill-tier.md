---
category: Changed
packages: root, cli, opencode-v2, engine, commands, omp
---

- **Default full skill exposure:** native plugin installs now expose all bundled skills out of the box (`full` tier) with a single `skills/`/`harness-skills/` tree and no `mstar init` step; `skills-full/` and `harness-skills-full/` are removed.
- **Core tier is explicit opt-in:** omp adds the native `skillTier` plugin setting (`full` default, `core` hides non-core Morning Star skills from the listing via `ctx.hideSkill` while keeping `/skill:<name>` and `skill://<name>` loadable); opencode-v2 filters on `MSTAR_SKILL_LEVEL=core`; `mstar init`/`setup` default `--level` to `full`.
- **No project settings mutation:** `mstar init --target omp` no longer edits `.omp/settings.json`; explicit `--level core` runs `omp plugin config set @mstar-harness/omp skillTier core`.
- **CLI-First 0-MCP unchanged:** default installs still expose 0 MCP tools; `--with-mcp` stays opt-in.

<!-- CN -->
- **默认暴露完整技能集：** 原生插件安装现默认暴露全部内置技能（`full` 层级），使用单一 `skills/`/`harness-skills/` 目录树且无需 `mstar init`；移除 `skills-full/` 与 `harness-skills-full/`。
- **`core` 层级改为显式开启：** omp 新增原生 `skillTier` 插件设置（默认 `full`，`core` 通过 `ctx.hideSkill` 从列表隐藏非 core Morning Star 技能，同时 `/skill:<name>` 与 `skill://<name>` 仍可加载）；opencode-v2 通过 `MSTAR_SKILL_LEVEL=core` 过滤；`mstar init`/`setup` 的 `--level` 默认 `full`。
- **不再改写项目设置：** `mstar init --target omp` 不再修改 `.omp/settings.json`；显式 `--level core` 执行 `omp plugin config set @mstar-harness/omp skillTier core`。
- **CLI-First 0-MCP 保持不变：** 默认安装仍暴露 0 个 MCP tools；`--with-mcp` 保持显式开启。
