---
category: Fixed
packages: root, commands
---

- Removed bundled Antigravity (`agy`) `hooks.json` and `--host agy` hook branches from the shared hook bundles so the `agy` plugin loads cleanly via `skills/`, `agents/`, and `mcp_config.json` without blocking tool calls across platforms and environments.
- Removed the `hooks.json` presence check from `mstar-harness doctor --target agy` and updated `mstar-host/references/agy.md` and `INSTALL.md`.

<!-- CN -->
- 移除随仓库分发的 Antigravity（`agy`）根级 `hooks.json` 及共享 hook 产物中的 `--host agy` 分支，使 `agy` 插件以纯 `skills/`、`agents/` 与 `mcp_config.json` 形态运行，不再因跨平台 `PATH` 或 `PreToolUse` 返回契约问题阻塞工具调用。
- 移除 `mstar-harness doctor --target agy` 对 `hooks.json` 的强校验，并同步更新 `mstar-host/references/agy.md` 与 `INSTALL.md`。
