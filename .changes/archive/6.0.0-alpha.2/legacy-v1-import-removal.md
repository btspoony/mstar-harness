---
category: Removed
packages: root, engine
---

- **Dead v1 execution importer removed from `@mstar-harness/engine/workflow`.** The `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / duplicate-and-compass refusal exports leave in 6.0.0 together with their `migrate.ts` module, test and `migrate-real` fixture tree; execution state is never imported, so no route consumed them. A legacy execution input (`status.json` and workflow snapshots) retires through `mstar store init --discard-legacy`, and register data moves through `mstar store migrate`, `mstar store activate` and `mstar store retire`. `mstar store upgrade` is not an execution surface: it advances an admitted older collaboration lane's schema ladder, publishes the lane for this scope when none exists, and never imports or upgrades execution state. `NOTES_LEDGER_FILE` now lives in `execution-ledgers.ts`, its only consumer, and stays exported from the same package path.

<!-- CN -->
- **从 `@mstar-harness/engine/workflow` 移除无调用方的 v1 执行导入器。** 6.0.0 起 `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / 重复与 compass 拒绝相关导出连同其 `migrate.ts` 模块、测试与 `migrate-real` fixture 树一并删除；执行状态从不被导入，因此没有任何路径依赖它们。legacy 执行输入（`status.json` 与 workflow 快照）通过 `mstar store init --discard-legacy` 退役，register 数据走 `mstar store migrate`、`mstar store activate` 与 `mstar store retire`。`mstar store upgrade` 不是执行面：它推进已准入的较旧 collaboration 车道的 schema 阶梯，在该 scope 尚未发布车道时发布车道，且从不导入或升级执行状态。`NOTES_LEDGER_FILE` 迁入其唯一消费方 `execution-ledgers.ts`，仍从同一包路径导出。
