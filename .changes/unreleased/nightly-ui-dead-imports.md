---
category: Removed
packages: root
---

- Removed the **unused imports** the screens and view models carry: `Tone` in nine `packages/ui/src/screens/*` files, `FieldGroup`/`StatusDot`/`Row`/`Fragment`, `GateStepPosition`, `OverviewMember` and `ProjectionState`. The compiler reports no unused import in `packages/ui` outside the file open PR #974 already rewrites.

<!-- CN -->
- 清除了各 screen 与 view-model 中的**未使用导入**：九个 `packages/ui/src/screens/*` 中的 `Tone`，以及 `FieldGroup`/`StatusDot`/`Row`/`Fragment`、`GateStepPosition`、`OverviewMember`、`ProjectionState`。编译器现报告 `packages/ui` 中除开放 PR #974 已重写的文件外无未使用导入。
