---
category: Removed
packages: root
---

- Removed **five one-line type aliases with no reader** from `packages/ui`: `SeverityLiteral`, `DispositionLiteral` and `IssueKindLiteral` in `src/view-model/status.ts`, and `MsScheme`/`MsTone` in `src/index.ts` (the `Tone` import only `MsTone` used went with it). A whole-tree symbol scan over the harness, inspector and factory finds only the definitions; types are erased, so no behaviour changes. Also dropped a stray one-line JSDoc immediately above `milestoneStatusTone`'s real doc block.

<!-- CN -->
- 删除 `packages/ui` 中**五个无人读取的一行类型别名**：`src/view-model/status.ts` 的 `SeverityLiteral`、`DispositionLiteral`、`IssueKindLiteral`，以及 `src/index.ts` 的 `MsScheme`、`MsTone`（仅被 `MsTone` 使用的 `Tone` 导入一并移除）。对 harness、inspector、factory 三仓做全树符号扫描，只剩定义；类型在编译期擦除，行为不变。另删除 `milestoneStatusTone` 正式文档注释上方一条重复的单行 JSDoc。
