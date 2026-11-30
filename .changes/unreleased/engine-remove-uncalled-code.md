---
category: Removed
packages: engine
---

- **Uncalled engine code.** Removed `storeRevisionOn`, `BLOCKING_MOVE_PHASES`, `receiptOfRow`, `countUnsettledOutboxIntents` (with its private settlement helpers) and the unused `BODY_ITEM_IDS` list; nothing in the repository calls them and no package entry re-exports them.

<!-- CN -->
- **移除未调用的 engine 代码。**移除 `storeRevisionOn`、`BLOCKING_MOVE_PHASES`、`receiptOfRow`、`countUnsettledOutboxIntents`（及其私有 settlement 辅助）和未使用的 `BODY_ITEM_IDS` 列表；仓库内无调用者，任何包入口都不再导出它们。
