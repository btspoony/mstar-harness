---
category: Breaking
packages: root, engine, commands, cli
---

- **`@mstar-harness/engine` is subpath-only.** The root barrel (`packages/engine/src/index.ts`), the `"./src/audit"` export, and the `"main"` / `"types"` barrel pointers are gone. The package now publishes eight executable engine entrypoints — `./kernel`, `./workflow`, `./issue`, `./collaboration`, `./review-qc`, `./lint`, `./application` and `./application/issue` — plus the `./package.json` metadata export, and imports resolve from the owning subpath instead of the package root.
- **Removed the root and audit bridges.** Every temporary flat module re-export is deleted, `roles.ts` lives in `domains/lint/`, and the duplicated flat `recovery-intent` is gone. Workspace consumers in `packages/{commands,cli,dsh,omp}` and `scripts/` were migrated to the owning subpaths, and the bundled hook artifacts rebuilt.
- **The CLI registers only the command family it was invoked with.** Startup resolves the top-level token and loads just the families declaring it, from the lazy transport entry (`@mstar-harness/commands/lazy`) in a code-split build. `--help`, `schema`, an unclaimed token, and the MCP server still load the full canonical catalogue, so discovery, help and refusal text are unchanged. A built-CLI subprocess probe (`packages/cli/test/lazy-domain-loading.test.ts`) proves that `mstar issue list` does not initialize `workflow`, `review-qc`, or `lint`; no other command's isolation is claimed.
- **`lint:engine-deps` is strict repo-wide.** The staged mode and its allowlist are removed: every run rejects dependency cycles, legacy flat modules, root-barrel imports, cross-domain imports, domain-to-application imports, and unresolved internal imports. The existing `.github/workflows/ci.yml` step already invokes this strict command.

<!-- CN -->
- **`@mstar-harness/engine` 仅提供子路径导出。** 根 barrel（`packages/engine/src/index.ts`）、`"./src/audit"` 导出以及 `"main"` / `"types"` barrel 指针均已删除。包现在发布八个可执行的引擎入口——`./kernel`、`./workflow`、`./issue`、`./collaboration`、`./review-qc`、`./lint`、`./application` 与 `./application/issue`——另加 `./package.json` 元数据导出；导入请从所属子路径解析，而不是包根。
- **移除根与 audit 桥接层。** 所有临时扁平模块重导出已删除，`roles.ts` 归入 `domains/lint/`，重复的扁平 `recovery-intent` 已移除。`packages/{commands,cli,dsh,omp}` 与 `scripts/` 中的工作区消费方已迁移至所属子路径，并重新构建打包的 hook 产物。
- **CLI 只注册被调用的命令族。** 启动时解析顶层 token，仅载入声明它的命令族，数据来自代码分割构建中的懒加载传输入口（`@mstar-harness/commands/lazy`）。`--help`、`schema`、未归属的 token 与 MCP 服务仍会载入完整的规范目录，因此发现、help 与拒绝文案保持不变。内置 CLI 的子进程探针（`packages/cli/test/lazy-domain-loading.test.ts`）证明 `mstar issue list` 不会初始化 `workflow`、`review-qc` 或 `lint`；不主张其他命令的隔离。
- **`lint:engine-deps` 为全仓严格模式。** 分阶段模式及其白名单已移除：每次运行都会拒绝依赖环、遗留扁平模块、根 barrel 导入、跨领域导入、领域向应用层导入以及未解析的内部导入。现有 `.github/workflows/ci.yml` 步骤原本就调用这条严格命令。
