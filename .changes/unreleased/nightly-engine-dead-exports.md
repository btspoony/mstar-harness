---
category: Removed
packages: engine
---

- Removed the **unreferenced coordination exports left by the FILE-route retirement**: `integrationProof` and its `IntegrationProof` result type in `coordination.ts`, plus `allowedOperations`, `assertPlanAddress` and `missingDecision` (with their private operation-name constants) in `coordination-transitions.ts`. None is imported anywhere in the workspace or reachable from the engine package entry points; the ACTIVE route proves integration from its own coordination path. No behaviour changes.

<!-- CN -->
- 删除了 **FILE 路由退役后无人引用的 coordination 导出**：`coordination.ts` 中的 `integrationProof` 及其 `IntegrationProof` 结果类型，以及 `coordination-transitions.ts` 中的 `allowedOperations`、`assertPlanAddress`、`missingDecision`（连同其私有 operation 名单常量）。工作区内无任何引用，也无法从 engine 包的入口访问；ACTIVE 路由使用自己的 coordination 路径证明集成。行为不变。
