---
category: Breaking
packages: root, engine, commands
---

- **`orche` now has a dedicated `orchestration` Mode.** The former `direct · coordination` pack mode is removed with no alias. `orche` gains an explicit multi-PM parallel multi-worktree dispatch strategy and a goal-driven Checkpoint & Sidecar Manager (`mgr`) recommendation matrix (`final` / `sync-checkpoint` / `async-sidecar` / `external-e2e`) in `skills/orche/references/dispatch.md`; `entry-contract.md`, `entry-inventory.md`, task-pack validation and `docs/commands.md` follow the new mode.
- **Repository collaboration skills are consolidated into `mstar-collaboration`.** `mstar-project-governance`, `mstar-issue-mirror` and `mstar-remote-collaboration` merge into one skill with `references/linear-mirror.md` and `references/remote-provider.md`; the dead `migration-source-shapes.md` is deleted and the owning-skill table follows the new name.
- **Docs and skills converge on the 6.0 contracts.** Stale `store.db`-for-issues claims, hardcoded release-candidate strings, `Durable Roadmap` wording, OpenCode v1 references, provenance leaks and stale package paths are scrubbed; `mstar-host` documents the `claude` plugin surface; the retired dashboard-projects ADR is archived; specs, migration guide and command reference align with the repository-scoped model.
- **Skill budgets enforce per-file character ceilings alongside line ceilings.** `scripts/skill-budgets.ts` / `skill-budgets.manifest.json` add `maxChars` checks with Guard 9 `over-chars` reporting and tests, preventing content cramming into existing lines.

<!-- CN -->
- **`orche` 拥有独立的 `orchestration` 顶层 Mode。** 原 `direct · coordination` pack mode 无别名移除。`orche` 新增多 PM 并行多 worktree 派发策略与目标驱动的 Checkpoint & Sidecar Manager（`mgr`）推荐矩阵（`final` / `sync-checkpoint` / `async-sidecar` / `external-e2e`），落于 `skills/orche/references/dispatch.md`；`entry-contract.md`、`entry-inventory.md`、task-pack 校验与 `docs/commands.md` 同步新 Mode。
- **仓库协作技能合并为 `mstar-collaboration`。** `mstar-project-governance`、`mstar-issue-mirror` 与 `mstar-remote-collaboration` 合并为一个技能，细节归入 `references/linear-mirror.md` 与 `references/remote-provider.md`；删除无效的 `migration-source-shapes.md`，并同步 owning-skill 映射。
- **文档与技能全面对齐 6.0 契约。** 清理过时的 `store.db` 承载 issue 说法、硬编码 release candidate 字符串、`Durable Roadmap` 措辞、OpenCode v1 引用、本地溯源泄露与失效包路径；`mstar-host` 增加 `claude` 插件面说明；归档退役的 dashboard-projects ADR；同步 specs、迁移指南与命令参考至仓库级协作模型。
- **skill budgets 在行数上限之外新增逐文件字符上限。** `scripts/skill-budgets.ts` 与 `scripts/skill-budgets.manifest.json` 增加 `maxChars` 检查，并在 Guard 9 中报告 `over-chars` 且补充测试，防止把新内容硬塞进既有行。
