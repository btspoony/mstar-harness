---
category: Changed
packages: root, engine, commands, cli
---

- Completed the V1 vertical test deduplication across `sdd`, `audit`, `status`, `dashboard`, `execution-ledgers`, `local`, `store`, and `validation`: removed duplicate cross-layer assertions, folded twin `*-family.test.ts` files (`audit-family`, `sdd-family`, `dashboard-family`, `execution-ledgers-family`, `local-family`, `store-family`, `validation-family`) into single-owner suites, and split bloated `local` and `validation` suites into focused twin-free files (`local-host-health.test.ts`, `validation-lint-corpus.test.ts`, `validation-lint-git.test.ts`, and `validation-lint.test-support.ts`).
- Updated the matching `gate-registry.ts` `testSelector` entries and `sdd.ts`/`validation.impl.ts` comment pointers to their surviving single-owner test files without changing production behavior.

<!-- CN -->
- 完成 `sdd`、`audit`、`status`、`dashboard`、`execution-ledgers`、`local`、`store` 与 `validation` 的 V1 垂直测试去重：移除跨层重复断言，将 `*-family.test.ts` 双生测试文件（`audit-family`、`sdd-family`、`dashboard-family`、`execution-ledgers-family`、`local-family`、`store-family`、`validation-family`）合并进单一归属套件，并将过大的 `local` 与 `validation` 套件拆分为无双生后缀的独立文件（`local-host-health.test.ts`、`validation-lint-corpus.test.ts`、`validation-lint-git.test.ts` 与 `validation-lint.test-support.ts`）。
- 同步更新 `gate-registry.ts` 中对应的 `testSelector` 与 `sdd.ts`/`validation.impl.ts` 中的注释引用至新的单一归属测试文件，未修改任何生产行为。
