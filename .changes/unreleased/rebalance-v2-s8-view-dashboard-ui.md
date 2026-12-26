---
category: Changed
packages: root, engine, commands, cli
---

- Rebalanced view, dashboard, and UI test suites (`engine/test/view`, `engine/src/application/dashboard-view`, `commands/test/view`, `commands/test/view-regressions`, `commands/test/view-server`, `commands/test/view-events`, `cli/web-view/interactions`, `cli/web-view/ux-v2`, `cli/web-view/web-view`, `cli/test/dashboard-server`, and the UI screen/component/locale/tokens suites — the private `packages/ui` package has no package changelog route, so its test-only rebalance is recorded in this repo-level entry): extracted shared fixtures and helpers (including an owner-scoped `view.test-support` module), table-drove repeated scenarios, trimmed the 2,022-line engine view suite below 1,500 lines, replaced durable-text snapshot assertions with semantic owner-decision record assertions, and added explicit 30s timeouts to SSE watch tests with zero production changes.

<!-- CN -->
- 完成 view、dashboard 与 UI 测试套件的再平衡（`engine/test/view`、`engine/src/application/dashboard-view`、`commands/test/view`、`commands/test/view-regressions`、`commands/test/view-server`、`commands/test/view-events`、`cli/web-view/interactions`、`cli/web-view/ux-v2`、`cli/web-view/web-view`、`cli/test/dashboard-server` 以及 UI 的 screen/component/locale/tokens 套件——私有包 `packages/ui` 无独立包 changelog 路由，其纯测试再平衡记录在本仓库级条目中）：提取共享夹具与辅助函数（含命令包内共享的 `view.test-support` 模块），将重复场景表格化，将 2,022 行的引擎 view 套件精简至 1,500 行以下，把持久化文本快照断言改为 owner-decision 记录的语义断言，并为 SSE 监听测试补充显式 30s 超时；生产代码零改动。
