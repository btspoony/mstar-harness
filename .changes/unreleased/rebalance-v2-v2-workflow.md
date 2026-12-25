---
category: Changed
packages: root, engine, commands, cli
---

- Completed the V2 vertical test rebalance across the workflow, iteration, plan, execution-ledgers, and persist domains (28 → 22 files, 33,373 → 22,060 lines, -11,313 lines / -33.9% net, with no new twin suites and no production behavior changes).
- Consolidated overlapping cross-layer assertions onto single-owner suites: folded `execution-registration`, `workflow-adopt-terminal`, `workflow-register-refusal`, `workflow-reopen`, `workflow-register`, and `iteration-plan-path` into their owning suites; moved filesystem checks out of `packages/engine/src/domains/workflow/plan-path.test.ts` into `packages/engine/test/plan-path.test.ts`; shrank `packages/commands/test/iteration-commands.test.ts` (1,559 → 1,463 lines) and `packages/commands/test/plan.test.ts` (1,869 → 1,375 lines) below 1,500 lines; and compressed protected CI shards `packages/cli/test/execution-session.test.ts`, `packages/cli/test/workflow-close.test.ts`, and `packages/cli/test/persist.test.ts` in place while keeping every `gate-registry.ts` selector title verbatim.

<!-- CN -->
- 完成 workflow、iteration、plan、execution-ledgers 与 persist 领域的 V2 垂直测试重构（28 → 22 个文件，33,373 → 22,060 行，净减 11,313 行 / -33.9%，无新增双生套件，未修改任何生产行为）。
- 将跨层重复断言收敛至单一归属套件：将 `execution-registration`、`workflow-adopt-terminal`、`workflow-register-refusal`、`workflow-reopen`、`workflow-register` 与 `iteration-plan-path` 并入各自归属套件；将文件系统断言从 `packages/engine/src/domains/workflow/plan-path.test.ts` 迁入 `packages/engine/test/plan-path.test.ts`；将 `packages/commands/test/iteration-commands.test.ts`（1,559 → 1,463 行）与 `packages/commands/test/plan.test.ts`（1,869 → 1,375 行）压至 1,500 行以内；原地精简受保护 CI 分片 `packages/cli/test/execution-session.test.ts`、`packages/cli/test/workflow-close.test.ts` 与 `packages/cli/test/persist.test.ts`，并完整保留所有 `gate-registry.ts` 选择器标题。
