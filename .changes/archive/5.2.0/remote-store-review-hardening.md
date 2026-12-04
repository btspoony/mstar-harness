---
category: Fixed
packages: engine
---

- **Remote project reads**: a bound project whose observation omits portable catalog identity now opens in project-scoped dashboards through the same binding-id fallback used by list reads; out-of-scope projects still refuse.
- **Legacy retirement recovery**: an interrupted cross-filesystem retirement now verifies and removes the source before recording the row `moved`; a source that still cannot be removed leaves the store staged with the actionable refusal.

- **Legacy reservation recovery**: `store composite-abandon` can release a prepared reservation on a below-current active local lane without advancing that lane, so the release no longer deadlocks the `store upgrade` it unblocks.

<!-- CN -->
- **Remote 项目读取**：绑定项目的 observation 未携带 portable catalog 身份时，项目维度 dashboard 现在使用与列表读取一致的 binding-id 回退；范围外项目仍拒绝。
- **Legacy retirement 恢复**：跨文件系统 retirement 中断后，恢复流程先验证并删除源文件，再把 row 记为 `moved`；源文件仍无法删除时 store 保持 staged，并返回可操作的拒绝。
- **Legacy reservation 恢复**：`store composite-abandon` 可在低于当前 schema 的 active local lane 上释放 prepared reservation，无需先升级该 lane，因此不再与 `store upgrade` 形成死锁。
