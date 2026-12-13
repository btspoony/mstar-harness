---
category: Removed
packages: engine
---

- Removed three unused helpers and their dead imports from the engine tests: `stopBackgroundChild` in `delivery-check.test.ts`, `receiptIdentities` and `completionOf2` in `execution-coordination.test.ts`, plus the unused `existsSync`/`readFileSync`/`dirname`/`readJson`/`ValidationResult`/`FindingsCleanupMode` imports and the `FIXTURES`/`REAL_SHAPE` constants in `status.test.ts`. Pure deletion: no test behaviour or expectations change, and `fixtures/status.real-shape.json` stays for `iteration.test.ts`.

<!-- CN -->
- 删除 engine 测试中三处零调用 helper 及其失效 import：`delivery-check.test.ts` 的 `stopBackgroundChild`，`execution-coordination.test.ts` 的 `receiptIdentities` 与 `completionOf2`，以及 `status.test.ts` 中未使用的 `existsSync`/`readFileSync`/`dirname`/`readJson`/`ValidationResult`/`FindingsCleanupMode` 导入和 `FIXTURES`/`REAL_SHAPE` 常量。纯删除，测试行为与期望不变，`fixtures/status.real-shape.json` 仍保留供 `iteration.test.ts` 使用。
