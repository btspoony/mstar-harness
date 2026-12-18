# Iteration lifecycle design overview

mstar 实践模式通常是：一次迭代锁定几个 spec 点（`specify + clarify`），产生多个 `plan`，每个 plan 含多个 tasks。**per-plan 生命周期有完整的闭环**（Prepare → Execute → QC → Done → **compound**）。Compound 是每个迭代 plan `Done` 后的交付尾义务——迭代行与独立 development plan 相同；iteration-close 只做 specs/ADR 提升与迭代收口。

本 skill 管理迭代 lifecycle：direction lock → autonomous execute → iteration-close → whole-chain proof → Workflow Close Out（entry 层可聚合编排，但 **不得**反向引用 entry 名；第三方 helper 仅由 entry 按需发现）：

```
Phase 1: start
     ↓
Autonomous Execute —— [per-plan lifecycle × N: … → Done → compound]
     ├─ layer publication → review-ready layer PR（layer ref）
     ├─ PR tracker：观察 CI / review，返回可执行 finding
     └─ prefix landing：可安全单独落到 `branch.target` 的连续 ready prefix
     ↓
iteration-close (specs/ADR promotion)
     ↓
whole-chain proof（每项 merge 证据 + final accepted content 在 `branch.target`）
     ↓
Workflow Close Out (Terminal write → Unregister → Projection reconciliation → Cleanup handoff)
     ↓
迭代交付完成
```

**关键定位**：

- **PR delivery 是与执行并行的职责，不是 close 之后的编号阶段**：每个 review-ready layer 在 execute 期间发布 PR；发布、push cadence、review 面、merge-ready、merge 授权与 merge 核实 → `mstar-roles/references/project-manager/pr-delivery.md`（逐 PR 适用）。
- **stack**：层级切分与 `iteration-stack/<workflow-id>/sNN` 命名、tracker、landing/propagation、compass `PR stack` 记录与整链证明 → `references/pr-stack.md`。
- **iteration-close** 在 delivery worktree 的 `delivery.head_ref` 上收口 specs/ADR 并记录交付投影候选；per-plan knowledge compound 已在各 plan `Done` 后完成；`delivered` 投影只在整链证明之后由 Workflow Close Out 的投影对齐写入。**开 layer PR ≠ 迭代交付完成，merge-ready ≠ 生命周期已关闭**。
- **Workflow Close Out** 在整链证明之后（terminal execution transition → DB root unregister → 投影对齐 → 显式 cleanup；细则 → `mstar-roles/references/project-manager/workflow-close.md`，cleanup 契约 → `mstar-branch-worktree`）。close 之后终态行可经 promotion 前置校验的 `mstar workflow cleanup` 删除——它只删 execution 行，不删 worktree / branch，与上面的物理 cleanup 互不替代。
- 一次迭代 = 一条有序 PR 链；per-plan compound 与 iteration-close 的 specs/ADR 产物随各层 PR 合入 workflow `branch.target`（ACTIVE：执行行）；final close-delta layer 仅在有非空 delta 时开。
