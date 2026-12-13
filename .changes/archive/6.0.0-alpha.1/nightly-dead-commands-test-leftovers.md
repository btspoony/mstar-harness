---
category: Removed
packages: commands
---

- Removed unused declarations from the commands package, found with `tsc --noEmit -p packages/commands/tsconfig.json --noUnusedLocals --noUnusedParameters`: five dead import lines in `src/command-discovery.test.ts` (`node:fs`, `node:os`, `node:path`, the kernel `initializeStore` and the workflow `initializeExecutionAuthority`; the `zod` import stays live), the unused `RegistrationReceipt` type import in `src/families/workflow.impl.ts`, and the unused `refusalMessageBody` import plus the zero-call `storedBranch` helper in `src/families/workflow.test.ts`. Pure deletion: no command surface, test behaviour or expectation change.

<!-- CN -->
- 删除 commands 包中未使用的声明（由 `tsc --noEmit -p packages/commands/tsconfig.json --noUnusedLocals --noUnusedParameters` 发现）：`src/command-discovery.test.ts` 五行失效 import（`node:fs`、`node:os`、`node:path`、kernel 的 `initializeStore` 与 workflow 的 `initializeExecutionAuthority`；`zod` 仍在用）、`src/families/workflow.impl.ts` 中未使用的 `RegistrationReceipt` 类型导入，以及 `src/families/workflow.test.ts` 中未使用的 `refusalMessageBody` 导入和零调用 `storedBranch` helper。纯删除，命令面、测试行为与期望均不变。
