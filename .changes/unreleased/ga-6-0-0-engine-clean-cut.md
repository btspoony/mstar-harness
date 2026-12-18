---
category: Breaking
packages: root, engine, cli
---

- **Removed the retired `packages/judgment` package end to end** — source, tests, `docs/judgment.md`, the CLI judgment test, `mstarc` `jev_mode`/`jev_transport` parsing, the `judgment.cancelled` adapter branch, CI jobs/builds and root scripts are gone.
- **Cut runtime SQLite/store compatibility shims from the engine**: `collaboration-remote` no longer probes `pragma_table_info` or serves `normalizedFromLegacy`; v12 remote/move/migration wire shapes drop `projectMoves` and rename `repository-replace.project` to the milestone list, and executable-store snapshots refuse retired `control_worktree_path`/`legacy_metadata` members instead of normalizing them.
- **Simplified `store.db` DDL and backups**: the base schema drops the retired `legacy` authority state, `dsh_ledger_events.legacy_*` columns and the `roadmap`/`projects` projection source values, while `store-backup` counts actual execution tables instead of non-existent collaboration tables.
- **Fresh 6.0 collaboration stores use a clean v12 baseline DDL** instead of replaying the v1→v12 create-and-drop ladder; the v11→v12 upgrade path still rewrites retained outbox requests to the current event shape.
- **Added one shared `evaluateHostWriteGate` from `@mstar-harness/engine/workflow`** for the write/edit authority and coordination-document validation decision, and enforced `main_worktree_branch` from plan front matter in SDD context gating.
- **Repaired recovery texts**: status/execution-store/path-check/store-migrate guidance now points to supported `store init --discard-legacy` or the version-neutral bridge in `docs/migration-6.0.md` instead of retired `store migrate --out`/`harness_dir`/rc-pinned instructions.

<!-- CN -->
- **彻底移除已退役的 `packages/judgment`**：源码、测试、`docs/judgment.md`、CLI judgment 测试、`mstarc` 的 `jev_mode`/`jev_transport` 解析、`judgment.cancelled` 分支、CI 构建/测试任务与根脚本均已删除。
- **清理引擎运行时 SQLite/存储兼容层**：`collaboration-remote` 不再通过 `pragma_table_info` 探测旧列，也不再输出 `normalizedFromLegacy`；v12 远程/移动/迁移线契约移除 `projectMoves`，将 `repository-replace.project` 改为里程碑列表；执行态快照拒绝退役的 `control_worktree_path`/`legacy_metadata` 成员而不再静默归一化。
- **简化 `store.db` DDL 与备份计数**：基础 schema 移除退役的 `legacy` 初始 authority 状态、`dsh_ledger_events.legacy_*` 列与 `roadmap`/`projects` projection 来源值；`store-backup` 改为统计真实执行表而非不存在的协作表。
- **新 6.0 协作库直接使用干净的 v12 基线 DDL**，不再重放 v1→v12 的建删阶梯；v11→v12 升级路径仍将保留的 outbox 请求改写为当前事件形态。
- **从 `@mstar-harness/engine/workflow` 导出统一 `evaluateHostWriteGate`**，集中处理写入/编辑的 authority 与协调文档校验决策；SDD 上下文门禁要求 plan front matter 声明 `main_worktree_branch`。
- **修复恢复提示**：status/execution-store/path-check/store-migrate 的指引改为指向受支持的 `store init --discard-legacy` 或 `docs/migration-6.0.md` 的版本中立桥接流程，不再指引已退役的 `store migrate --out`/`harness_dir`/rc 固定版本。
