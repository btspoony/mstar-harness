---
category: Changed
packages: root, engine, commands, cli
---

- `mstar iteration push-check` gains an optional `--pr <n>`: with it, the command scans every commit of that pull request for active `mstar-inspector*` check-runs and refuses with `iteration.push-check.inspector-active` (listing each active `{sha, name, status}`) or `iteration.push-check.pr-unreadable` instead of passing; without `--pr` it keeps the caller-supplied boolean verdict and its exact data keys.
- The non-terminal workflow-discard repair text now carries the runnable `mstar workflow close --workflow <id> --reason <text>` argv, and the `workflow-close` reference cites the current `mstar iteration next --iteration <id> …` close probe.
- Updated the `mstar-roles` (project-manager `pr-delivery`) and `mstar-use-cli` references for the `--pr` scan.

<!-- CN -->
- `mstar iteration push-check` 新增可选 `--pr <n>`：指定后扫描该 PR 每个 commit 上仍未完成的 `mstar-inspector*` check-runs，并以 `iteration.push-check.inspector-active`（逐条列出 `{sha, name, status}`）或 `iteration.push-check.pr-unreadable` 拒绝，而不是放行；未指定 `--pr` 时保持调用方布尔判定与原有 data keys 不变。
- 非终态 workflow discard 的修复指引现携带可直接运行的 `mstar workflow close --workflow <id> --reason <text>` argv，`workflow-close` 引用改为现行的 `mstar iteration next --iteration <id> …` 关闭探针。
- 同步更新 `mstar-roles`（project-manager `pr-delivery`）与 `mstar-use-cli` 中关于 `--pr` 扫描的引用说明。
