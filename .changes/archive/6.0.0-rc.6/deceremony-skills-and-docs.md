---
category: Changed
packages: root
---

- Aligned lifecycle skills, CLI reference, and runtime reference with the **Passive Workflow** Red/Yellow split: only safety/merge/store-integrity boundaries, `verify.packet-contaminated`, and `coordination.steering-unresolved` hard-refuse; QC/PM Acceptance reports, plan-quality lints, compass headers, missing checkpoints, and squashed `workflow close` soft-land as advisory `recovery.warnings[]`.
- Documented standalone no-workflow/no-plan `mstar verify` (`--goal`/`--goal-file`, lazy auto-init on `packet`/`record`) and inline `mstar roles direct --role|--request-kind` for `mgr`/`drt` Steering Memo loops.
- Added three routing evaluation cases (standalone verify with Steering Memo, Yellow soft-landing versus Red Steering Memo refusal, passive happy path), the Passive Workflow implementation ADR, and updated `docs/runtime-reference.md`.

<!-- CN -->
- 将生命周期技能、CLI 参考与运行时参考对齐 **Passive Workflow** 的 Red/Yellow 分级：仅安全/合并/存储完整性边界、`verify.packet-contaminated` 与 `coordination.steering-unresolved` 硬拒绝；本地 QC/PM Acceptance 报告、plan 质量 lint、compass 表头、缺失 checkpoints 与 squash 落地后的 `workflow close` 一律以 advisory `recovery.warnings[]` 软着陆。
- 为 `mgr`/`drt` 的 Steering Memo 闭环记录无需 workflow/plan 的独立 `mstar verify`（`--goal`/`--goal-file`，`packet`/`record` 惰性自动初始化）与内联 `mstar roles direct --role|--request-kind`。
- 新增三条路由评测用例（独立 verify 搭配 Steering Memo、Yellow 软着陆对比 Red Steering Memo 拒绝、passive 快乐路径）、Passive Workflow 实现 ADR，并更新 `docs/runtime-reference.md`。
