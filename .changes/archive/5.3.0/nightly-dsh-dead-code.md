---
category: Removed
packages: dsh
---

- Removed the **dead code left by the panel split**: `MstarEngineStatusGateway.resolveSessionCwd` (a private copy of the resolver `panel-snapshot-endpoint.ts` still owns, plus its `SessionControllerView` view and two import specifiers), the never-read `assignableAnswer` local in `panel-shell.tsx`, and the unused `exec` parameter of `leaseGateViolations` (its one caller in `gates/adapter.ts` stopped passing it). No behaviour changes.

<!-- CN -->
- 删除了**面板拆分后遗留的死代码**：`MstarEngineStatusGateway.resolveSessionCwd`（`panel-snapshot-endpoint.ts` 仍在使用的解析器的私有副本，连同其 `SessionControllerView` 视图与两个导入项）、`panel-shell.tsx` 中从未读取的 `assignableAnswer` 局部量，以及 `leaseGateViolations` 未使用的 `exec` 形参（其唯一调用点 `gates/adapter.ts` 已不再传入）。行为不变。
