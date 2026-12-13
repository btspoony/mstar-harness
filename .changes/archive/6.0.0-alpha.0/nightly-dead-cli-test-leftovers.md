---
category: Removed
packages: cli
---

- Removed **six zero-reader declarations** left behind in the CLI test surface: `CONTINUATION_INTEGRATION_BRANCH`, `continuationWorkflowToken` and `continuationPlanToken` in `test/execution-session.test.ts`; `persistOrigin` in `test/mcp-harness-root.test.ts`; `CUTOVER_GATED` plus its one-line pointer comment in `test/object-first-cutover.test.ts`; and `overviewEnvelope` in `web/projects-data.test.ts`. A whole-tree symbol scan finds only each definition, nothing re-exports them, and they sit outside every published or auto-loaded surface, so this is a pure test-side deletion with no behaviour change.

<!-- CN -->
- 删除 CLI 测试面遗留的**六处零读取声明**：`test/execution-session.test.ts` 的 `CONTINUATION_INTEGRATION_BRANCH`、`continuationWorkflowToken`、`continuationPlanToken`；`test/mcp-harness-root.test.ts` 的 `persistOrigin`；`test/object-first-cutover.test.ts` 的 `CUTOVER_GATED` 及其一行指针注释；`web/projects-data.test.ts` 的 `overviewEnvelope`。全树符号扫描仅剩各自定义，无再导出、不在任何发布或自动加载面上，属纯测试侧删除，行为不变。
