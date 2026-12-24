---
category: Changed
packages: root
---

- Added an **Identity and entry vocabulary** glossary to `CONCEPTS.md` defining `identity`, `leaf role`, `seat`, `coordinator`, `delegating identity` (`DELEGATING_IDENTITIES`, replacing retired `LEAD_IDENTITIES`), `Layer 0 / 2 / 3` (no Layer 1), `drt`, `pm-iteration`, `pm+orche` (caller identity only, not a wire actor), `orchestrator` (OpenCode primary overlay alias, removed from `ALL_ROLES`), `Blocked` returning to `dispatcher`, and `plan-scoped issues`, alongside a retired-terms table.
- Unified **entry and terminology phrasing** across docs, specs, and rules: `pm-iteration` is described as an entry selecting the `pm` identity (not a separate identity), `mgr` as the non-delivery orchestration lead (removing `middle-layer lead` / `middle-lead`), `entry-inventory` `Closure` values for Layer 0 thin entries as `layer0`, `Blocked` return target as `dispatcher`, and plan-bound issues as `plan-scoped issues`.
- Documented **per-host default entries and session identity declarations** in `INSTALL.md` (`OpenCode` and `Kimi Code` default to `orche`, `dsh` root sessions default to `pm`, other supported hosts have no auto-load; `MSTAR_SESSION_IDENTITY`, `dsh` `Config.dispatchBinding`, and `pm+orche` composite caller identity for non-`orche` environments, citing `mstar-dispatch-gates` as SSOT) and clarified Cursor fallback routing in `rules/mstar-entry.mdc` (`orche` for multi-session/cross-session goals, `pm` / `pm-iteration` for single-plan/iteration delivery).
- Removed **hardcoded host, skill, command, and slash-entry counts** from `README.md`, `README_CN.md`, `docs/runtime-reference.md`, and `docs/migration-6.0.md`, paired with Guard 22 terminology lint and decrease-only skill budget tightening.

<!-- CN -->
- 在 `CONCEPTS.md` 新增**身份与入口术语表（Identity and entry vocabulary）**，明确 `identity`、`leaf role`、`seat`、`coordinator`、`delegating identity`（`DELEGATING_IDENTITIES`，替代已退役的 `LEAD_IDENTITIES`）、`Layer 0 / 2 / 3`（无 Layer 1）、`drt`、`pm-iteration`、`pm+orche`（仅作 caller identity，非 wire actor）、`orchestrator`（OpenCode primary overlay 别名，已从 `ALL_ROLES` 移除）、`Blocked` 返回 `dispatcher` 以及 `plan-scoped issues`，并附退役术语对照表。
- 统一文档、规范与规则中的**入口与术语表述**：明确 `pm-iteration` 是选择 `pm` 身份的入口（非独立身份），`mgr` 为非交付编排 lead（移除 `middle-layer lead` / `middle-lead`），`entry-inventory` 中 Layer 0 薄入口的 `Closure` 值改为 `layer0`，`Blocked` 返回目标统一为 `dispatcher`，计划关联 issue 统一为 `plan-scoped issues`。
- 在 `INSTALL.md` 补充**各宿主默认入口与会话身份声明说明**（`OpenCode` 与 `Kimi Code` 默认 `orche`，`dsh` 根会话默认 `pm`，其余已支持宿主无自动加载；`MSTAR_SESSION_IDENTITY`、`dsh` `Config.dispatchBinding` 与非 `orche` 环境下的 `pm+orche` 复合 caller identity，以 `mstar-dispatch-gates` 为唯一权威），并在 `rules/mstar-entry.mdc` 明确 Cursor 回退路由（多会话/跨会话目标进入 `orche`，单计划/迭代交付进入 `pm` / `pm-iteration`）。
- 移除 `README.md`、`README_CN.md`、`docs/runtime-reference.md` 与 `docs/migration-6.0.md` 中的**硬编码宿主、技能、命令与斜杠入口数量**，并配套 Guard 22 术语 lint 与只降不升的 skill 预算收紧。
