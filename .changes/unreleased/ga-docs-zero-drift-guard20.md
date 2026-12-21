---
category: Changed
packages: root
---

- **Added Guard 20 for user-facing documentation:** `scripts/drift-lint.ts` now validates `mstar` / `mstar-harness` / `npx @mstar-harness/cli` CLI citations and `mstar_*` MCP names in the root and package READMEs, `INSTALL.md`, `CONCEPTS.md`, `docs/commands.md`, `docs/runtime-reference.md`, and `docs/reusable-lint-workflow.md` against the live command catalogue and tool profiles, while excluding the `INSTALL.md` 5-series retired-command table, migration docs, archived/rejected ADRs, and changelogs.
- **Corrected 5.0 documentation drift for 6.0:** Aligned `INSTALL.md`, `README.md`/`README_CN.md`, `CONCEPTS.md`, `docs/commands.md`, `docs/runtime-reference.md`, `docs/reusable-lint-workflow.md`, and the `packages/dsh` README pair on retired Codex shells, dual-wave QC, the maintenance tool profile, `host plugin`, `harness report`, repository-scoped collaboration, Qoder's four hooks, the 3-tab collaboration-only panel, live command ids, `@v6` reusable lint examples, and refreshed README pairing hashes.

<!-- CN -->
- **面向用户文档新增 Guard 20：** `scripts/drift-lint.ts` 现校验根与包 README、`INSTALL.md`、`CONCEPTS.md`、`docs/commands.md`、`docs/runtime-reference.md` 与 `docs/reusable-lint-workflow.md` 中的 `mstar` / `mstar-harness` / `npx @mstar-harness/cli` CLI 引用和 `mstar_*` MCP 名称，对照实时命令目录与工具配置，同时排除 `INSTALL.md` 的 5-series 退役命令表、迁移文档、归档/已否决 ADR 与 changelog。
- **修正 5.0 文档漂移以对齐 6.0：** 同步 `INSTALL.md`、`README.md`/`README_CN.md`、`CONCEPTS.md`、`docs/commands.md`、`docs/runtime-reference.md`、`docs/reusable-lint-workflow.md` 与 `packages/dsh` README 对：已退役 Codex 壳层、双席 QC、maintenance 工具配置、`host plugin`、`harness report`、仓库级协作、Qoder 四个 hook、3 页签纯协作面板、实时命令 id、`@v6` 可复用 lint 示例与刷新后的 README 配对哈希。
