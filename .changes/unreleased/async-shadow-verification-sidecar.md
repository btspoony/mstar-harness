---
category: Added
packages: root
---

- Added the **async shadow-worktree verification sidecar contract** at `skills/mstar-verification/references/shared/async-sidecar.md` defining the Primary PM / independent Orchestrator / Collector / read-only Verifier authority boundaries, lock-time `## Evidence Surface` declaration, self-held validation worktree and evidence-root lifecycle, four-input blind diff verification, Steering Memo disposition gate, Owner digest and optional read-only periodic patrol.
- Added the independent **Orchestrator entry** `skills/orche/references/async-shadow-orchestrator.md` and a conditional reference from `skills/orche/SKILL.md` without changing `orche`'s pure-communication authority.
- Added the lock-time `## Evidence Surface` declaration and gates to `mstar-artifacts/templates/plan.main.md`, `plan-quality-bar.md`, `mstar-prepare` and `mstar-phase-gates`, with pointer updates in `mstar-verification`, the shared evidence contract, PM routing and acceptance, verifier guidance and `worktree-cleanup`.
- Added Steering Memo PM disposition refusal (`fixed-and-reverified` | `plan-reopened` | `owner-waived`) and the four-input blind diff packet with its four return states to verifier and acceptance guidance, plus the validation checkout row in `worktree-cleanup`.
- Updated `scripts/skill-budgets.manifest.json` with entries for the two new reference files and the minimal ceilings required by the edited surfaces.
- Reconciled the shadow Orchestrator's direct Collector/Verifier dispatch with the PM-only subagent rule through a bounded `mstar-dispatch-gates` exception limited to its own product-read-only Collector and fresh read-only Verifier, and made capture attempts immutable and append-only by `cp_sha` + `attempt_id` so failing and recovery pairs and Steering Memo/digest/disposition pointers stay bound to their original attempt.

<!-- CN -->
- 在 `skills/mstar-verification/references/shared/async-sidecar.md` 新增 **async shadow-worktree 验证 sidecar 契约**，定义 Primary PM / 独立 Orchestrator / Collector / 只读 Verifier 的权限边界、锁 plan 前的 `## Evidence Surface` 声明、自持 validation worktree 与证据根生命周期、四输入盲 diff 验证、Steering Memo disposition 门禁、Owner digest 以及可选只读周期 patrol。
- 新增独立 **Orchestrator 入口** `skills/orche/references/async-shadow-orchestrator.md`，并在 `skills/orche/SKILL.md` 中条件引用，同时不改变 `orche` 的纯通信权限。
- 在 `mstar-artifacts/templates/plan.main.md`、`plan-quality-bar.md`、`mstar-prepare` 与 `mstar-phase-gates` 中加入锁 plan 前的 `## Evidence Surface` 声明与门禁，并在 `mstar-verification`、共享证据契约、PM 路由与验收、verifier 指南及 `worktree-cleanup` 中加入指针。
- 在 verifier 与验收指南中加入 Steering Memo 的 PM disposition 拒绝门禁（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）及四输入盲 diff 包与四种返回状态，并在 `worktree-cleanup` 中增加 validation 检出生命周期行。
- 更新 `scripts/skill-budgets.manifest.json`，登记两个新参考文件及被修改 surface 所需的最小行数上限。
- 通过 `mstar-dispatch-gates` 的有界例外，将 shadow Orchestrator 对自有 shadow 捕获的 Collector/Verifier 直接派发与 PM-only subagent 规则对齐（仅限其 product-read-only Collector 与 fresh read-only Verifier）；并按 `cp_sha` + `attempt_id` 定义不可变、仅追加的捕获 attempt，使失败对与恢复对及 Steering Memo/digest/disposition 指针始终绑定原始 attempt。
