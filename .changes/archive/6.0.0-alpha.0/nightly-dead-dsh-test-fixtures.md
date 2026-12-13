---
category: Removed
packages: dsh
---

- Removed **eight zero-reader fixture helpers** from the dsh test surface: three reply/fixture builders in `packages/dsh/tests/gateway-stub.ts`, two snapshot fixtures in `packages/dsh/tests/harness.ts`, two local status helpers in `packages/dsh/tests/host-adapter.spec.ts`, and one message helper in `packages/dsh/tests/worktree-l2.spec.ts`, together with the two type imports that only they used. None of them is re-exported, they live outside every published or auto-loaded surface, and type-only imports are erased at compile time, so behaviour is unchanged.

<!-- CN -->
- 删除 **八个零读取的夹具助手**：`packages/dsh/tests/gateway-stub.ts` 中三个回复/夹具构造器，`packages/dsh/tests/harness.ts` 中两个快照夹具，`packages/dsh/tests/host-adapter.spec.ts` 中两个本地状态助手，以及 `packages/dsh/tests/worktree-l2.spec.ts` 中一个消息助手，并一并删除仅被它们使用的两个类型导入。这些声明均未被再导出，也不在发布面或自动加载面内；类型导入在编译期擦除，行为不变。
