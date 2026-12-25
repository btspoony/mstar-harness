---
category: Added
packages: root, engine, commands
---

- Added optional **`rollout_safety`** plan frontmatter (`feature-flagged`, `reversible-migration`, `irreversible-contract`) in `packages/engine` (`document-schema.ts`, `plan-quality.ts`) tying rollout reversibility to verification obligations.
- Replaced generic `test` with the explicit three-tier **`Evidence type`** enum (`hermetic-e2e | contract-integration | invariant-unit | trace | screenshot/video | manual checklist`) in plan quality gates and runtime guidance (clean cut, no alias).
- Inverted the default testing pyramid to black-box `contract-integration` and local `hermetic-e2e` (zero-mock pure-core `invariant-unit` exception), recorded in `docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md`, `AGENTS.md`, and affected runtime skills (using existing opt-in `.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS` tamper-lock today; automated `lock-tests`/`unlock-tests` CLI verbs and CI diff-gate are planned follow-up work).
- Added the **`/codebase-test-rebalance`** bounded writable direct task pack (`commands/codebase-test-rebalance.md`, `skills/mstar-coding-behavior/references/command-entries/codebase-test-rebalance.md`, `skills/mstar-coding-behavior/references/direct/test-rebalance.md`) with five disposition paths, five hard guardrails, registrations in `entry-inventory.md`, `mstar-man`, `PROJECT_COMMAND_NAMES`, task-pack specs, skill budgets, and 4 routing eval cases.

<!-- CN -->
- 在 `packages/engine`（`document-schema.ts`、`plan-quality.ts`）新增可选计划 frontmatter 字段 **`rollout_safety`**（`feature-flagged`、`reversible-migration`、`irreversible-contract`），将回滚成本与最低验证义务关联。
- 将计划质量门禁与运行时规范中的通用 **`Evidence type`** 标签 `test` 干净替换为显式三层枚举（`hermetic-e2e | contract-integration | invariant-unit | trace | screenshot/video | manual checklist`），不保留别名。
- 倒置默认测试金字塔为黑盒 `contract-integration` 与本地 `hermetic-e2e`（零 mock 纯核心 `invariant-unit` 作为显式例外），并记录于 `docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md`、`AGENTS.md` 与相关运行时 skills（现行使用 opt-in `.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS` 防篡改锁；自动化 `lock-tests`/`unlock-tests` CLI 与 CI diff-gate 为后续规划项）。
- 新增 **`/codebase-test-rebalance`** 受限可写直达任务包（`commands/codebase-test-rebalance.md`、`skills/mstar-coding-behavior/references/command-entries/codebase-test-rebalance.md`、`skills/mstar-coding-behavior/references/direct/test-rebalance.md`），含五条处置路径与五条硬护栏，并同步注册到 `entry-inventory.md`、`mstar-man`、`PROJECT_COMMAND_NAMES`、task-pack 规范、skill 预算清单及 4 条路由回归用例。
