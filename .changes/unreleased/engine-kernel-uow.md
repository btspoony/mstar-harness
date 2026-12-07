---
category: Changed
packages: root, engine
---

- **Added `lint:engine-deps`** (`scripts/lint-engine-deps.ts` and unit tests) to enforce acyclic dependencies inside `packages/engine/src/kernel/**`, check staged cross-layer rules across `packages/engine/src/**`, and audit root barrel imports.
- **Extracted kernel foundations** (`packages/engine/src/kernel/`) for pure contracts, path/configuration resolution, document schema/frontmatter helpers, identity/coordination primitives, redaction, and git probes while preserving top-level `packages/engine/src/` barrel compatibility.
- **Extracted kernel SQLite persistence and `UnitOfWork`** (`packages/engine/src/kernel/{store-db,store-backup,attestation,activation-provisioning,collaboration-store,collaboration-identity,uow}.ts`) unifying execution, collaboration, and remote-cache SQLite lanes.
- **Broke dependency cycles** across authority and storage domains via `packages/engine/src/application/authority-route.ts`, `packages/engine/src/domains/issue/issue.ts`, and `packages/engine/src/domains/issue/milestone-store.ts`.

<!-- CN -->
- **新增 `lint:engine-deps`**（`scripts/lint-engine-deps.ts` 及单元测试），用于强制检查 `packages/engine/src/kernel/**` 的无环依赖约束、校验 `packages/engine/src/**` 的分阶段跨层规则并审计根导出引用。
- **抽取内核基础模块**（`packages/engine/src/kernel/`），涵盖纯契约类型、路径与配置解析、文档 schema 与 frontmatter 工具、身份与协调原语、脱敏及 git 探测，同时保持顶层 `packages/engine/src/` 兼容重导出。
- **抽取内核 SQLite 持久化与 `UnitOfWork` 端口**（`packages/engine/src/kernel/{store-db,store-backup,attestation,activation-provisioning,collaboration-store,collaboration-identity,uow}.ts`），统一执行、协作与远端缓存 SQLite 事务通道。
- **消除跨权威与存储域循环依赖**，通过 `packages/engine/src/application/authority-route.ts`、`packages/engine/src/domains/issue/issue.ts` 与 `packages/engine/src/domains/issue/milestone-store.ts` 解耦边界。
