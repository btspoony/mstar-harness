---
category: Added
packages: root, engine, commands
---

- Added the filesystem-backed **verification runtime** (`verify init`, `packet`, `record`, `resolve-memo`, `status`, MCP tool `mstar_verify`) under `<harness>/evidence/<workflow-id>/` with minimal required flags, smart defaults (auto-resolved plan path, Git HEAD SHA, inline `--observation-text`, optional `--report` with `--summary`), split hard-leak vs soft-lint contamination checks, immutable attempt logs, automatic Steering Memos, soft-landing ad-hoc initialization, and non-seat leaf accessibility.
- Added the `plan.done` **Steering Memo gate** refusing only open memos via `coordination.steering-unresolved` while soft-landing incomplete verification cadence gaps as structured `recovery.warnings` (`verification.incomplete`), and added an advisory `verification.cadence-active` warning on `plan.prepare` for `sync-checkpoint` and `async-sidecar` plans.

<!-- CN -->
- 新增基于文件系统的**验证运行时**（`verify init`、`packet`、`record`、`resolve-memo`、`status`，MCP 工具 `mstar_verify`），证据落在 `<harness>/evidence/<workflow-id>/` 下；提供最小必填参数与智能默认值（自动解析计划路径、Git HEAD SHA、内联 `--observation-text`、可选 `--report` 与 `--summary`），将污染检测拆分为硬拒绝与软告警，支持不可变验证记录、自动 Steering Memo、ad-hoc 软着陆初始化与非席位叶节点可达。
- 在 `plan.done` 新增 **Steering Memo 门禁**：仅在存在未关闭 Memo 时以 `coordination.steering-unresolved` 拒绝，未完成的验证节奏缺口以结构化 `recovery.warnings`（`verification.incomplete`）软着陆；并在 `plan.prepare` 对声明 `sync-checkpoint` 或 `async-sidecar` 的计划返回 `verification.cadence-active` 提示告警。
