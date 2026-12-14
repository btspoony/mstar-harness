---
category: Removed
packages: root, engine
---

- **Dead v1 execution importer removed.** `packages/engine/src/domains/workflow/migrate.ts` and its `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / duplicate-and-compass refusal exports leave `@mstar-harness/engine` in 6.0.0: no production caller remained, and `mstar store upgrade` owns legacy imports. `NOTES_LEDGER_FILE` now lives in `execution-ledgers.ts`, its only consumer. The `migrate-real` fixture tree and its test are deleted with it.

<!-- CN -->
- **删除无调用方的 v1 执行导入器。** 6.0.0 起 `packages/engine/src/domains/workflow/migrate.ts` 及其 `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / 重复与 compass 拒绝相关导出从 `@mstar-harness/engine` 移除：已无生产调用者，legacy 导入由 `mstar store upgrade` 负责。`NOTES_LEDGER_FILE` 迁入其唯一消费方 `execution-ledgers.ts`，`migrate-real` fixture 树及其测试一并删除。
