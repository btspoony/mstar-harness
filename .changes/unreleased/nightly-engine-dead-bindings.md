---
category: Removed
packages: engine
---

- Removed the **dead remote-outbox helper and unused internal parameters**: `issueRefOfIntent` (zero references), the never-built `reconciled` recovery command in `collaboration-store.ts`, and the unused `projectId` / `root` / `branches` / `context` parameters of `adoptionSubject`, `readDocumentFile`, `chooseBranch` and `resumeInterruptedBackup` (each updated at its call sites). No behaviour changes.

<!-- CN -->
- 删除了**已死的 remote-outbox 辅助函数与无用的内部形参**：`issueRefOfIntent`（零引用）、`collaboration-store.ts` 中从未构造的 `reconciled` 恢复命令，以及 `adoptionSubject`、`readDocumentFile`、`chooseBranch`、`resumeInterruptedBackup` 未使用的 `projectId` / `root` / `branches` / `context` 形参（调用点已同步）。行为不变。
