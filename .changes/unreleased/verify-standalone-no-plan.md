---
category: Changed
packages: root, engine, commands
---

- Made **`mstar verify` standalone**: `verify init` initializes an ad-hoc workspace without `--plan`, `--goal <text>` / `--goal-file <abs-path>` persist the Goal Contract on `init`, `packet`, and `record`, and `verify.packet` / `verify.record` lazily auto-initialize an ad-hoc workspace when no manifest exists, never requiring a plan file or `store.db`.

<!-- CN -->
- 使 **`mstar verify` 可独立运行**：`verify init` 无需 `--plan` 即可初始化 ad-hoc 工作区，`init`、`packet`、`record` 支持 `--goal <text>` / `--goal-file <abs-path>` 持久化 Goal Contract，`verify.packet` / `verify.record` 在无 manifest 时延迟自动初始化 ad-hoc 工作区，无需计划文件或 `store.db`。
