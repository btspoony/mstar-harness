---
category: Removed
packages: omp
---

- Removed **five zero-reader declarations** from `packages/omp`: the `CoordinatorBindRequest`, `CoordinatorShowRecoveryRequest` and `CoordinatorActiveRecoverRequest` request types in `src/coordinator-identity.ts` (their own JSDoc goes with them; the live `COORDINATOR_*_INPUT_KEYS` constants stay), plus the `sessionsDirOf` and `isPromiseLike` test helpers in `test/model-handoff-extension.test.ts`. A whole-tree symbol scan finds only each definition, nothing re-exports them, so this is a pure deletion with no behaviour change.

<!-- CN -->
- 删除 `packages/omp` 中**五处零读取声明**：`src/coordinator-identity.ts` 的 `CoordinatorBindRequest`、`CoordinatorShowRecoveryRequest`、`CoordinatorActiveRecoverRequest` 三个请求类型（连同其 JSDoc；实际使用的 `COORDINATOR_*_INPUT_KEYS` 常量保留），以及 `test/model-handoff-extension.test.ts` 的 `sessionsDirOf`、`isPromiseLike` 两个测试 helper。全树符号扫描仅剩各自定义，无再导出，属纯删除，行为不变。
