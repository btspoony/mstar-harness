---
category: Removed
packages: root, opencode-v2
---

- Removed unused declarations from the hooks entry and the OpenCode V2 tests, found with `tsc --noUnusedLocals --noUnusedParameters`: the never-imported `resolveHarnessDir` in `hooks/src/mstar-write-gate.ts`, the dead `ENFORCEMENT_LINE` constant in `hooks/src/store-cutover.test.ts`, the unused `PermissionRule`/`ProjectedAgent` type imports in `assets.test.ts`, the never-called `dispatchBefore` import in `gates/dispatch-gate.test.ts`, and the shadowed duplicate `session`/`tool` stubs in `entry.test.ts` (the later stubs already win at runtime). Pure deletion: no hook behaviour, test behaviour or expectation change.

<!-- CN -->
- 删除 hooks 入口与 OpenCode V2 测试中未使用的声明（由 `tsc --noUnusedLocals --noUnusedParameters` 发现）：`hooks/src/mstar-write-gate.ts` 从未使用的 `resolveHarnessDir` 导入、`hooks/src/store-cutover.test.ts` 中失效的 `ENFORCEMENT_LINE` 常量、`assets.test.ts` 中未使用的 `PermissionRule`/`ProjectedAgent` 类型导入、`gates/dispatch-gate.test.ts` 中零调用的 `dispatchBefore` 导入，以及 `entry.test.ts` 中被后者覆盖的重复 `session`/`tool` stub（运行时本就以后者为准）。纯删除，hook 行为、测试行为与期望均不变。
