---
category: Added
packages: root,cli,commands
---

- Added the object-first **review process** entries: `review run`, `review prepare`, `review size`, `review seat-prompt`, `review budget`, `review tally`, `review report-path` and `review verify`. `review run` creates or consumes one run record and prepares pr/branch materials once; it never posts, merges or waits for a model.
- Added **`pr review post`** as the explicit publication of an already prepared review on the PR object; `pr merge-gate` stays the read-only thread check. Both families publish their actions on the existing `mstar_review` and `mstar_pr` tools, with per-action schemas that refuse a sibling action's field.
- `pr review post` keeps one publication identity per payload: a completed post answers a replay without a second forge review, and an unknown outcome is reconciled against the forge before anything is resent.
- `review run` proves its record destination before preparing materials, refuses fields of an unselected mode, records the resolved comparison range so `review size` classifies the same snapshot, and re-derives run root/date from the run directory for older records. `review prepare`'s default destination is free even while a previous detached worktree is retained.
- **`mstar_store` publishes one CLI-only action per store command**: all 27 store-level commands — the base lifecycle operations plus the collaboration and remote-outbox verbs — each refuse by name (`<id>.cli-only`) with the command's own shell route, instead of the family disappearing from MCP. The transport eligibility is an explicit per-command declaration, so a rename or a new store command cannot silently change it. Collaboration semantics are unchanged.
- The current `pr-review.*` commands stay callable until the separate cutover; no alias or shim is introduced.

<!-- CN -->
- 新增对象优先的**评审流程**入口：`review run`、`review prepare`、`review size`、`review seat-prompt`、`review budget`、`review tally`、`review report-path` 与 `review verify`。`review run` 只会创建或复用一份 run 记录，pr/branch 材料只准备一次；它从不发布、合并或等待模型。
- 新增 **`pr review post`**：在 PR 对象上显式发布已准备好的评审；`pr merge-gate` 仍是只读的线程检查。两个族都在既有的 `mstar_review`、`mstar_pr` 工具上发布动作，按动作收窄的 schema 会拒绝兄弟动作的字段。
- `pr review post` 按载荷保持同一个发布身份：已完成的发布在重放时直接从回执返回，不再产生第二条评审；未知结果会在重发前先向 forge 对账。
- `review run` 在准备材料之前先证明记录目录可写，拒绝未选中模式的字段，记录**已解析**的比较区间使 `review size` 分类同一快照，并能从 run 目录为旧记录重新推导根目录与日期；`review prepare` 的默认目标在上一个 detached worktree 保留时仍可选到空闲路径。
- **`mstar_store` 为每个 store 命令发布一个 CLI-only 动作**：`store.*` 基础操作与 collaboration、remote-outbox 各动词都以具名拒绝（`<id>.cli-only`）返回该命令自身的 shell 调用，不再让整个家族从 MCP 消失。传输资格是逐命令的显式声明，重命名或新增 store 命令都不会悄悄改变它。协作语义未变。
- 现行 `pr-review.*` 命令在独立切换前保持可调用；不引入别名或兼容层。
