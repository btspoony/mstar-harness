---
category: Changed
packages: root
---

- Added **heuristic `Verification Topology` defaults** (adjusted on risk) and **single-session `sync-checkpoint` fallback** across `mstar-wish`, `orche`, `mstar-phase-gates`, `mstar-prepare`, and `mstar-roles` (keeping disjoint `task-packs.ts` closure tokens while directing `wish`/`handoff` to load `orche/references/dispatch.md`).
- Introduced the **two-stage `plan(locked) -> mgr` activation handshake** (`awaiting-lock` startup in `mgr`) and wired ergonomic `mstar verify init|packet|record|resolve-memo|status` (MCP `mstar_verify`, non-seat; optional `--report`/`--cp-sha` on `record`, borderline packet warnings, forgiving disk-only/auto-bind `resolve-memo`, soft-lint `status`), `plan prepare` advisory `code: "verification.cadence-active"`, and soft-landing `plan done` behavior (`recovery.warnings` `code: "verification.incomplete"`; focused hard refusal only for `coordination.steering-unresolved`).
- Removed retired `"adds no engine/CLI command"` claims from `mstar-verification/references/shared/async-sidecar.md`, added 6 routing-eval cases, updated `docs/runtime-reference.md` (`85` runtime MCP ids), and recorded ADR `docs/adr/implemented/process/2026-12-20-verification-runtime-and-orche-activation.md`.

<!-- CN -->
- 在 `mstar-wish`、`orche`、`mstar-phase-gates`、`mstar-prepare` 与 `mstar-roles` 中新增**启发式 `Verification Topology` 默认建议**（按风险调整）与**单会话 `sync-checkpoint` 降级路径**（保持 `task-packs.ts` 不相交 closure token，同时在 `wish`/`handoff` 中明确指引加载 `orche/references/dispatch.md`）。
- 引入 **两阶段 `plan(locked) -> mgr` 激活握手**（`mgr` 支持 `awaiting-lock` 启动），并在验证、SDD、迭代、角色与 CLI 技能中接入轻量易用的 `mstar verify init|packet|record|resolve-memo|status`（MCP `mstar_verify`，非 seat；`record` 支持省略 `--report`/`--cp-sha`，`packet` 对边界信号仅告警，`resolve-memo` 兼容仅磁盘 memo 并自动绑定最新恢复尝试，`status` 为软 lint）、`plan prepare` 提示 `code: "verification.cadence-active"` 以及软着陆 `plan done` 契约（未完成验证走 `recovery.warnings` `code: "verification.incomplete"`；仅未处置 Steering Memo 触发硬拒绝 `coordination.steering-unresolved`）。
- 清除 `mstar-verification/references/shared/async-sidecar.md` 中过时的 `"adds no engine/CLI command"` 声明，补充 6 条 routing-eval 用例，更新 `docs/runtime-reference.md`（runtime MCP id 数更新为 `85`），并新增 ADR `docs/adr/implemented/process/2026-12-20-verification-runtime-and-orche-activation.md`。
