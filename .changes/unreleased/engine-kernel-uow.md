---
category: Changed
packages: root, engine
---

- Added `lint:engine-deps` (`scripts/lint-engine-deps.ts` and unit tests) to enforce acyclic dependencies inside `packages/engine/src/kernel/**`, check staged cross-layer rules across `packages/engine/src/**`, and audit root barrel imports.
- Extracted pure contracts, path/configuration resolution, document schema/frontmatter helpers, identity/coordination primitives, redaction, and git probes into `packages/engine/src/kernel/` while preserving top-level `packages/engine/src/` barrel compatibility.
- Extracted kernel SQLite persistence (`store-db`, `store-backup`, `attestation`, `activation-provisioning`, `collaboration-store`, `collaboration-identity`) and added the `UnitOfWork` port (`packages/engine/src/kernel/uow.ts`) unifying execution, collaboration, and remote-cache SQLite lanes.
- Broke cross-authority and storage-domain dependency cycles via `packages/engine/src/authority-route.ts`, `packages/engine/src/issue-core.ts`, and `packages/engine/src/milestone-store-core.ts`.

<!-- CN -->
- 新增 `lint:engine-deps`（`scripts/lint-engine-deps.ts` 及单元测试），用于强制检查 `packages/engine/src/kernel/**` 的无环依赖约束、校验 `packages/engine/src/**` 的分阶段跨层规则并审计根导出引用。
- 将纯契约类型、路径与配置解析、文档 schema 与 frontmatter 工具、身份与协调原语、脱敏及 git 探测抽取至 `packages/engine/src/kernel/`，同时保持顶层 `packages/engine/src/` 兼容重导出。
- 抽取内核 SQLite 持久化模块（`store-db`、`store-backup`、`attestation`、`activation-provisioning`、`collaboration-store`、`collaboration-identity`），并新增统一执行、协作与远端缓存 SQLite 事务通道的 `UnitOfWork` 端口（`packages/engine/src/kernel/uow.ts`）。
- 通过 `packages/engine/src/authority-route.ts`、`packages/engine/src/issue-core.ts` 与 `packages/engine/src/milestone-store-core.ts` 消除跨权威与存储域之间的循环依赖。
