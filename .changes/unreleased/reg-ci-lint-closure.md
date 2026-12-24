---
category: Changed
packages: root
---

- Wired **`PR_MERGE_POLICIES`** (from `@mstar-harness/engine/workflow`) and **`MILESTONE_STATUSES`** (from `@mstar-harness/engine/kernel`) into `workflow.impl.ts` and `milestone.ts`, and projected `MILESTONE_STATUS_VALUES` into `packages/ui/src/issue-vocabulary.generated.ts` so `Milestones.tsx` stays browser-pure without hardcoded status lists.
- Migrated capability escalation targets from `role:pm` to the `pm` skill target, restricted `role:<id>` to canonical leaf roles, fixed `CAPABILITY_ASSET_RESOLUTION.role` to `<rolesDir>/references/<id>.md`, and regenerated `skills/mstar-roles/references/capability-declarations.json`.
- Removed dead `orchestration` pack grammar (`memory=relevant-only`, `taskpack.closure.memory-mode`, and `orchestration` mode check) from `packages/engine/src/domains/lint/task-packs.ts` and updated `docs/specs/architecture/task-pack-loading.md`.
- Normalized `MSTAR_SESSION_IDENTITY` to lowercase in dsh `rootSessionIdentity()`, and updated `skills/mstar-host/references/hosts/claude.md` to document `claude` in the CLI `HostId` table and its `$CLAUDE_PLUGIN_ROOT/skills/<skill>` resolution.

<!-- CN -->
- 将 **`PR_MERGE_POLICIES`**（来自 `@mstar-harness/engine/workflow`）和 **`MILESTONE_STATUSES`**（来自 `@mstar-harness/engine/kernel`）接入 `workflow.impl.ts` 和 `milestone.ts`，并在 `packages/ui/src/issue-vocabulary.generated.ts` 中投影 `MILESTONE_STATUS_VALUES`，使 `Milestones.tsx` 保持浏览器纯净并消除硬编码状态列表。
- 将能力声明的升级目标从 `role:pm` 迁移为技能目标 `pm`，限制 `role:<id>` 仅接受规范叶子角色，将 `CAPABILITY_ASSET_RESOLUTION.role` 修正为 `<rolesDir>/references/<id>.md`，并重新生成 `skills/mstar-roles/references/capability-declarations.json`。
- 从 `packages/engine/src/domains/lint/task-packs.ts` 移除废弃的 `orchestration` pack 语法（`memory=relevant-only`、`taskpack.closure.memory-mode` 与 `orchestration` 模式检查），并同步更新 `docs/specs/architecture/task-pack-loading.md`。
- 在 dsh 的 `rootSessionIdentity()` 中将 `MSTAR_SESSION_IDENTITY` 规范化为小写，并更新 `skills/mstar-host/references/hosts/claude.md` 以说明 `claude` 已纳入 CLI `HostId` 表及其 `$CLAUDE_PLUGIN_ROOT/skills/<skill>` 解析规则。
