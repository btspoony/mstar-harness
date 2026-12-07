---
category: Changed
packages: root, engine, dsh
---

- **Partitioned `@mstar-harness/engine` into five domain layers and an application layer** (`packages/engine/src/domains/{workflow,issue,collaboration,review-qc,lint}/` and `packages/engine/src/application/`), keeping top-level `packages/engine/src/` barrel compatibility shims.
- **Published 8 subpath exports and split `dist` build** (`./kernel`, `./workflow`, `./issue`, `./collaboration`, `./review-qc`, `./lint`, `./application`, `./application/issue`) in `packages/engine/package.json` via `Bun.build({ splitting: true })` with an `import.meta.url`-free initialization probe across all built entrypoints (`packages/engine/scripts/build.ts`) and runtime domain-isolation verification (`packages/engine/test/domain-isolation.test.ts`).
- **Migrated non-reserved workspace consumers to engine domain subpaths** across `packages/{dsh,judgment,omp,opencode,opencode-v2,ui}`, `hooks/`, and `scripts/`, and rebuilt bundled hook artifacts (`hooks/mstar-write-gate.mjs`, `hooks/session-context.mjs`).
- **Raised the `@mstar-harness/dsh` engine peer range to `^5.4.2`** (`packages/dsh/package.json`), the first release line that can carry the domain subpath exports the plugin now imports.
- **Tightened `lint:engine-deps`** (`scripts/lint-engine-deps.ts` and `scripts/lint-engine-deps.test.ts`) to forbid cross-domain imports, domain-to-application/legacy imports, application-to-legacy imports, root-barrel imports from non-reserved consumers, and unresolved internal engine imports.

<!-- CN -->
- **将 `@mstar-harness/engine` 划分为五个领域层与应用层**（`packages/engine/src/domains/{workflow,issue,collaboration,review-qc,lint}/` 与 `packages/engine/src/application/`），同时保留顶层 `packages/engine/src/` 兼容重导出。
- **发布 8 个子路径导出与分块 `dist` 构建**（`./kernel`、`./workflow`、`./issue`、`./collaboration`、`./review-qc`、`./lint`、`./application`、`./application/issue`），在 `packages/engine/package.json` 中声明并通过 `Bun.build({ splitting: true })` 构建，对全部入口执行无 `import.meta.url` 初始化探测（`packages/engine/scripts/build.ts`）及运行时域隔离验证（`packages/engine/test/domain-isolation.test.ts`）。
- **将非保留工作区消费方迁移至引擎领域子路径**，覆盖 `packages/{dsh,judgment,omp,opencode,opencode-v2,ui}`、`hooks/` 与 `scripts/`，并重新构建了 hook 打包产物（`hooks/mstar-write-gate.mjs`、`hooks/session-context.mjs`）。
- **将 `@mstar-harness/dsh` 的引擎 peer 范围提升至 `^5.4.2`**（`packages/dsh/package.json`），这是首个可携带该插件现已导入的领域子路径导出的发布线。
- **收紧 `lint:engine-deps`**（`scripts/lint-engine-deps.ts` 与 `scripts/lint-engine-deps.test.ts`），禁止跨领域导入、领域向应用层或旧层导入、应用层向旧层导入、非保留消费方使用根 barrel 导入，以及未解析的引擎内部导入。
