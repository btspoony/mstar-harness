---
category: Added
packages: root, engine, commands
---

- Added `mstar store backup --pre-cutover --out <abs-manifest>`: a verified recovery point for a **combined store**. It publishes one image of the store's own `store.db` as `<manifest>.execution.db`, reopened and verified against its own bytes and row counts, under a manifest whose `kind` is `pre-cutover`. The verb proves the execution generation did not move across the copy and refuses (`collaboration.backup-incomplete`) when a collaboration authority is `ACTIVE`, when the generation moved, or when the destination is occupied — an image without a manifest is an interrupted attempt, never a backup.
- `mstar store collaboration restore` refuses a `pre-cutover` manifest by name: it is the operator's own copy of the combined store and is not restorable as a collaboration pair. A pair manifest published by an earlier build restores exactly as before.

<!-- CN -->
- 新增 `mstar store backup --pre-cutover --out <abs-manifest>`：为**合并态存储**生成经过校验的恢复点。它在 `<manifest>.execution.db` 发布该存储自身 `store.db` 的一份镜像，重新打开并按镜像自身字节与行数校验，其清单的 `kind` 为 `pre-cutover`。该动词证明执行代际在复制窗口内未移动，并在协作权威为 `ACTIVE`、代际发生移动或目标已占用时拒绝（`collaboration.backup-incomplete`）——只有镜像而没有清单属于中断的尝试，永远不是备份。
- `mstar store collaboration restore` 会按名称拒绝 `pre-cutover` 清单：它是操作者自己持有的合并态存储副本，不能作为协作 pair 恢复。由更早构建发布的 pair 清单仍按原样恢复。
