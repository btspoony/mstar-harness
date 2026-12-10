---
category: Added
packages: engine
---

- **Direct role capability packs:** added the exported declaration schema and canonical inventory — `CapabilityDeclaration`, `LoadClass`, `DelegationPolicy`, the per-role identity, shared-leaf, escalation and task-selected rows, the trigger-fact table and `ROLE_CAPABILITY_DECLARATIONS`. The machine data lives in `role-capability-inventory.ts`; `role-capability-packs.ts` re-exports the same names, so no public export moved.
- Added the loader operations over that inventory: declaration validation, one-canonical-role binding (a non-string explicit binding now refuses as `roles.binding.malformed` with the inventory recovery instead of throwing), ordered closure selection and the bounded direct unit.
- Extended the load-order lint with an exact-name `mstar-solution-options` exemption: the standalone advice contract owns no lifecycle topic, so it skips both the Load Order section and the core-first dependency check.

<!-- CN -->
- **Direct 角色能力包**：新增导出的声明 schema 与规范清单——`CapabilityDeclaration`、`LoadClass`、`DelegationPolicy`、各角色的身份、共享叶、升级与任务选择行、触发事实表及 `ROLE_CAPABILITY_DECLARATIONS`。机器数据位于 `role-capability-inventory.ts`，`role-capability-packs.ts` 原样再导出同名符号，公开导出不变。
- 新增基于该清单的加载器操作：声明校验、单规范角色绑定（非字符串显式绑定现以 `roles.binding.malformed` 拒绝并给出清单修复建议，不再抛错）、有序闭包选择与受限 Direct 单元。
- 加载顺序 lint 新增按精确名称的 `mstar-solution-options` 豁免：独立建议契约不拥有生命周期主题，因此跳过 Load Order 小节与 core-first 依赖检查。
