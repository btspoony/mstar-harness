---
category: Removed
packages: commands
---

- Removed **seven zero-reference declarations** from the commands package's own test files: five module-local helpers in `packages/commands/test/bounded-resolution.test.ts` (the saved-env pair and the three snapshot/lease fixture builders) and two module-local helpers in `packages/commands/src/families/workflow.test.ts` (the advisory-warning reader and the delivery-anchor caller), together with the three imports that only those helpers used. Nothing is exported, no test asserts on them, and types are erased at compile time, so behaviour is unchanged.

<!-- CN -->
- 删除 **七个零引用声明**：`packages/commands/test/bounded-resolution.test.ts` 中五个模块本地助手（环境变量保存/设置一对，以及三个快照/租约夹具构造器），`packages/commands/src/families/workflow.test.ts` 中两个模块本地助手（告警读取与交付锚点调用），并一并收尾仅被它们使用的 3 个导入。均未导出、无测试断言、类型在编译期擦除，行为不变。
