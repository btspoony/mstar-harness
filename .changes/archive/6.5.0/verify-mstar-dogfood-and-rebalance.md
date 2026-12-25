---
category: Added
packages: root
---

- Bootstrapped the repository-local **`.agents/skills/verify-mstar/`** behavioral verification cockpit (`SKILL.md` and `features/README.md`) and added three local isolated hermetic E2E journeys in `packages/cli/test/verify-mstar-hermetic.test.ts` covering the built CLI/store/tamper-lock write gate, the `mstar lint` ratchet suite, and the `mstar view serve` loopback web workbench.
- Rebalanced the `mock.module` child-spawn test from `packages/cli/src/mcp/view-fold.test.ts` into the black-box contract integration suite `packages/cli/test/mcp-view-effects.test.ts`.
- Enabled repository **`.mstarc`** `[testing]` (`ratchet=error`, `invariant_paths=packages/engine/src/kernel/**`) and `[architecture]` (`deny_import` rules verified clean across all tracked source and test files), and converged `docs/commands.md`, `docs/runtime-reference.md`, `README.md`, and `README_CN.md` around the new `mstar verify` and `mstar lint` surfaces, three-layer evidence types, and optional `rollout_safety`.

<!-- CN -->
- 初始化仓库级本地行为验证驾驶舱 **`.agents/skills/verify-mstar/`**（`SKILL.md` 与 `features/README.md`），并在 `packages/cli/test/verify-mstar-hermetic.test.ts` 中新增 3 条本地隔离 Hermetic E2E 旅程，覆盖构建后的 CLI/SQLite store/防篡改 write-gate、`mstar lint` 棘轮套件以及 `mstar view serve` 本地回环工作台。
- 将 `packages/cli/src/mcp/view-fold.test.ts` 中基于 `mock.module` 的子进程测试迁移重构为黑盒契约集成测试 `packages/cli/test/mcp-view-effects.test.ts`。
- 在仓库 **`.mstarc`** 中启用 `[testing]`（`ratchet=error`、`invariant_paths=packages/engine/src/kernel/**`）与 `[architecture]`（在全仓源代码与测试文件上验证通过的 `deny_import` 规则），并同步收敛 `docs/commands.md`、`docs/runtime-reference.md`、`README.md` 与 `README_CN.md` 中的 `mstar verify`、`mstar lint`、三层证据类型与可选 `rollout_safety` 说明。
