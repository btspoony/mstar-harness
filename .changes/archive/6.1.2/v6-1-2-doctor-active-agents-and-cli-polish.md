---
category: Fixed
packages: root, commands, cli
---

- Restored active agent shell validation in `mstar doctor --target agy|codex` (global and project scopes) by consolidating `validateAgyAgentFile` / `validateAgyAgentFiles` and `validateCodexAgentFile` / `validateCodexAgentFiles` into `packages/commands/src/host-health/` and deleting the orphaned CLI-only copies; doctor now fails with `mstar-harness init --target <agy|codex> --scope <global|project>` recovery for missing, symlinked, stale, non-regular, or (for `agy`) missing-`tools:` active agent shells.
- Documented in `INSTALL.md` that bare `agy plugin install` mounts plugin `agents/*.md` without explicit `tools:` (read-only fallback), so `mstar-harness init --target agy --scope <global|project>` is required on first install and after agent-shell updates.
- Clarified `--roles-dir <dir>` help text in `roles.validate` and `roles.direct` to specify the `mstar-roles` skill directory (containing `SKILL.md` and `references/`), not the `references/` subdirectory.
- Removed the unreachable duplicate `--assignment` + `--request-kind` guard in `roles.direct` now that shared admission enforces the exclusivity rule for all CLI and MCP callers.
- Expanded `packages/cli/AGENTS.md` concurrency guidance to name `bun run build` / `bun run cli:build` alongside `bun run --cwd ../engine build`.

<!-- CN -->
- 在 `mstar doctor --target agy|codex`（global 与 project 作用域）中恢复活跃 agent shell 校验：将 `validateAgyAgentFile` / `validateAgyAgentFiles` 与 `validateCodexAgentFile` / `validateCodexAgentFiles` 收敛至 `packages/commands/src/host-health/` 并删除 CLI 侧孤立副本；缺失、符号链接、过期、非常规文件或（`agy`）缺少 `tools:` 声明的活跃 agent shell 会触发 `mstar-harness init --target <agy|codex> --scope <global|project>` 恢复提示。
- 在 `INSTALL.md` 补充说明：裸 `agy plugin install` 挂载的插件 `agents/*.md` 不含显式 `tools:`（只读回退），首次安装及插件更新增改 agent shell 后需运行 `mstar-harness init --target agy --scope <global|project>`。
- 澄清 `roles.validate` 与 `roles.direct` 的 `--roles-dir <dir>` 帮助文案：应传入包含 `SKILL.md` 与 `references/` 的 `mstar-roles` skill 目录，而非 `references/` 子目录。
- 删除 `roles.direct` 中不可达的 `--assignment` 与 `--request-kind` 重复守卫，统一由共享 admission 对所有 CLI 与 MCP 调用方执行互斥检查。
- 在 `packages/cli/AGENTS.md` 并发警告中补充点名 `bun run build` / `bun run cli:build`（与 `bun run --cwd ../engine build` 同为 engine dist 写入者）。
