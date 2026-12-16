---
category: Added
packages: root
---

- Added the **async shadow-worktree verification sidecar contract** at `skills/mstar-verification/references/shared/async-sidecar.md` defining the Primary PM / `mgr` / Collector / read-only Verifier authority boundaries, lock-time `verification_cadence: async-sidecar` with `## Async Verification` declaration, self-held validation worktree and evidence-root lifecycle, four-input blind diff verification, Steering Memo disposition gate, Owner digest and optional read-only patrol.
- Added the `mgr` middle-layer lead workload `skills/mgr/references/async-shadow-verification.md` (owned via `skills/mgr/SKILL.md`) with immutable Base/CP capture triggers, digest refresh and abnormal-exit recovery; after the four-layer cutover no separate orchestrator entry exists.
- Added plan gates for the `async-sidecar` cadence to `mstar-artifacts/templates/plan.main.md`, `plan-quality-bar.md`, `mstar-prepare` and `mstar-phase-gates`, with pointer updates in `mstar-verification`, the shared evidence contract, PM routing and acceptance, verifier guidance and `worktree-cleanup`.
- Added Steering Memo PM disposition refusal (`fixed-and-reverified` | `plan-reopened` | `owner-waived`), the four-input blind diff packet with its four return states and the validation checkout row in `worktree-cleanup`.
- Updated `scripts/skill-budgets.manifest.json` with entries for the new reference files; the Layer 0 four-identity matrix authorizes `mgr` to dispatch the product-read-only Collector and fresh read-only Verifier without a legacy exception, and capture attempts remain immutable and append-only by `cp_sha` + `attempt_id`.

<!-- CN -->
- 在 `skills/mstar-verification/references/shared/async-sidecar.md` 新增 **async shadow-worktree 验证 sidecar 契约**，定义 Primary PM / `mgr` / Collector / 只读 Verifier 的权限边界、锁 plan 前的 `verification_cadence: async-sidecar` 与 `## Async Verification` 声明、自持 validation worktree 与证据根生命周期、四输入盲 diff 验证、Steering Memo disposition 门禁、Owner digest 以及可选只读巡逻。
- 新增 `mgr` 中层 Lead 工作负载 `skills/mgr/references/async-shadow-verification.md`（由 `skills/mgr/SKILL.md` 管理），包含新 immutable Base/CP 触发采集、完成后刷新摘要、异常退出先只读检查再恢复或报告的规则；四层切分后不再存在独立的 orchestrator 入口文件。
- 在 `mstar-artifacts/templates/plan.main.md`、`plan-quality-bar.md`、`mstar-prepare` 与 `mstar-phase-gates` 中加入 `async-sidecar` cadence 的 plan 门禁，并在 `mstar-verification`、共享证据契约、PM 路由与验收、verifier 指南及 `worktree-cleanup` 中加入指针。
- 在 verifier 与验收指南中加入 Steering Memo 的 PM disposition 拒绝门禁（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）、四输入盲 diff 包与四种返回状态，并在 `worktree-cleanup` 中增加 validation 检出生命周期行。
- 更新 `scripts/skill-budgets.manifest.json` 登记新增参考文件；Layer 0 四身份矩阵直接授权 `mgr` 派发 product-read-only Collector 与全新只读 Verifier，无需遗留例外；捕获 attempt 仍按 `cp_sha` + `attempt_id` 不可变、仅追加。
