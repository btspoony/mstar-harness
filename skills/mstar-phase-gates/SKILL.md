---
name: mstar-phase-gates
description: Spec-Driven 双阶段门禁（Prepare → Execute）与 Passive Workflow Red/Yellow 分级：仅安全/合并/存储完整性、盲包污染、未处置 Steering Memo 为硬拒绝；其余仪式门禁降级为 advisory `recovery.warnings[]`。
---

## Load order（必读顺序）

Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load. `{PLAN_DIR}` and plan-file placement → `mstar-conventions`.

## 适用范围：`lead` only

本 skill 的阶段门禁属于 `lead` 生命周期。`direct` 单元不经过 Prepare/Execute 门禁、不写 plan 行、不签 Done；其 Mode / Authority / 退出产物由 **`mstar-harness-core/references/entry-contract.md`** 拥有，本 skill 不复述。

## Decision Rules（Red / Yellow 判决）

- **Red（硬拒绝）**：安全 / 合并 / 存储完整性边界（禁止直接向 `main` 提交功能、未授权 PR merge、绕过原子写锁或路径约束）、明确的盲包污染（`verify.packet-contaminated`）、已显式打开且未处置的 Steering Memo（`coordination.steering-unresolved`）。
- **Yellow（advisory）**：QC / PM Acceptance 报告缺失或不完美、plan lint（`lint.plan-quality.*`）、`delivery-compass.md` 表头不匹配（容忍 `Plan` / `Accountable plan`）、缺失 checkpoints / `manifest.json`（`verification.incomplete`）、`workflow close` 本地 squash 证明不匹配（`delivery.merge-unverified-locally`）、可选字段缺失（如 `evidence_paths` 默认 `[]`）、fresh bind 冗余 `--reason`、本地 `iteration-stack/<workflow-id>/sNN` layer ref 缺失 —— 软着陆为 `recovery.warnings[]`。
- **默认方向**：Red 阻断；Yellow 前进；CI、`mstar-inspector`、Steering Memo 兜底。

- **A. Prepare：`specify → clarify → plan`** — 意图、Goal Contract、六列 AC + task `Satisfies`、verification、Tracked Follow-up、Recall、ADR、Verify confirmation → **`references/prepare-gates.md`**。plan lint 为 Yellow，不阻断锁 plan。
- **B. Execute：`plan(locked) → tasks → implement`** — bounded low-risk single-issue/module fix 默认 `mstar-core` → fast read-only independent `verifier` → PM Acceptance，无强制阻断 dual-seat QC；expanded plan 保留 full dual-seat QC → **`skills/pm/references/routing-and-dev-allocation.md`** § Verification Tier。多 task 默认 `mstar-sdd`；`sync-checkpoint` / `async-sidecar` 按声明运行，缺失登记 CP / `manifest.json` 软着陆；实现遵循 `mstar-coding-behavior`、tamper-lock 与可验证编辑纪律 → **`references/execute-gates.md`**。
- **Hotfix** — 既有分支几行修复走最小 workflow/plan 压缩路径；`visual` + `final` 前端修复按普通发布顺序 → **`references/hotfix-and-evidence.md`** · **`references/playbook-vs-hotfix.md`**。
- **角色与审查证据** — PM 判定；Execute 后开发；`{SDD_DIR}/review/` + durable summary、issue 捕获 → **`references/roles-and-review-evidence.md`**。
- **快速判定（PM）** — 仅核对 Red 红线与需要语义判断的 Yellow 提示；Yellow 不写 `Gate decision: blocked` → **`references/quick-judgment-checklist.md`**。
- **最小证据** — 证据与变更同层；开发 plan 不以真机、部署 E2E、live provider 或安装产物作 task/gate 义务，唯一落点是显式授权的独立 `mstar-e2e` workflow → **`references/hotfix-and-evidence.md`**。

## Workflow

Prepare → lock → Execute（多 task 默认 SDD）→ Playbook / hotfix（**`references/playbook-vs-hotfix.md`**）→ 证据同层并按 Red/Yellow 收口。

## Evidence

- Prepare：问题定义、歧义结论、plan 链接与设计依据见 `mstar-prepare` § Evidence。Execute：tasks 清单、实现自检、审查与验证证据；每个结论须有可复核的命令、输出、截图或复现步骤。
- 门禁产物按 **`references/prepare-gates.md`**、**`references/execute-gates.md`**、**`references/roles-and-review-evidence.md`** 产出；迭代级 transition 由 `mstar iteration next` 引擎校验（engine `evaluatePhaseGate`），实际信号由 PR CI 与 `mstar-inspector` 兜底。
- **`mstar iteration next --iteration <id> [--target <branch>] [--delivery-head <ref>]`** 在迭代级活动到达时对 ACTIVE execution authority 求值；`fail` 时不得继续 —— 修复并重跑。契约 → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts。

## References

- Open **`references/prepare-gates.md`** when running A. Prepare or checking specify / clarify / plan gate criteria.
- Open **`references/execute-gates.md`** when running B. Execute, sync-checkpoint / async-sidecar routing, tasks/implement, or verifiable-edit discipline.
- Open **`references/hotfix-and-evidence.md`** when routing a hotfix exception or checking minimum evidence requirements.
- Open **`references/roles-and-review-evidence.md`** when checking role duties, iteration-level activities, Plan directory or review evidence.
- Open **`references/quick-judgment-checklist.md`** when running the PM quick judgment checklist.
- Open **`references/verification.md`** when declaring verification surface/cadence, scheduling final visual evidence tasks, or deciding local vs external boundaries; **`references/playbook-vs-hotfix.md`** when comparing full Playbook and Hotfix paths.
- Open **`mstar-conventions`** when resolving plan files and path symbols; **`mstar-solution-options`** when presenting owner-facing solutions; **`mstar-sdd`** when dispatching multi-task implement waves; **`mstar-review-qc`** when recording QC / PM Acceptance and residual registration.
