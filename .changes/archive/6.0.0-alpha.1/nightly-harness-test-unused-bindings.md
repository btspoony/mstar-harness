---
category: Removed
packages: root, engine, omp, opencode
---

- Removed unused test bindings found by type-checking the engine, judgment, omp and opencode packages with `--noUnusedLocals --noUnusedParameters`: dead imports and destructured slots across eleven engine test files, plus the zero-call `localLauncher`, `scratchDir` and `coordinationOf`/`operation` helpers and the unused `models` binding (the `createExtensionModelQuery` call stays). Also dropped the unused `dirname` import in `scripts/lint-engine-deps.ts`. Every remaining call site is unchanged; pure deletion with no test behaviour or expectation change.

<!-- CN -->
- 删除 engine、judgment、omp、opencode 包测试中未使用的绑定（由 `--noUnusedLocals --noUnusedParameters` 类型检查发现）：engine 十一个测试文件中的失效 import 与解构槽位，零调用的 `localLauncher`、`scratchDir`、`coordinationOf`/`operation` helper，以及未使用的 `models` 绑定（保留 `createExtensionModelQuery` 调用）；另删除 `scripts/lint-engine-deps.ts` 中未使用的 `dirname` 导入。其余调用点保持不变，属纯删除，测试行为与期望不变。
