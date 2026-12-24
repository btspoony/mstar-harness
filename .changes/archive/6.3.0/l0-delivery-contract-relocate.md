---
category: Changed
packages: root
---

- **Added the Layer 2 `mstar-delivery` skill** for external forge/PR delivery contracts: `skills/mstar-delivery/references/pr-delivery.md` and `skills/mstar-delivery/references/pr-description.md`, registered in `mstar-harness-core` and `docs/runtime-reference.md`.
- **Relocated shared delivery contracts** out of `mstar-roles` into their owning skills: `workflow-close.md` moved to `mstar-artifacts/references/workflow-close.md`, `dispatch-and-assignment.md` moved to `mstar-dispatch-gates/references/dispatch-and-assignment.md`, and `qc-and-residuals.md` moved to `mstar-review-qc/references/qc-and-residuals.md`.
- **Clean cut with no compatibility shims:** the old `skills/mstar-roles/references/project-manager/` paths were deleted and all live references in skills, engine, commands, tests, `AGENTS.md`, and docs were migrated. Upgrade mapping: `project-manager/pr-delivery.md` -> `mstar-delivery/references/pr-delivery.md`, `project-manager/pr-description.md` -> `mstar-delivery/references/pr-description.md`, `project-manager/workflow-close.md` -> `mstar-artifacts/references/workflow-close.md`, `project-manager/dispatch-and-assignment.md` -> `mstar-dispatch-gates/references/dispatch-and-assignment.md`, and `project-manager/qc-and-residuals.md` -> `mstar-review-qc/references/qc-and-residuals.md`.

<!-- CN -->
- **新增 Layer 2 `mstar-delivery` 技能**，承载外部 forge/PR 交付契约：`skills/mstar-delivery/references/pr-delivery.md` 与 `skills/mstar-delivery/references/pr-description.md`，并在 `mstar-harness-core` 与 `docs/runtime-reference.md` 注册。
- **迁出共享交付契约**至各自归属技能：`workflow-close.md` 迁至 `mstar-artifacts/references/workflow-close.md`，`dispatch-and-assignment.md` 迁至 `mstar-dispatch-gates/references/dispatch-and-assignment.md`，`qc-and-residuals.md` 迁至 `mstar-review-qc/references/qc-and-residuals.md`。
- **彻底切换、不保留兼容层：** 删除 `skills/mstar-roles/references/project-manager/` 下的旧路径，并全量迁移 skills、engine、commands、测试、`AGENTS.md` 与 docs 中的 live 引用。升级映射：`project-manager/pr-delivery.md` -> `mstar-delivery/references/pr-delivery.md`，`project-manager/pr-description.md` -> `mstar-delivery/references/pr-description.md`，`project-manager/workflow-close.md` -> `mstar-artifacts/references/workflow-close.md`，`project-manager/dispatch-and-assignment.md` -> `mstar-dispatch-gates/references/dispatch-and-assignment.md`，`project-manager/qc-and-residuals.md` -> `mstar-review-qc/references/qc-and-residuals.md`。
