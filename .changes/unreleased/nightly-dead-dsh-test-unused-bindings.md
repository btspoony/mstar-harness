---
category: Removed
packages: dsh
---

- Removed 42 unused bindings from the dsh tests and build script, found with `tsc --noEmit -p packages/dsh/tests/tsconfig.json --noUnusedLocals --noUnusedParameters` (and the package tsconfig for `scripts/`): dead imports such as `DatabaseSync`, `writeFile`, `createUserMessage`, `createElement` and `renderToStaticMarkup`; never-read destructured values and local constants such as `PKG_DIR` and `shipped`; the zero-call helpers `seedExecutionAuthority`, `sealStoreForReaders`, `corruptStore`, `lastMessage`, `captureStatusAdvisories`, `settledSeat` and `FakeSessionController`; and one unused `dirname` import in `scripts/build-client-bundle.ts`. Pure deletion: no test expectation, assertion or runtime behaviour changes; underscore-prefixed type probes and callback parameters that must keep their slots stay.

<!-- CN -->
- 删除 dsh 测试与构建脚本中 42 处未使用绑定（由 `tsc --noEmit -p packages/dsh/tests/tsconfig.json --noUnusedLocals --noUnusedParameters` 及包的 tsconfig 对 `scripts/` 检查发现）：如 `DatabaseSync`、`writeFile`、`createUserMessage`、`createElement`、`renderToStaticMarkup` 等失效导入，`PKG_DIR`、`shipped` 等从未读取的局部值，零调用的 `seedExecutionAuthority`、`sealStoreForReaders`、`corruptStore`、`lastMessage`、`captureStatusAdvisories`、`settledSeat`、`FakeSessionController`，以及 `scripts/build-client-bundle.ts` 中未使用的 `dirname`。纯删除，不改变测试期望、断言或运行时行为；保留下划线类型探针和必须保留位置的参数。
