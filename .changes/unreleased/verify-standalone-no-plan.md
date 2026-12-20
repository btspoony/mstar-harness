---
category: Changed
packages: root, engine, commands
---

- Made **`mstar verify` standalone**: `verify init` initializes an ad-hoc workspace without `--plan` and persists `--goal <text>` / `--goal-file <abs-path>` on standalone/ad-hoc workspaces; `verify.packet` / `verify.record` lazily auto-initialize an ad-hoc workspace when no manifest exists and persist the goal only during that lazy auto-init (existing workspaces do not rewrite the goal), never requiring a plan file or `store.db`.

<!-- CN -->
- 使 **`mstar verify` 可独立运行**：`verify init` 无需 `--plan` 即可初始化 ad-hoc 工作区，并在独立/ad-hoc 工作区持久化 `--goal <text>` / `--goal-file <abs-path>`；`verify.packet` / `verify.record` 在无 manifest 时延迟自动初始化 ad-hoc 工作区，且仅在延迟自动初始化时持久化 Goal Contract（已有工作区不会重写 Goal Contract），无需计划文件或 `store.db`。
