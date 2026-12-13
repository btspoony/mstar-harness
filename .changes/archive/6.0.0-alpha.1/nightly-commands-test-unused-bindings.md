---
category: Removed
packages: commands
---

- Removed unused bindings from the commands test suite, found by type-checking `packages/commands` with `--noUnusedLocals --noUnusedParameters`: dead imports (`openStore`, `failure`, `z`, `executeCommand`, `encodeExecutionSessionRef`, `receiptStable`, `ExecutionPlanView`/`ExecutionRead`, `ExecutionCaller`, `nodeFs`, `lstatSync`, `chmodSync`, `COLLABORATION_MIGRATIONS`, `SCHEMA_VERSION_TABLE_SQL`, `initializeStore`, `migrationChecksum`, `createExecutionWorkflow`/`readExecutionState`), the zero-call `fixture`/`diagnosticsOf`/`workflowTokenOf`/`planTokenOf` helpers, and unused result bindings or destructured slots in 13 test files. Command calls keep running where the result was simply never read; no test behaviour or expectation change.

<!-- CN -->
- 删除 commands 测试套件中未使用的绑定（由 `--noUnusedLocals --noUnusedParameters` 类型检查发现）：失效 import（`openStore`、`failure`、`z`、`executeCommand`、`encodeExecutionSessionRef`、`receiptStable`、`ExecutionPlanView`/`ExecutionRead`、`ExecutionCaller`、`nodeFs`、`lstatSync`、`chmodSync`、`COLLABORATION_MIGRATIONS`、`SCHEMA_VERSION_TABLE_SQL`、`initializeStore`、`migrationChecksum`、`createExecutionWorkflow`/`readExecutionState`），零调用的 `fixture`/`diagnosticsOf`/`workflowTokenOf`/`planTokenOf` helper，以及 13 个测试文件中未读取的结果绑定与解构槽位。原本只为产生结果而调用的命令仍照常执行；测试行为与期望不变。
