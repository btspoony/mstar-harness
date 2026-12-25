---
category: Changed
packages: root, engine, commands, cli
---

- Rebalanced tests across the lint/schema/authoring (`lint`, `document-schema`, `document-frontmatter`, `design-md`, `compound`, `audit-static`, `skill-authoring`, `lint-cli`), dispatch/roles/capability-pack (`dispatch`, `role-capability-packs`, `drt-startup-contract`, `roles`, `task-packs`, `review-selection`, `roles-cli`, `dispatch-cli`, `roles-corpus`), and execution/coordination (`execution-coordination`, `execution-entries`, `delivery-check`, `execution-consumers`, `run-resume`) clusters: deduplicated cross-layer matrices into their single owning layer, extracted in-file fixtures and helpers, table-drove repeated scenarios, wrapped temp directories for cleanup, and added explicit 30s-120s timeouts to consolidated subprocess tests while preserving protected CI shard paths, `tsconfig.test.json` entries, `gate-registry.ts` selectors, and `guard-facts.ts` selectors with zero production changes.

<!-- CN -->
- 完成 lint/schema/authoring（`lint`、`document-schema`、`document-frontmatter`、`design-md`、`compound`、`audit-static`、`skill-authoring`、`lint-cli`）、dispatch/roles/capability-pack（`dispatch`、`role-capability-packs`、`drt-startup-contract`、`roles`、`task-packs`、`review-selection`、`roles-cli`、`dispatch-cli`、`roles-corpus`）与 execution/coordination（`execution-coordination`、`execution-entries`、`delivery-check`、`execution-consumers`、`run-resume`）集群的测试再平衡：将跨层重复矩阵收敛至唯一归属层，提取文件内夹具与辅助函数，将重复场景表格化，统一临时目录清理，并为合并后的子进程用例补充显式 30s-120s 超时；同时原样保留受保护的 CI 分片路径、`tsconfig.test.json` 条目、`gate-registry.ts` 选择器与 `guard-facts.ts` 选择器，零生产代码改动。
