---
category: Fixed
packages: cli, commands
---

- **MCP doctor** reports the CLI manifest version on the same surface the shell doctor uses, and reads the installed plugin through the same detector, so the two versions are compared.
- Removed the unreachable OpenCode V2 Node-floor branch in `doctor`. The missing-floor refusal stays on the branch that can run.

<!-- CN -->
- **MCP doctor** 使用与 shell doctor 相同的 CLI 清单版本，并通过同一个探测器读取已安装插件，从而比较这两个版本。
- 删除 `doctor` 中不可达的 OpenCode V2 Node 版本下限分支。缺少下限时的拒绝说明仍留在能够执行的分支上。
