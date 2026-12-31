---
name: mstar-phase-gates
description: Spec-Driven 双阶段门禁（Prepare → Execute）与 Passive Workflow Red/Yellow 分级：仅安全/合并/存储完整性、盲包污染、未处置 Steering Memo 为硬拒绝；其余仪式门禁降级为 advisory `recovery.warnings[]`。
---

## Load order（必读顺序）

Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load. `{PLAN_DIR}` and plan-file placement → `mstar-conventions`.

## 适用范围：`lead` only

本 skill 的阶段门禁属于 `lead` 生命周期。`direct` 单元不经过 Prepare/Execute 门禁、不写 plan 行、不签 Done；其 Mode / Authority / 退出产物由 **`mstar-harness-core/references/entry-contract.md`** 拥有，本 skill 不复述。

## Decision Rules（Red / Yellow 判决）

- **Red（硬拒绝）**：安全 / 合并 / 存储完整性边界（禁止直接向 `main` 提交功能、未授权 PR merge、绕过原子写锁或路径约束）、明确的盲包污染（`verify.packet-contaminated`）、已显式打开且未处置的 Steering Memo（`coordination.steering-unresolved`，硬阻断 `mstar run land` / `mstar run archive` / `mstar pr merge-gate [--run <id>]`）、不可读 run ledger（`pr.merge-gate.run-unreadable`）。
- **Yellow（advisory）**：可选统一审查 / 已激活 PM Acceptance 报告缺失或不完美、plan lint（`lint.plan-quality.*`）、`delivery-compass.md` 表头不匹配（容忍 `Plan` / `Accountable plan`）、缺失 checkpoints / `manifest.json`、本地 merge squash 证明不匹配（`delivery.merge-unverified-locally`）、可选字段或本地 layer ref 缺失 —— 软着陆为 `recovery.warnings[]`。
- **默认方向**：Red 阻断；Yellow 前进；CI、`mstar-inspector`、Steering Memo 兜底。

- **A. Prepare：`specify → clarify → plan`** — 意图、Goal Contract、六列 AC + task `Satisfies`、verification、Tracked Follow-up、Recall、ADR、Verify confirmation → **`references/prepare-gates.md`**。plan lint 为 Yellow，不阻断锁 plan。
 - **B. Execute：`plan(locked) → tasks → implement`** — Direct Contract 默认：Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier`（继承默认模型）→ Strict `Review-Once`。PR bot 仓库写后本地 0 席，PR 开启后禁止本地静态重审 bot 修复 delta；无 PR bot/离线仓库可选一轮统一 `code-reviewer`。`N >= 2` 并发写者、堆叠迭代或跨会话恢复才启用 Coordination Ledger；多 task 用 `mstar-sdd`；生命周期门禁仅在激活后适用。实现遵循 `mstar-coding-behavior`、tamper-lock 与编辑 → **`references/execute-gates.md`**。
- **Hotfix** — 几行修复走最小 plan/run 压缩路径；`visual` + `final` 前端修复按普通发布顺序 → **`references/hotfix-and-evidence.md`** · **`references/playbook-vs-hotfix.md`**。
- **角色与审查证据** — PM 判定；Execute 后开发；`{SDD_DIR}/review/` + summary、issue 捕获 → **`references/roles-and-review-evidence.md`**。
- **快速判定** — 核对 Red 与需语义判断的 Yellow；Yellow 不写 `Gate decision: blocked` → **`references/quick-judgment-checklist.md`**。
- **最小证据** — 证据与变更同层；真机、部署 E2E、live provider、安装产物仅属显式授权的独立 `mstar-e2e` → **`references/hotfix-and-evidence.md`**。

## Workflow

Prepare → lock → Execute（多 task 默认 SDD）→ Playbook / hotfix（**`references/playbook-vs-hotfix.md`**）→ 证据同层并按 Red/Yellow 收口。

## Evidence

- Prepare：问题定义、歧义结论、plan 链接与设计依据见 `mstar-prepare` § Evidence。Execute：tasks、实现自检、审查与验证证据；结论须有可复核命令、输出、截图或复现步骤。
- 门禁产物 → **`references/prepare-gates.md`**、**`references/execute-gates.md`**、**`references/roles-and-review-evidence.md`**；迭代 transition 由 PM 按本 skill 检查清单与 **`references/roles-and-review-evidence.md`** 判定，PR CI / `mstar-inspector` 兜底。
- 迭代级活动到达时，PM 对照上述清单与 Red/Yellow 分类做 transition 判断（Red 阻断、Yellow 记 `recovery.warnings[]` 后继续），辅以 `mstar run status --run <id>`（文件原生 run ledger / Git / open memos 摘要）与 `mstar pr checks --pr <n>`（PR required checks 与 bot 状态）核实机器事实；必要项不满足则修复后重核，不得推进。

## References

- Open **`references/prepare-gates.md`** when running A. Prepare or checking specify / clarify / plan gate criteria.
- Open **`references/execute-gates.md`** when running B. Execute, sync-checkpoint / async-sidecar routing, tasks/implement, or verifiable-edit discipline.
- Open **`references/hotfix-and-evidence.md`** when routing a hotfix exception or checking minimum evidence requirements.
- Open **`references/roles-and-review-evidence.md`** when checking role duties, iteration-level activities, Plan directory or review evidence.
- Open **`references/quick-judgment-checklist.md`** when running the PM quick judgment checklist.
- Open **`references/verification.md`** when declaring verification surface/cadence, scheduling final visual evidence tasks, or deciding local vs external boundaries; **`references/playbook-vs-hotfix.md`** when comparing full Playbook and Hotfix paths.
- Open **`mstar-conventions`** when resolving plan files and path symbols; **`mstar-solution-options`** when presenting owner-facing solutions; **`mstar-sdd`** when dispatching multi-task implement waves; **`mstar-audit`** when applying Strict Review-Once; **`mstar-collaboration`** when capturing residuals.
