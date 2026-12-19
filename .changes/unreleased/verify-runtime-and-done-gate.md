---
category: Added
packages: root, engine, commands
---

- Added the filesystem-backed **verification runtime** (`verify init`, `packet`, `record`, `resolve-memo`, `status`, MCP tool `mstar_verify`) under `<harness>/evidence/<workflow-id>/` with blind-packet contamination checks, immutable attempt logs, automatic Steering Memos, and non-seat leaf accessibility.
- Added the `plan.done` **verification cadence gate** emitting `coordination.verification-incomplete` and `coordination.steering-unresolved` with explicit `mstar verify` recovery instructions.

<!-- CN -->
- 新增基于文件系统的**验证运行时**（`verify init`、`packet`、`record`、`resolve-memo`、`status`，MCP 工具 `mstar_verify`），证据落在 `<harness>/evidence/<workflow-id>/` 下，支持盲包污染检查、不可变验证记录、自动 Steering Memo 与非席位叶节点可达。
- 在 `plan.done` 新增**验证节奏门禁**，未满足时返回 `coordination.verification-incomplete` 或 `coordination.steering-unresolved` 并附带明确的 `mstar verify` 恢复命令。
