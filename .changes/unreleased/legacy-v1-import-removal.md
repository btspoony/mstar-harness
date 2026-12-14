---
category: Removed
packages: root, engine
---

- **Dead v1 execution importer removed from `@mstar-harness/engine/workflow`.** The `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / duplicate-and-compass refusal exports leave in 6.0.0 together with their `migrate.ts` module, test and `migrate-real` fixture tree; execution state is never imported, so no route consumed them. A legacy execution input (`status.json` and workflow snapshots) retires through `mstar store init --discard-legacy`; register data moves through `mstar store migrate`, `mstar store activate` and `mstar store retire`; and `mstar store upgrade` only advances an existing ACTIVE collaboration lane. `NOTES_LEDGER_FILE` now lives in `execution-ledgers.ts`, its only consumer, and stays exported from the same package path.

<!-- CN -->
- **从 `@mstar-harness/engine/workflow` 移除无调用方的 v1 执行导入器。** 6.0.0 起 `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / 重复与 compass 拒绝相关导出连同其 `migrate.ts` 模块、测试与 `migrate-real` fixture 树一并删除；执行状态从不被导入，因此没有任何路径依赖它们。legacy 执行输入（`status.json` 与 workflow 快照）通过 `mstar store init --discard-legacy` 退役；register 数据走 `mstar store migrate`、`mstar store activate` 与 `mstar store retire`；`mstar store upgrade` 只推进既有的 ACTIVE collaboration 车道。`NOTES_LEDGER_FILE` 迁入其唯一消费方 `execution-ledgers.ts`，仍从同一包路径导出。
