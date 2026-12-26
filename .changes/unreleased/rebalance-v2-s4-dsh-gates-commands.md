---
category: Changed
packages: root, dsh
---

- Rebalanced 24 `packages/dsh/tests/` specs covering gates (`dispatch-gate`, `role-gate`, `workflow-gate`, `worktree-l2`, `lease-gate`, `team-dispatch-gate`, `fork-gate`, `fallbacks-advisory`), commands/catalog/flows (`native-commands`, `catalog`, `role-persona`, `misc-seams`, `host-adapter`, `team-agent-flow`, `agent-flow-workflow`, `system-prompt`, `agent-flow`), and skill-lint/fallbacks/seats (`skill-lint`, `fallbacks-seeds`, `skills-mount`, `workspace-resolution`, `persona-seam-probe`, `leaf-seat`, `harness-state`): extracted in-file fixtures and helpers, table-drove repeated scenarios, fixed temp-dir and logger leaks, removed dead fixture fields, and added explicit 30s–60s timeouts on consolidated multi-spawn tests with zero production changes.

<!-- CN -->
- 完成 `packages/dsh/tests/` 下 24 个测试文件的再平衡，覆盖门禁（`dispatch-gate`、`role-gate`、`workflow-gate`、`worktree-l2`、`lease-gate`、`team-dispatch-gate`、`fork-gate`、`fallbacks-advisory`）、命令/目录/流程（`native-commands`、`catalog`、`role-persona`、`misc-seams`、`host-adapter`、`team-agent-flow`、`agent-flow-workflow`、`system-prompt`、`agent-flow`）以及技能校验/回退/席位（`skill-lint`、`fallbacks-seeds`、`skills-mount`、`workspace-resolution`、`persona-seam-probe`、`leaf-seat`、`harness-state`）：提取文件内夹具与辅助函数，将重复场景表格化，修复临时目录与日志器泄漏，移除未使用的夹具字段，并为合并后的多子进程用例补充显式 30s–60s 超时，零生产代码改动。
