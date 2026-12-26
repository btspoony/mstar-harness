---
category: Changed
packages: root, dsh
---

- Rebalanced 15 `packages/dsh/` panel, engine-status, runtime, bridge, and e2e test files (`panel-milestone-write`, `panel-snapshot-endpoint`, `engine-status-endpoint`, `panel-navigation`, `engine-status-emission`, `engine-status-store`, `store-cutover`, `execution-read`, `goal-bridge`, `e2e-session`, `plan-mode-bridge`, `install-doctor-e2e`, `install-e2e`, `bundle-layer`, `scripts/check-composition-report.test.ts`): extracted in-file fixtures and helpers, table-drove repeated scenarios, added explicit narrowing assertions before conditionals, fixed temp-dir/fiber cleanup leaks, removed unused fixture fields, and added explicit 30s timeouts on consolidated multi-step tests with zero production changes.

<!-- CN -->
- 完成 `packages/dsh/` 下 15 个面板、引擎状态、运行时、桥接与端到端测试文件的再平衡（`panel-milestone-write`、`panel-snapshot-endpoint`、`engine-status-endpoint`、`panel-navigation`、`engine-status-emission`、`engine-status-store`、`store-cutover`、`execution-read`、`goal-bridge`、`e2e-session`、`plan-mode-bridge`、`install-doctor-e2e`、`install-e2e`、`bundle-layer`、`scripts/check-composition-report.test.ts`）：提取文件内夹具与辅助函数，将重复场景表格化，在条件收敛前补齐显式断言，修复临时目录与 fiber 清理泄漏，移除未使用夹具字段，并为合并后的多步骤用例补充显式 30s 超时，零生产代码改动。
