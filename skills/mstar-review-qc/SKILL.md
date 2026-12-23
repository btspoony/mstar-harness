---
name: mstar-review-qc
description: "QC orchestration: review-seat selection, seat identity gate, consolidated decision and residual registration. Read before dispatching or consolidating QC."
---

## Load order（必读顺序）

Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol. Checkout/dispatch → `mstar-branch-worktree` + `mstar-dispatch-gates`; layer boundaries → `references/review-responsibility-boundaries.md`; leaf QC → `mstar-roles/references/qc-specialist/`; L4 → `mstar-roles/references/project-manager/acceptance.md`.

# Morning Star QC Orchestration（PM · 编排层）

## L3 是什么（派发前对齐）

- Plan QC seats are **reviewers**: assigned changed **diff / logic / risk** lenses and directly affected interfaces — same family as PR review, not a parallel PM Acceptance test lane.
- Avoid instructing QC to run suites, builds, or lints on a shared dual cwd: toolchain contention causes peer `Blocked` and collapses L3 into L4.
- Runtime proof comes from implementer/CI/ops evidence consumed by PM Acceptance (or the narrow PM acceptance-check exception). `full dual-review` describes seats, not repository scope. Scope SSOT → **`mstar-harness-core`** § 定向执行与验证边界; QC does not broaden exploration or repeat unchanged L2 evidence.
- Retained check logs are review inputs rather than commands to re-run: QC checks the code and declared coverage rationale, and log integrity alone is not acceptance (route → `mstar-sdd/references/file-handoffs.md` § Optional retained output).

## 分派时机（与 plan / batch 对齐）

- **`Execution mode: sdd`**：全部 task 完成后按正交三层防线选择（`mstar verify` 管行为盲审，L2 `code-reviewer` 仅 opt-in，L3 `mstar review seats` 管集成审查）。`--pr-bot` 时，`risks: []` 选 0 席（`seats: []`），具名 risk 追加对应 lens（1–2 席）；无 PR bot 时默认单席 `qc-specialist` → `qc1.md`，Seat-2 risk（含 `concurrency`）追加 `qc-specialist-2`；`--dual "<owner>: <reason>"` 强制 `qc1.md` + `qc2.md`。每种非空选择都写 `{SDD_DIR}/review/` 当前波次 `qc-consolidated.md` 并回写主 plan summary。
- **`Execution mode: inline`**：单席 `qc-specialist`（N=1）→ `{SDD_DIR}/review/qc.md` + `qc-consolidated.md`，或按 hotfix 路由跳过；`QC report path` 由 Assignment 具名指定（`N/A` 仅限显式 conversation-only review），coordinator 不代写报告。
- **After `Request Changes` (default)**：targeted re-review 只派 raised blocking findings 的席位（N = 1–2），各席在当前波次报告的 `## Revalidation` 原位更新（首波 `qcN.md`，full dual 新波次后为 `qcN-rev2.md`），不另开波次。命名 → `mstar-artifacts/references/plan-files-and-reports.md` § QC 触发时机。
- **Dual re-review**（仅显式 `--dual` override）：仅当两席都有受影响 findings；`QC re-review: full dual-review` 只表示席位数，不扩大范围，并用新波次文件名（`qcN-rev2.md`、`qc-consolidated-rev2.md`）保留首波。

> **Dispatch channel:** selected QC seats are read-only and settle in one round; channel selection, report-file routing, seat budget and wake discipline belong to the active host reference (`mstar-host/references/hosts/<host>.md`).

> **Engine check:** run `mstar review seats <assignment-file> [--mode sdd|inline|targeted] [--risks <list|none>] [--handoffs <list|none>] [--dual "<owner>: <reason>"] [--pr-bot] [--reviewers <role1,...>]` (engine `selectReview`, `executionModeToN`, `assertDualIdentity`) to resolve the seat count and lens rows above and assert dual identity. `--risks` is required for `sdd`; `none` records that the round assessed none. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 席位身份与模型独立性门禁（PM）

Dual override 的 initial wave 需要两个角色 ID 分别为 `qc-specialist`、`qc-specialist-2`，模型与宿主配置一致；映射错误报 `dispatch invalid` 并重派。Targeted re-review 仅校验 Assignment 列出的席位（上限 2）。并行 QC 退化为同模型且无法修复时标 `Unconfirmed`，不放行。

## Protected controls（选择不改变所有权）

`security` → dispatch gates；`permission` → host profiles 与 `roles.assignment.*`；`destructive-action` → 默认分支保护、`write_domain: control`、delivery lease 与 merge auth；`compliance` → findings capture / cleanup 与 unresolved-thread gate；`pm-acceptance` → primary PM（缺失或未过报告在 `plan done` 软着陆为 `completion.qc-advisory` / `completion.acceptance-advisory`，仅 `coordination.steering-unresolved` 与安全/锁/containment 硬拒）。seat 2 仅按 risk 或 override 派发。

## Findings 留档门禁（PM）

- Use the effective coordinator acceptance/cleanup configuration; absent cleanup defaults to `allow-residual`. Leaf Assignments mirror it for evidence duties, and configuration remains revisable through ordinary prepare (never sealed by Assignment bytes) → `mstar-artifacts/references/status-and-residuals.md`.
- **Capture SSOT → `mstar-collaboration`「Issue capture」**：confirmed findings 由确认席位落入仓库 collaboration issue store（计划内 `mstar plan issue-add`，计划外 `mstar issue add`，重复出现用 `mstar issue occurrence` 追加而非新开）。PM 在 consolidated 决策后捕获；leaf QC 只回证据、不写 store。
- **`Findings cleanup: zero-residual`**（显式 opt-in）：可修的 Warning / Suggestion / Critical 走 fix-now + targeted re-review，不留作 open issue 配 `Approve with residuals` 收口；`nit` 当场修或丢弃（不捕获）。仅真 blocker-defer 可留 open（不含 `critical`，`critical` 须当场修复或走显式 risk acceptance 并按 §4 关闭）。
- **`Findings cleanup: allow-residual`**（默认）：阻断项修复后仍有 Warning / Suggestion 或技术债时，在离 `InReview` 前捕获为该 plan 的 linked open issues；`Approve with residuals` 仅在无 open `Critical` 时可用。汇总与各报告面披露 open 清单（issue id + severity + tracking location；close 面另含 blocker-defer 标记；无 open 时写 `N/A — none open`）。
- `severity` 枚举以 `mstar-artifacts/references/status-and-residuals.md` 为准；关闭由 issue-store contract §4 的关闭权威独立执行（`resolved` / `waived` / `duplicate` / `superseded`；计划内 `mstar plan issue-close`），捕获不等于关闭。
- 主 plan 仅作索引，非唯一 SSOT（→ `mstar-artifacts/references/status-and-residuals.md`）。Red 硬阻断仅限未解 `Critical`、`zero-residual` opt-in 未清 findings（`coordination.findings-open`）或未处置 Steering Memo（`coordination.steering-unresolved`）；`allow-residual` 下缺失本地 QC/披露软着陆为 Yellow `recovery.warnings[]`（`completion.qc-advisory` / `completion.acceptance-advisory` → **`mstar-phase-gates`**）。

### Finding 关闭与验证

- After a fix, cite reproducible evidence; primary PM closes issues under issue-store contract §4 (`waived` / `duplicate` / `superseded` need explicit justification; `waived` needs PM + user/architect alignment).

## PM consolidated 门禁（摘要）

- Leaf reviewers apply verdicts per **`mstar-roles/references/qc-specialist/report-template.md`**.
- PM synthesizes selected seats into the current wave's consolidated report under `{SDD_DIR}/review/` (naming → `mstar-artifacts/references/plan-files-and-reports.md` § Review bundle) to gate fix waves and PM Acceptance, then records the durable summary via public plan verbs.
- The consolidated decision discloses open findings (issue id + severity + tracking location, or `N/A — none open`) per **`mstar-artifacts`「Findings cleanup modes」**; capture itself follows **`mstar-collaboration`「Issue capture」**.
- Seat findings are advisory evidence until PM triage decides accept / reject / defer; candidates excluded by the default bar (`references/review-responsibility-boundaries.md` § Default finding bar) are rejected without a fix wave.

### 覆盖语义（未提及 = 未审查）

- **未提及 = 未审查**：未被任何席位提及的 finding / severity 项 / 声明，在汇总中标为 `unreviewed`，不标为已解决或通过；仅对受影响项按需转 targeted re-review 或补席位，不重审无关内容。
- **汇总层零注入**：consolidated 中每条发现都溯源到某份 `qcN.md`；PM 自身观察走独立 Status Update，不混入 gate 决策输入。
- **Unconfirmed 传导**：任一席位 verdict = `Unconfirmed`（证据通道失败态）时，gate 决策不能为 `Approve`——先补证据（重发 review-package 或修 diff 基线），再由受影响席位在当前 `qcN.md` `## Revalidation` 原位更新 verdict。

### 席位预算与截断（PM）

- **座次不放宽范围**：N=2 只增加视角，每个席位仍只审其 diff pack 与直接影响接口。PM 用 Assignment `budget` 收紧；默认与数字 SSOT → **`mstar-harness-core`** § 定向执行与验证边界；逐 limit 五要素（`capped` ≠ `timed_out`）→ `mstar-harness-core/references/run-outcome.md` § Per-limit facts。
- **截断报告保留 verdict**：席位触达预算并声明 `Truncated coverage:` 时，其 verdict 仍有效，不升级为 `Unconfirmed`（`Unconfirmed` 专指证据通道失败）。
- **未覆盖范围阻断批准**：verdict 只覆盖已审范围；Assignment 范围未完整覆盖时 gate decision 不能为 `Approve`。PM 二选一：按 targeted re-review 补完未覆盖范围，或显式收窄 `Review range` 并把依据记入 `qc-consolidated.md` 后再收敛，其余截断范围如实标为 `unreviewed`。

> **Engine check:** run `mstar review validate-qc-report <report.md>` on dispatched seat reports (`validateQcReport`; skipped when `--pr-bot` + `--risks none` selects 0 seats; lint warnings soft-land as `completion.qc-advisory`), and `mstar roles dispatch <assignment-file>` (`budget` + `return_shape` or `task_budget` → `mstar-dispatch-gates/references/dispatch-and-assignment.md`). On `roles dispatch` `fail`, fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 证据规则（PM · consolidated 输入）

- Critical findings cite trigger condition, blast radius, and fix suggestion.
- Low-confidence findings list follow-up verification steps.
- Flag cross-task recurring patterns.

## Workflow

Plan 全部 task 完成后 → PM 按 `mstar review seats` 定座次（`--pr-bot` 时 `risks: []` 为 0 席；无 PR bot 默认单席；具名 risk 追加 lens；dual 为显式 override）→ 若有选中席位，同一条消息发满所选席位（含 branch review-package 与 `{SDD_DIR}/review/qcN.md`）→ 席位按 `report-template.md` 落盘 verdict → PM 汇总当前波次 consolidated 决策（`{SDD_DIR}/review/`；未提及 = 未审查；汇总层零注入）→ `Request Changes` 走 targeted re-review（原位更新 `## Revalidation`）→ findings 按 `Findings cleanup` 捕获 / 按 §4 关闭 → durable summary 回写主 plan。

## References

- Leaf QC 执行（checklist / 报告模板 / 透镜）→ **`mstar-roles/references/qc-specialist/`**；汇总/残差 → **`references/qc-and-residuals.md`**：执行或汇总 QC 时打开
- 捕获契约（唯一权威）→ **`mstar-collaboration`「Issue capture」**
- Per-task review（L2，implement 波次内）→ **`mstar-sdd`**
- Review bundle 命名与 QC 触发时机 → **`mstar-artifacts/references/plan-files-and-reports.md`**：排 QC 波次或给 review 报告命名时打开
