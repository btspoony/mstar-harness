---
category: Removed
packages: commands
---

- **Uncalled commands helpers.** Removed the module-private `requireInputs` (execution), `gitWorkspaceRoot` (local), `command` (workflow), `readJson` (MCP health) and `isOwnedPluginSlot` (OpenCode V2 health) functions; none has a caller.

<!-- CN -->
- **移除未调用的 commands 辅助函数。**移除模块私有的 `requireInputs`（execution）、`gitWorkspaceRoot`（local）、`command`（workflow）、`readJson`（MCP health）和 `isOwnedPluginSlot`（OpenCode V2 health）；它们都没有调用者。
