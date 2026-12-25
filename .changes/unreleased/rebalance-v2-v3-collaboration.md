---
category: Changed
packages: root, engine, commands, cli
---

- Completed the V3 collaboration test rebalance across the store/collaboration cluster (`collaboration-store`, `collaboration-migration`, `store-read`, `store`, `collaboration-identity`, `collaboration-repository-scope`, `store-execution`, `store-remote-outbox`, `cli/store-read`) and the issue/sync/move cluster (`cross-authority-move`, `issue`, `issue-execution-atomicity`, `issue-batch`, `issue-remote`, `issue-contracts`, `issue-sync`, `issue-cutover`, `remote-issue-batch`): extracted in-file fixtures, collapsed duplicate snapshot/setup/refusal helpers, table-drove repeated scenarios, and kept protected CI shard paths and pinned titles verbatim without changing production behavior.
- Consolidated `packages/commands/test/issue-sync-family.test.ts` into `packages/commands/test/issue-sync.test.ts`, deleted the `*-family` twin, and updated the two matching `testSelector` entries in `packages/commands/src/gate-registry.ts`.

<!-- CN -->
- 完成 V3 协作测试再平衡，覆盖 store/collaboration 集群（`collaboration-store`、`collaboration-migration`、`store-read`、`store`、`collaboration-identity`、`collaboration-repository-scope`、`store-execution`、`store-remote-outbox`、`cli/store-read`）与 issue/sync/move 集群（`cross-authority-move`、`issue`、`issue-execution-atomicity`、`issue-batch`、`issue-remote`、`issue-contracts`、`issue-sync`、`issue-cutover`、`remote-issue-batch`）：提取文件内夹具、收敛重复快照/夹具/拒绝断言辅助函数、将重复场景表格化，并原样保留受保护的 CI 分片路径与固定测试标题，未修改任何生产行为。
- 将 `packages/commands/test/issue-sync-family.test.ts` 合并重命名为 `packages/commands/test/issue-sync.test.ts`，删除 `*-family` 双生文件，并同步更新 `packages/commands/src/gate-registry.ts` 中对应的两条 `testSelector` 引用。
