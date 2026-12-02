---
category: Changed
packages: root, engine, commands
---

- Added an optional **`Build` column** to the compass `## PR stack` layer record: a row naming a real layer PR must declare `pass (<command>)`, and the completing plan is refused with `coordination.layer-build-unproven` while an earlier `Done` plan's layer has no passing declaration.
- **Landing is now a conditional obligation**: a layer whose prerequisite is met is due from its accountable plan's completion checkpoint onward; merge-ready and authorization are defined by `pr-delivery.md`, not restated here.
- Added a **retraction record** (`Superseded by <PR or layer ref>` in the layer's row) for a published layer folded into an adjacent one.
- Added an optional **`Compile cluster`** field to the plan template, plus a self-review item that keeps cluster members in one publication layer.
- Updated `skills/mstar-iteration/references/pr-stack.md`, `skills/mstar-iteration/references/phase-2-worktree-lease.md`, `skills/mstar-iteration/references/iteration-compass-template.md` and `skills/mstar-artifacts/templates/plan.main.md`.

<!-- CN -->
- compass `## PR stack` 层记录新增可选 **`Build` 列**：真实 layer PR 的行必须声明 `pass (<command>)`，更早 `Done` plan 的层缺少通过声明时，当前 `plan complete` 以 `coordination.layer-build-unproven` 拒绝。
- **落地改为条件义务**：前置条件已满足的层从所属 plan 的完成检查点起即为到期义务；merge-ready 与授权由 `pr-delivery.md` 定义，此处不复述。
- 新增**撤回记录**（层行内 `Superseded by <PR or layer ref>`），用于已发布层被并入相邻层的情形。
- 计划模板新增可选 **`Compile cluster`** 字段，并在自审清单中要求同一 cluster 的任务不拆进不同发布层。
- 更新 `skills/mstar-iteration/references/pr-stack.md`、`skills/mstar-iteration/references/phase-2-worktree-lease.md`、`skills/mstar-iteration/references/iteration-compass-template.md` 与 `skills/mstar-artifacts/templates/plan.main.md`。
