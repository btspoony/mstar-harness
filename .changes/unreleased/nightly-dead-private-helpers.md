---
category: Removed
packages: root
---

- Removed three **unreachable private helpers**: `assertCompositeKind` (and its `COMPOSITE_KINDS` set) in `packages/engine/src/collaboration-operations.ts`, `hasCatalogRevision` in `packages/engine/src/collaboration-store.ts`, and `compassStatusToneOf` in `packages/ui/src/view-model/overview.ts`. Each has zero references in the tree — the retired composite/catalog vocabulary and the compass tone mapping left them behind.

<!-- CN -->
- 删除了三个**不可达的私有辅助函数**：`packages/engine/src/collaboration-operations.ts` 的 `assertCompositeKind`（及其 `COMPOSITE_KINDS` 集合）、`packages/engine/src/collaboration-store.ts` 的 `hasCatalogRevision`、`packages/ui/src/view-model/overview.ts` 的 `compassStatusToneOf`。三者在全树均无引用——退役的 composite/catalog 词汇与 compass 色调映射留下了它们。
