---
category: Removed
packages: root
---

- Removed unused declarations from the release and lint scripts, found with `tsc --noUnusedLocals --noUnusedParameters`: the never-read `sf` parameter of `reachableHelpers` and the unused `scope` parameter of `values` (call sites updated), the dead `recoveryText` helper, the unused `DEFAULT_VERSION_PATH`/`canonicalJson`/`relative`/`TurnMetrics` imports, the stale `GROUPED_FINAL` and `REFUSAL` constants, and an unused `manifest` destructuring in the skill-eval runner test. Pure deletion: no script output, test behaviour or expectation change.

<!-- CN -->
- 删除 release 与 lint 脚本中未使用的声明（由 `tsc --noUnusedLocals --noUnusedParameters` 发现）：`reachableHelpers` 从未读取的 `sf` 参数与 `values` 未使用的 `scope` 参数（调用点已同步）、失效的 `recoveryText` helper、未使用的 `DEFAULT_VERSION_PATH`/`canonicalJson`/`relative`/`TurnMetrics` 导入、过期的 `GROUPED_FINAL` 与 `REFUSAL` 常量，以及 skill-eval runner 测试中未使用的 `manifest` 解构。纯删除，脚本输出、测试行为与期望均不变。
