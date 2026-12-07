---
category: Breaking
packages: root, engine, commands, cli
---

- **`@mstar-harness/engine` is subpath-only.** The root barrel (`packages/engine/src/index.ts`), the `"./src/audit"` export, and the `"main"` / `"types"` barrel pointers are gone; the package now publishes exactly `./kernel`, `./workflow`, `./issue`, `./collaboration`, `./review-qc`, `./lint`, `./application` and `./application/issue`. Import from the owning subpath instead of the package root.
- **Removed the root and audit bridges.** Every temporary flat module re-export is deleted, `roles.ts` lives in `domains/lint/`, and the duplicated flat `recovery-intent` is gone. Workspace consumers in `packages/{commands,cli,dsh,omp}` and `scripts/` were migrated to the owning subpaths, and the bundled hook artifacts rebuilt.
- **CLI/MCP command families load lazily.** Registration keeps the synchronous discovery/schema/help contract but imports only the invoked family's engine domain at execution time, with `@mstar-harness/commands/lazy` and a separate lazy build entry. A built-CLI subprocess probe (`packages/cli/test/lazy-domain-loading.test.ts`) proves `mstar issue list` does not initialize `workflow`, `review-qc`, or `lint`.
- **`lint:engine-deps` is strict repo-wide.** The staged mode and its allowlist are removed: every run rejects dependency cycles, legacy flat modules, root-barrel imports, cross-domain imports, domain-to-application imports, and unresolved internal imports. The existing `.github/workflows/ci.yml` step already invokes this strict command.

<!-- CN -->
- **`@mstar-harness/engine` 仅提供子路径导出。** 根 barrel（`packages/engine/src/index.ts`）、`"./src/audit"` 导出以及 `"main"` / `"types"` barrel 指针均已删除；包现在只发布 `./kernel`、`./workflow`、`./issue`、`./collaboration`、`./review-qc`、`./lint`、`./application` 与 `./application/issue`。请从所属子路径导入，而不是包根。
- **移除根与 audit 桥接层。** 所有临时扁平模块重导出已删除，`roles.ts` 归入 `domains/lint/`，重复的扁平 `recovery-intent` 已移除。`packages/{commands,cli,dsh,omp}` 与 `scripts/` 中的工作区消费方已迁移至所属子路径，并重新构建打包的 hook 产物。
- **CLI/MCP 命令族按需懒加载。** 注册保持同步的发现、schema 与 help 契约，但仅在执行时导入被调用命令族所需的引擎领域，并通过 `@mstar-harness/commands/lazy` 与独立的懒加载构建入口实现。内置 CLI 的子进程探针（`packages/cli/test/lazy-domain-loading.test.ts`）证明 `mstar issue list` 不会初始化 `workflow`、`review-qc` 或 `lint`。
- **`lint:engine-deps` 为全仓严格模式。** 分阶段模式及其白名单已移除：每次运行都会拒绝依赖环、遗留扁平模块、根 barrel 导入、跨领域导入、领域向应用层导入以及未解析的内部导入。现有 `.github/workflows/ci.yml` 步骤原本就调用这条严格命令。
