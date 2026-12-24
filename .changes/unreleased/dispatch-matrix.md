---
category: Breaking
packages: root, cli, opencode-v2, engine, commands, dsh, omp
---

- **Breaking export rename (clean cut, no alias):** `@mstar-harness/engine/kernel` renames `LEAD_IDENTITIES` to `DELEGATING_IDENTITIES` with no compatibility alias. Upgrade: replace imports of `LEAD_IDENTITIES` with `DELEGATING_IDENTITIES` and consult `DISPATCH_MATRIX` for allowed dispatch targets.
- **Executable `DISPATCH_MATRIX` and `pm+orche` dispatch caller identity:** dispatch authorization is now driven by the shared `DISPATCH_MATRIX` (`orche` and `pm+orche` may dispatch the 12 canonical leaf roles + `mgr`; `pm`/`pm-iteration` and `mgr` may dispatch the 12 canonical leaf roles only; `drt` has zero delegation). `pm+orche` is a dispatch caller identity only (declared via `MSTAR_SESSION_IDENTITY=pm+orche` or `dsh` `Config.dispatchBinding`), NOT a wire actor — wire actors remain `pm|mgr|orche`.
- **Terminal anti-recursion before shape validation:** leaf callers (`drt` and the 12 canonical leaf roles) and empty-binding child callers refuse terminally in every enforcement mode (including `soft`) before Assignment shape checks (`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`). Unknown callers remain graded by enforcement (`dispatch.caller.unknown`), and unauthorized `pm` -> `mgr` dispatches refuse (`dispatch.target.mgr-unauthorized`) with both recovery exits.
- **Cross-host parity and recovery wording:** `dsh`, `opencode-v2`, and `omp` now enforce the shared engine matrix and caller-scoped anti-recursion consistently, `P6` recovery messages cover multi-host identity declaration, and role `Blocked` guidance returns to the owning `dispatcher` instead of hardcoding `pm`.
- **Internal derivations and drift guard:** derived `REVIEW_SEAT_ROLES` from the canonical role registry, cleaned up `isReadOnlyAssignmentRole`, and added Guard 21 documentation cross-checks against `DISPATCH_MATRIX`.

<!-- CN -->
- **破坏性导出重命名（clean cut，无别名）：** `@mstar-harness/engine/kernel` 将 `LEAD_IDENTITIES` 重命名为 `DELEGATING_IDENTITIES`，不保留兼容别名。升级指引：将 `LEAD_IDENTITIES` 导入替换为 `DELEGATING_IDENTITIES`，并通过 `DISPATCH_MATRIX` 查询允许的派发目标。
- **可执行 `DISPATCH_MATRIX` 与 `pm+orche` 派发 caller 身份：** 派发授权现由共享 `DISPATCH_MATRIX` 驱动（`orche` 与 `pm+orche` 可派发 12 个规范 leaf 角色 + `mgr`；`pm`/`pm-iteration` 与 `mgr` 仅可派发 12 个规范 leaf 角色；`drt` 零委派）。`pm+orche` 仅作派发 caller 身份（经 `MSTAR_SESSION_IDENTITY=pm+orche` 或 `dsh` `Config.dispatchBinding` 声明），**非** wire actor——wire actor 仍为 `pm|mgr|orche`。
- **shape 校验前的终局反递归拒绝：** leaf caller（`drt` 与 12 个规范 leaf 角色）及 empty-binding 子会话在**所有** enforcement 模式（含 `soft`）下均于 Assignment shape 校验之前终局拒绝（`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`）；unknown caller 按 enforcement 分级（`dispatch.caller.unknown`）；未授权的 `pm` -> `mgr` 派发以 `dispatch.target.mgr-unauthorized` 拒绝并给出两个恢复出口。
- **跨宿主对齐与恢复文案：** `dsh`、`opencode-v2`、`omp` 现统一执行共享引擎矩阵与 caller-scoped 反递归；`P6` 恢复文案覆盖多宿主身份声明；角色 `Blocked` 规范改为回报所属 `dispatcher` 而非硬编码 `pm`。
- **内部派生与漂移守卫：** `REVIEW_SEAT_ROLES` 改为从规范角色注册表派生，清理 `isReadOnlyAssignmentRole`，并新增 Guard 21 文档与 `DISPATCH_MATRIX` 的交叉检查。
