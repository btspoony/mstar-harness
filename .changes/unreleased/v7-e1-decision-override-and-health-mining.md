---
category: Added
packages: root, engine, commands, cli
---

- **Decision override feedback loop (`mstar audit drift --include-decisions`)**: scans `{HARNESS_DIR}/{notes,evidence}` for active (non-superseded) `owner-decisions.md` receipts without following symlinks, detects recommended-option overrides, revisions (`revise`/`request-changes`/`changes_requested`), and sanitized owner notes (redacted via `redactDiagnosticText`), and emits `decisionOverrides[]` plus `totals.decisionsScanned` for OD-4 review only when requested.
- **Read-only compass & subsystem health miner (`mstar audit health`)**: inspects `.agents/skills/{design-principles,project-goals}/SKILL.md` (symlink-refusing, reusing `resolveSyncCommitDrift` and `compassTable`), reports line budget and `## Autonomy Tiers` as non-blocking advisories, summarizes active decision overrides and `planboard.md` counts (via `@mstar-harness/engine/collaboration`), and emits zero-write `mstar planboard add "<text>" --evidence <token>` suggestions. Refuses `audit.health.compass-missing` with `mstar harness init --compass` when neither compass skill exists. Registered in `gate-registry`, `tool-profiles` (`full`), `navigation-coverage`, `bounded-resolution.manifest.json`, `object-first-command-surface.md`, and command-reference skills.

<!-- CN -->
- **Owner 决策覆盖反馈回路（`mstar audit drift --include-decisions`）**：以只读、不跟随符号链接的方式扫描 `{HARNESS_DIR}/{notes,evidence}` 下活跃（未被取代）的 `owner-decisions.md` 回执，识别偏离推荐项、修订请求（`revise`/`request-changes`/`changes_requested`）及经 `redactDiagnosticText` 脱敏的 Owner 备注，仅在显式传参时输出 `decisionOverrides[]` 与 `totals.decisionsScanned`，用于 OD-4 复盘。
- **只读指南与子系统健康度挖掘（`mstar audit health`）**：检查 `.agents/skills/{design-principles,project-goals}/SKILL.md`（拒绝符号链接，复用 `resolveSyncCommitDrift` 与 `compassTable`），将行数超限与缺失 `## Autonomy Tiers` 记为非阻断建议，汇总活跃决策覆盖与 `planboard.md` 计数（经 `@mstar-harness/engine/collaboration`），并输出零写入的 `mstar planboard add "<text>" --evidence <token>` 建议。两个指南均缺失时拒绝 `audit.health.compass-missing` 并给出 `mstar harness init --compass` 恢复指引；已同步注册至 `gate-registry`、`tool-profiles`（`full`）、`navigation-coverage`、`bounded-resolution.manifest.json`、`object-first-command-surface.md` 及命令参考技能。
