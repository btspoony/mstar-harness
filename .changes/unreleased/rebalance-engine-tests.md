---
category: Changed
packages: root,engine
---

- Rebalanced 13 `@mstar-harness/engine` test suites from `packages/engine/src/` into `packages/engine/test/` (reducing compiled `*.test.d.ts` artifacts emitted under `packages/engine/dist/` from 76 to 63): promoted 10 real-I/O suites (`execution-workflow`, `verification`, `view`, `store`, `execution-consumers`, `run-resume`, `execution-ledgers`, `issue-execution-atomicity`, `store-read`, `collaboration-migration`), merged the 2 duplicate same-basename suites (`lifecycle-branches`, `session-identity`) into their `packages/engine/test/` counterparts, and promoted `issue-batch.test.ts` after replacing its internal collaborator spy with real SQLite `issue_moves` freeze assertions across `staged` and `switched` phases. Zero production code changes.

<!-- CN -->
- 将 13 个 `@mstar-harness/engine` 测试套件从 `packages/engine/src/` 重平衡至 `packages/engine/test/`（`packages/engine/dist/` 下产出的 `*.test.d.ts` 构建产物从 76 降至 63）：迁移 10 个真实 I/O 套件（`execution-workflow`、`verification`、`view`、`store`、`execution-consumers`、`run-resume`、`execution-ledgers`、`issue-execution-atomicity`、`store-read`、`collaboration-migration`），合并 2 组同名重复套件（`lifecycle-branches`、`session-identity`）至 `packages/engine/test/` 对应文件，并在迁移 `issue-batch.test.ts` 时移除内部协作者 spy、改为基于真实 SQLite `issue_moves`（覆盖 `staged` 与 `switched` 阶段）的冻结断言。无生产代码改动。
