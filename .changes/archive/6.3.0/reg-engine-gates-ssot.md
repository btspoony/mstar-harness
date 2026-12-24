---
category: Changed
packages: root, engine, omp, opencode-v2, dsh
---

- **Zero-delegation anti-recursion for all leaf roles:** `antiRecursionPrecheck` now normalizes both caller and `executeAs` via `normalizeAssignmentRole` and refuses any non-empty `executeAs` from `drt` or any canonical leaf role (`CANONICAL_ROLE_IDS`) with `dispatch.anti-recursion.zero-delegation` and direct-completion recovery guidance; `orche`/`mgr`/`pm` dispatch remains allowed.
- **Host runtime gate parity (`omp` / `opencode-v2`):** `omp` `mstar-gates` now validates `dispatch.target-role-mismatch`, enforces anti-recursion via `ctx.agent`, and forwards `ctx.cwd` to `resolveHarnessDir`; `coordinator.ts` prefers `ctx.agent?.kind === "sub"`; `opencode-v2` `dispatch.ts` honors `MSTAR_SESSION_IDENTITY` on `Build`/empty callers with `LAYER0_IDENTITIES` precedence; `omp` and `dsh` docs/comments align with Layer 0 identities and 12 leaf shells.
- **Engine SSOT exports and capability hygiene:** exported `HOST_IDS`/`TOOL_SIGNALS` (adding `"claude"`), `PR_MERGE_POLICIES` (validated in `validateCompassFrontmatter`), disambiguated `PLAN_VERIFICATION_CADENCES` from `VERIFICATION_CADENCES`, exported `PLAN_STATUSES`/`MILESTONE_STATUSES`/`QC_SEAT_IDS`, derived `ISSUE_WRITE_SEATS` from `LEAD_IDENTITIES`, removed 7 dead PM triggers and 2 `TRIGGER_IMPLICATIONS` (regenerating `capability-declarations.json`), removed dead `mstar-coding-behavior` standalone exemption, and synced `hooks/mstar-write-gate.mjs`.

<!-- CN -->
- **全叶角色零二次派发反递归门禁：** `antiRecursionPrecheck` 现通过 `normalizeAssignmentRole` 归一化 caller 与 `executeAs`，拒绝来自 `drt` 或任意规范叶角色（`CANONICAL_ROLE_IDS`）的任何非空 `executeAs`，返回 `dispatch.anti-recursion.zero-delegation` 与恢复指引；`orche`/`mgr`/`pm` 合法派发不受影响。
- **宿主运行时门禁对齐（`omp` / `opencode-v2`）：** `omp` `mstar-gates` 新增 `dispatch.target-role-mismatch` 交叉校验、通过 `ctx.agent` 启用反递归并向 `resolveHarnessDir` 传入 `ctx.cwd`；`coordinator.ts` 优先使用 `ctx.agent?.kind === "sub"`；`opencode-v2` `dispatch.ts` 对 `Build`/空 caller 按 `LAYER0_IDENTITIES` 优先级读取 `MSTAR_SESSION_IDENTITY`；同步更新 `omp` / `dsh` 文档与注释。
- **引擎单真源导出与能力声明清理：** 导出 `HOST_IDS`/`TOOL_SIGNALS`（新增 `"claude"`）、`PR_MERGE_POLICIES`（接入 `validateCompassFrontmatter`），区分 `PLAN_VERIFICATION_CADENCES` 与 `VERIFICATION_CADENCES`，导出 `PLAN_STATUSES`/`MILESTONE_STATUSES`/`QC_SEAT_IDS`，`ISSUE_WRITE_SEATS` 派生自 `LEAD_IDENTITIES`；删除 7 个死亡 PM trigger 与 2 条 `TRIGGER_IMPLICATIONS` 并重新生成 `capability-declarations.json`；移除 `mstar-coding-behavior` 死亡 standalone 豁免并同步 `hooks/mstar-write-gate.mjs`。
