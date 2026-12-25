---
category: Changed
packages: root, commands
---

- Rebalanced the `packages/commands` test layout by relocating mocked and real-I/O boundary suites from `src/` into `test/` (reducing `packages/commands/src/**/*.test.ts` from 54 files / 22,500 LOC to 15 files / 2,779 LOC, removing `mock.module` and `spyOn(` calls from `src/`, and reducing test `.d.ts` emissions in `dist/` from 54 to 15 as the 39 removed/relocated suites no longer emit declarations).
- Consolidated the `workflow.resume` uncoded-throw probe into `packages/commands/test/uncoded-family-failures.test.ts`, isolated the `lookupRegistrationRetry` coded-error probe into `packages/commands/test/execution-entries-coded-lookup.test.ts`, deleted the empty `envelope.test.ts`, and folded 10 small navigation/smoke files into `packages/commands/test/navigation-families.test.ts` and their existing `packages/commands/test/` keepers while updating matching `gate-registry.ts` `testSelector` entries.

<!-- CN -->
- 再平衡 `packages/commands` 测试布局：将含 mock 与真实 I/O 边界测试从 `src/` 迁至 `test/`（`packages/commands/src/**/*.test.ts` 从 54 个文件 / 22,500 LOC 降至 15 个文件 / 2,779 LOC，清零 `src/` 下的 `mock.module` 与 `spyOn(` 调用，并将 `dist/` 中的 `.test.d.ts` 输出从 54 降至 15，39 个已删除/迁移套件不再发出声明文件）。
- 将 `workflow.resume` 未编码异常探针收敛至 `packages/commands/test/uncoded-family-failures.test.ts`，将 `lookupRegistrationRetry` 编码异常探针独立隔离至 `packages/commands/test/execution-entries-coded-lookup.test.ts`，删除空文件 `envelope.test.ts`，并将 10 个极小导航/冒烟文件合并进 `packages/commands/test/navigation-families.test.ts` 及现有 `packages/commands/test/` keeper，同时同步更新 `gate-registry.ts` 中对应的 `testSelector`。
