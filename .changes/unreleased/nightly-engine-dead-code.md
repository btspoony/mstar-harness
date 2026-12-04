---
category: Removed
packages: engine
---

- **Dead residual-field list and unused imports removed from the engine.** The
  `RESIDUAL_REQUIRED_FIELDS` constant had no reader, two value imports in
  `issue.ts` duplicated its own re-export block, and a handful of modules still
  imported symbols they never used. Behaviour is unchanged.

<!-- CN -->
- **删除 engine 中无读取方的 residual 字段清单与未使用导入。**
  `RESIDUAL_REQUIRED_FIELDS` 常量已无读取方；`issue.ts` 的两个值导入与自身
  re-export 重复；另有若干模块仍导入从未使用的符号。行为不变。
