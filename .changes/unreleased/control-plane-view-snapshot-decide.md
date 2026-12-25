---
category: Added
packages: root, engine, commands, cli
---

- Added **enriched `view list` bundle summaries** (`deeplinkPath`, `primaryFile`, `latestCheckpoint`, `latestVerdict`, `openMemoCount`, `updatedAt`) computed without `store.db` and deduplicated across verification memo manifests and steering files.
- Added **CLI-only `mstar-harness view decide`** to append one Owner decision receipt directly to a `notes` or `evidence` bundle's `owner-decisions.md` using exact `bundleId`/`relPath` matching (omitted from MCP `mstar_view`; explicit `action: "decide"` refuses with `view.decide.cli-only`).
- Added **read-only `mstar-harness status snapshot`** (`--harness`, `--root`, `--pending`) combining bounded active execution workflows (gracefully degrading when `store.db` is missing, staged, or unreadable) with `store.db`-free review bundles and pending owner decisions, omitting terminal history, tokens, and session ids.

<!-- CN -->
- 为 **`view list` 新增增强摘要字段**（`deeplinkPath`、`primaryFile`、`latestCheckpoint`、`latestVerdict`、`openMemoCount`、`updatedAt`），无需读取 `store.db` 并对验证备忘录清单与 steering 文件去重计数。
- 新增**仅限 CLI 的 `mstar-harness view decide`**，通过精确 `bundleId`/`relPath` 匹配直接向 `notes` 或 `evidence` 审查包的 `owner-decisions.md` 追加一条 Owner 决策回执（不暴露于 MCP `mstar_view`；显式调用 `action: "decide"` 返回 `view.decide.cli-only` 拒绝）。
- 新增**只读 `mstar-harness status snapshot`**（`--harness`、`--root`、`--pending`），单次返回有界的活跃执行工作流视图（`store.db` 缺失、暂存或不可读时优雅降级）与无需 `store.db` 的审查包及待决决策列表，不包含终态历史、令牌与会话 ID。
