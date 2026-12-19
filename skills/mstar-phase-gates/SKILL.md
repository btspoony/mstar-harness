---
name: mstar-phase-gates
description: Spec-Driven 双阶段门禁：Prepare（specify→clarify→plan）、Execute（plan(locked)→tasks→implement，多 task 默认 SDD）；意图门禁、clarify 纪律、hotfix 压缩路径、可验证编辑、Phase Gate 证据。
---

## Load order（必读顺序）

Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load. `{PLAN_DIR}` and plan-file placement → `mstar-conventions`.

## 适用范围：`lead` only

本 skill 的阶段门禁属于 `lead` 生命周期。`direct` 单元不经过 Prepare/Execute 门禁、不写 plan 行、不签 Done；其 Mode / Authority / 退出产物由 **`mstar-harness-core/references/entry-contract.md`** 拥有，本 skill 不复述。

## Decision Rules（双阶段门禁）

正式 `development`（独立 plan 或迭代）在首次准备或实质变更时，由 PM 执行 **`mstar-prepare`**。下列门禁检验同一轮工作的产物，不再做一轮访谈。`verification/report-only` 保持原有门禁；热修按 Hotfix 例外分流（仅压缩通道免走完整准备，仍须界定影响范围并验证相关行为没有回归）。

- **A. Prepare：`specify → clarify → plan`** — 意图门禁（真实目标 / 成功判据 / 非目标）、结构化澄清与设计决策树批量边界、Goal Contract 与 owner 确认 revision、六列 `## Acceptance Criteria` + task `Satisfies`、非平凡行为/功能变更的 Acceptance-Tests-First + Tamper-Lock（trivial/docs-only 豁免）、`verification_surface` × `verification_cadence` 声明、长期方案与 Tracked Follow-up Gate、Recall receipt、ADR 候选裁决、开发 AC 审查与 Verification confirmation。完整条目与判据 → **`references/prepare-gates.md`**。
- **B. Execute：`plan(locked) → tasks → implement`** — `plan(locked)` 冻结基线（新约束先回写 plan；失效则按 `mstar-prepare` 重开；`sync-checkpoint` 与 `async-sidecar` 的 probe/路由语义）；`tasks` 依赖/并行声明与单轮容量判据（`mstar-artifacts/references/plan-quality-bar.md` item 7）；`implement` 默认多 task 走 `mstar-sdd`，实现方遵循 `mstar-coding-behavior` 并遵守 tamper-lock 与自主模式 Stop 校验钩子；可验证编辑纪律。完整条目 → **`references/execute-gates.md`**。
- **Hotfix 例外** — 既有分支几行修复走最小 workflow/plan 注册的压缩路径；前端 `visual` + `final` 修复不进入压缩路径；standalone 与 iteration 的取证/发布顺序不同。完整 gets/skips/owed 与证据要求 → **`references/hotfix-and-evidence.md`** · **`references/playbook-vs-hotfix.md`**。
- **角色职责、迭代级活动与审查证据** — PM 门禁判定（`Status Update` / 正文记录，不作 Assignment front matter 键）、开发角色只在 Execute 放行后实现、`mstar-iteration` 的启动/驱动/收口、`{SDD_DIR}/review/` 席位产物、durable gate summary 回写与 issue 捕获 → **`references/roles-and-review-evidence.md`**。
- **快速判定（PM）** — 12 项逐项核对清单（已由引擎门禁托管的字段校验改为命令指针），任一项为「否」则 `Gate decision: blocked` → **`references/quick-judgment-checklist.md`**。
- **最小证据** — 证据与变更同层；开发 plan 不以真机/部署 E2E/live provider/安装产物作 task 或 gate 义务，唯一落点是显式授权的独立 `mstar-e2e` workflow；前端 `visual` 本地取证 task 由声明授权 → **`references/hotfix-and-evidence.md`**。

## Workflow

Prepare（specify→clarify→plan，意图/clarify/Roadmap/Recall）→ lock → Execute（plan(locked)→tasks→implement；多 task 默认 SDD）→ 非热修 Playbook / 热修例外见 **`references/playbook-vs-hotfix.md`** → 证据同层（§ 最小证据）并用快速判定清单防越级。

## Evidence

- Prepare：问题定义、歧义结论、plan 链接；开发的设计与反例见 `mstar-prepare` § Evidence。Execute：tasks 清单、实现自检、审查与验证证据；每个结论须有可复核的命令、输出、截图或复现步骤。
- 门禁产物按 **`references/prepare-gates.md`**（Goal Contract / 六列 criteria / Verification declaration）、**`references/execute-gates.md`**（plan lock 与 tasks）、**`references/roles-and-review-evidence.md`**（QC/PM Acceptance 报告与 issue 捕获）产出；迭代级 transition 由 `mstar iteration next` 引擎校验（engine `evaluatePhaseGate`）。
- **`mstar iteration next --iteration <id> [--target <branch>] [--delivery-head <ref>]`** 在迭代级活动到达时对 ACTIVE execution authority 求值；`fail` 时不得继续 —— 修复并重跑。契约 → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts。

## References

- Open **`references/prepare-gates.md`** when running A. Prepare or checking specify / clarify / plan gate criteria.
- Open **`references/execute-gates.md`** when running B. Execute, sync-checkpoint / async-sidecar routing, tasks/implement, or verifiable-edit discipline.
- Open **`references/hotfix-and-evidence.md`** when routing a hotfix exception or checking minimum evidence requirements.
- Open **`references/roles-and-review-evidence.md`** when checking role duties, iteration-level activities, Plan directory or review evidence.
- Open **`references/quick-judgment-checklist.md`** when running the PM quick judgment checklist.
- Open **`references/verification.md`** when declaring verification surface/cadence, scheduling final visual evidence tasks, or deciding local vs external boundaries; **`references/playbook-vs-hotfix.md`** when comparing full Playbook and Hotfix paths.
- Open **`mstar-conventions`** when resolving plan files and path symbols; **`mstar-solution-options`** when presenting owner-facing solutions; **`mstar-sdd`** when dispatching multi-task implement waves; **`mstar-review-qc`** when recording QC / PM Acceptance and residual registration.
