---
category: Removed
packages: dsh,omp
---

- Removed the **unused imports** in the `dsh` client panel and gates (`destinations.tsx`, `PanelView.tsx`, `gates/catalog.ts`, `gates/status.ts`, `index.ts`), in `omp`'s model-handoff readiness, and in `judgment`'s evaluator scripts/runtime; the compiler reports no unused import in these files any more.

<!-- CN -->
- 清除了 `dsh` 客户端面板与 gate（`destinations.tsx`、`PanelView.tsx`、`gates/catalog.ts`、`gates/status.ts`、`index.ts`）、`omp` 的 model-handoff readiness，以及 `judgment` 评测脚本与 runtime 中的**未使用导入**；编译器现报告这些文件无未使用导入。
