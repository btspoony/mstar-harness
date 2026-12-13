---
category: Removed
packages: engine
---

- Removed six unused bindings from the engine tests, found by type-checking the package with `--noUnusedLocals --noUnusedParameters`: the never-read `accepted` slot in the accepted-snapshot test's `snapshotWorld` destructuring, the ignored `projectId` parameter of `openIssue` in `remote-project-identity.test.ts`, the ignored `base` parameters of the three `gates.test.ts` tree builders, and the ignored `context` parameter of `reserveLocalIntent` in `collaboration-store.test.ts`. Every call site is updated; pure deletion with no test behaviour or expectation change.

<!-- CN -->
- 删除 engine 测试中六处未使用绑定（由 `--noUnusedLocals --noUnusedParameters` 类型检查发现）：accepted-snapshot 测试中 `snapshotWorld` 解构里从未读取的 `accepted`、`remote-project-identity.test.ts` 中 `openIssue` 被忽略的 `projectId` 参数、`gates.test.ts` 三个 tree builder 被忽略的 `base` 参数，以及 `collaboration-store.test.ts` 中 `reserveLocalIntent` 被忽略的 `context` 参数。调用点已同步更新，属纯删除，测试行为与期望不变。
