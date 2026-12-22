---
category: Breaking
packages: root, engine, commands
---

- **Breaking (clean cut, no compatibility alias):** moved `batchIssues` from `@mstar-harness/engine/issue` to `@mstar-harness/engine/application/issue` so remote orchestration stays in the application layer without cross-domain imports (`lint:engine-deps`); `@mstar-harness/engine/issue` now exports `batchIssuesLocal` for pure `local`/`mirror` callers. Update direct SDK imports accordingly.

- Added **remote `issue batch` admission** over the shared `remote_outbox_batches` / `remote_outbox` ledger for both Linear and GitHub bindings: operations targeting the same issue fold into one `issue-create` or `issue-replace` intent (with deterministic `$<index>` resolution to the derived `IssueRef`), freeze as `enqueued` with `attempt_id: null` and no permit issued at admission time, dispatch one item at a time through `remote migrate-dispatch` (replay returns state only; `outbox-dispatch` refuses `reason: "batch-item"`), and settle through `remote migrate-receipt`.
- Refused cross-authority `move` inside a remote `issue batch` with `issue.scope-refused` naming the item index and single-item `mstar issue move` recovery; `local`/`mirror` transactional `issue batch` behavior is unchanged.
- Updated `docs/specs/architecture/collaboration-authority.md`, `skills/mstar-collaboration/SKILL.md`, and `skills/mstar-collaboration/references/remote-provider.md` to document remote batch admission.

<!-- CN -->
- **破坏性变更（彻底切换，无兼容别名）：** 将 `batchIssues` 从 `@mstar-harness/engine/issue` 迁移至 `@mstar-harness/engine/application/issue`，避免域间导入（`lint:engine-deps`）；`@mstar-harness/engine/issue` 现导出 `batchIssuesLocal` 供纯 `local`/`mirror` 调用方使用。请同步更新直接 SDK 导入。
- 新增基于共享 `remote_outbox_batches` / `remote_outbox` 账本的**远程 `issue batch` 准入**（同时支持 Linear 与 GitHub 绑定）：指向同一 issue 的操作按清单顺序折叠为一条 `issue-create` 或 `issue-replace` intent（`$<index>` 确定性解析为派生 `IssueRef`），准入时以 `enqueued`（`attempt_id: null`）冻结且不发放 permit；通过 `remote migrate-dispatch` 逐项派发（重放仅返回状态；`outbox-dispatch` 以 `reason: "batch-item"` 拒绝），通过 `remote migrate-receipt` 统一结算。
- 远程 `issue batch` 中的跨权威 `move` 以 `issue.scope-refused` 明确拒绝，指明条目索引并给出单条 `mstar issue move` 恢复指引；`local`/`mirror` 模式的单事务 `issue batch` 行为保持不变。
- 同步更新 `docs/specs/architecture/collaboration-authority.md`、`skills/mstar-collaboration/SKILL.md` 和 `skills/mstar-collaboration/references/remote-provider.md`。
