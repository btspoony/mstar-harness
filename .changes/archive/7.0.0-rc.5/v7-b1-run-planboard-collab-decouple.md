---
category: Added
packages: root, engine, commands, cli
---

- Added file-native **`mstar run init|track|status|land|archive`** backed by `{HARNESS_DIR}/runs/<run-id>/{ledger.json,ledger.md,merge.lock}` with ownership conflict refusal, stacked predecessor order, `O_EXCL` merge lock with stale recovery, and pure-Git landed-delivery proof.
- Promoted `{HARNESS_DIR}/planboard.md` to top-level **`mstar planboard show|add|done|prune`**; `planboard.md` now auto-initializes with a default `review_after` date, accepts lightweight candidates without evidence, and keeps strict `collaboration.db` drift checks on `## Captured`.
- Extracted shared SQLite runtime primitives into `kernel/sqlite-runtime.ts`, decoupled collaboration and issue modules from `store-db.ts`, added `MSTAR_COLLABORATION_HOME` isolation, and removed the cross-authority 2PC stack (`cross-authority-move`, `collaboration-operations`, `store composite-abandon`, `issue move`) plus pre-5.0 combined-store cutover branches.

<!-- CN -->
- 新增文件原生 **`mstar run init|track|status|land|archive`**，以 `{HARNESS_DIR}/runs/<run-id>/{ledger.json,ledger.md,merge.lock}` 为存储，支持所有权冲突拒绝、堆叠前序校验、`O_EXCL` 合并锁与过期恢复，以及纯 Git 落地证明。
- 将 `{HARNESS_DIR}/planboard.md` 升级为顶层 **`mstar planboard show|add|done|prune`**：文件缺失时自动以默认 `review_after` 初始化，`## Candidates` 支持无证据轻量速记，`## Captured` 继续严格校验 `collaboration.db` 漂移。
- 抽取共享 SQLite 运行时原语至 `kernel/sqlite-runtime.ts`，将 collaboration 与 issue 模块与 `store-db.ts` 解耦，新增 `MSTAR_COLLABORATION_HOME` 隔离，并删除跨权威 2PC 旧栈（`cross-authority-move`、`collaboration-operations`、`store composite-abandon`、`issue move`）及 5.0 之前组合库 cutover 死分支。
