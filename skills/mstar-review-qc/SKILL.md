---
name: mstar-review-qc
description: "QC orchestration: completion-scoped review selection (`qc1` default, declared-risk lens seats, explicit tri override, consolidated decision), seat identity gate, residual registration. Read before dispatching or consolidating QC."
---

## Load order（必读顺序）

Read `mstar-harness-core` first on `lead`/`standard` startup; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol. Checkout/dispatch → `mstar-branch-worktree` + `mstar-dispatch-gates`; layer boundaries → `references/review-responsibility-boundaries.md`; leaf QC → `mstar-roles/references/qc-specialist/`; L4 → `mstar-roles/references/project-manager/acceptance.md`.

# Morning Star QC Orchestration（PM · 编排层）

## L3 是什么（派发前对齐）

- Plan QC seats are **reviewers**: assigned changed **diff / logic / risk** lenses and directly affected interfaces — same family as PR review, not a parallel PM Acceptance test lane.
- **Do not** instruct QC in Assignment to “run the suite / build / lint to confirm” on shared tri cwd; that causes peer `Blocked` and collapses L3 into L4.
- Runtime proof comes from relevant implementer/CI/ops evidence, consumed by PM Acceptance; only the narrow PM acceptance-check exception permits direct checks. `full tri-review` describes seats, not repository scope. Scope SSOT → **`mstar-harness-core`** § 定向执行与验证边界; QC never broadens exploration or repeats unchanged L2 evidence.
- Retained check logs are review **inputs, not something QC executes**: QC reviews the code and the declared coverage rationale, never re-runs the cited command, and a log's integrity/outcome is not acceptance — coverage remains reviewer judgment (route → **`mstar-sdd`** `mstar-sdd/references/file-handoffs.md` § Optional retained output).

## 分派时机（与 plan / batch 对齐）

- **`Execution mode: sdd`**：全部 task 完成后对**集成交付物** review **一次**。默认**单席** `qc-specialist` → `qc1.md`；具名 risk 追加其 lens 席位（映射见 **`mstar-roles`** § QC reviewer），具名 handoff 或 protected control 另选 task-level review（未选中则选择结果为 `taskReview: none`，无 L2 报告）；tri 仅作显式 override（`--tri "<owner>: <reason>"` → `qc1.md`…`qc3.md`）。**每种选择都写** `{SDD_DIR}/review/` 下该波次的 consolidated 决策并回写主 plan durable summary。
- **`Execution mode: inline`**：单席 `qc-specialist`（**N=1**）→ `{SDD_DIR}/review/qc.md` + `qc-consolidated.md`，或按 hotfix 路由跳过；`QC report path` 由 Assignment 具名指定（`N/A` 仅限显式 conversation-only review），coordinator 不得转录会话内容代写。
- **After `Request Changes` (default)**：**Targeted re-review** — 只派 raised blocking findings 的席位；各席原位更新**当前波次**的同一份报告（`## Revalidation`；首波 `qcN.md`，full tri 新波次后为对应 `qcN-rev2.md`），targeted **不另开波次**。命名 → **`mstar-artifacts/references/plan-files-and-reports.md`** § QC 触发时机。
- **Tri re-review**（仅显式 `--tri` override；默认单席或具名 risk lens）：仅当三席都有受影响 findings；`QC re-review: full tri-review` 只表示席位数，不扩大范围，且用新波次文件名（`qcN-rev2.md`、`qc-consolidated-rev2.md`）保留首波——targeted re-review 只在**当前波次**的报告原位更新。

> **On dsh:** the selected QC seats are read-only and settle in one round, so they run as fresh-context delegated children on that host's read-only fan-out channel; when the Assignment gives seats a report file (`QC report path`), the host routes them through a writable channel instead — channel mechanics, seat budget, and wake discipline are owned by `mstar-host` → `mstar-host/references/host-quirks.md` § `dsh` (with `workflow` unmounted, the one-`subagent`-per-seat fallback is unchanged).

> **Engine check:** run `mstar review seats <assignment-file> [--mode sdd|inline|targeted] [--risks <list|none>] [--handoffs <list|none>] [--tri "<owner>: <reason>"] [--reviewers <role1,...>]` (engine `selectReview`, `executionModeToN`, `assertTriIdentity`) to resolve the seat count and lens rows above and assert tri identity. `--risks` is required for `sdd`; `none` records that the round assessed none. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 席位身份与模型独立性门禁（PM 强制）

Tri override 的 **initial wave**：三个角色 ID 须为 `qc-specialist`、`qc-specialist-2`、`qc-specialist-3`，模型与宿主配置一致；映射错误 → `dispatch invalid`，重派。**Targeted re-review** 仅校验 Assignment 列出的席位。并行 QC 退化为同模型且无法修复 → `Unconfirmed`，默认不放行。

## Protected controls（选择不改变所有权）

`security` → dispatch gates 硬执行（声明 security risk 时另加 seat 2）；`permission` → host permission profiles 与 `roles.assignment.*` read-only refusals；`destructive-action` → 默认分支保护、`write_domain: control`、delivery merge lease 与 merge authorization；`compliance` → findings capture / `Findings cleanup` 与 unresolved-thread merge gate；`pm-acceptance` → primary PM（`readCompletionEvidence` 无通过 acceptance report 即拒绝完成）。seat 2 不再常设：`--risks none` 或具名列表就是替代它的记录决策。

## Findings 留档门禁（PM）

- Use the effective coordinator acceptance/cleanup configuration; absent cleanup is allow-residual. Leaf Assignments mirror it for evidence duties. Configuration remains revisable through ordinary prepare, never sealed by Assignment bytes → mstar-artifacts/references/status-and-residuals.md.
- **捕获契约（唯一权威）→ `mstar-project-governance`「Issue capture」**：QC 的 must-fix / 保留 findings 由**确认其结论的席位**落为 `{HARNESS_DIR}/store.db` 的 issue —— 计划内 `mstar plan issue-add`，计划外 `mstar issue add`；同一 finding 再次出现用 `mstar issue occurrence` 追加 occurrence，**不**新开第二个 issue。PM 席位在 consolidated 决策后捕获；leaf QC 席位**只回证据，不写 store**（本 skill 不复述捕获契约）。
- **`Findings cleanup: zero-residual`**（显式 opt-in）：可修的 **Warning / Suggestion / Critical** → **fix-now + targeted re-review**，**禁止**把可修项留为 open issue 后用 `Approve with residuals` 收口；**`nit`** 当场修或丢弃（不捕获）。仅**真 blocker-defer**（外部依赖 / 须下轮产品决策 / 用户本轮显式 defer + Durable Roadmap）可留 open，且**不含 `critical`**（不安全后果本次 merge 可达，见「Findings cleanup modes」）；`critical` 当场修复，或走显式 risk acceptance 并按 §4 关闭，**不得**作为批准遗留项。
- **`Findings cleanup: allow-residual`**（iteration Phase 2 / standalone / hotfix / inline 默认）：阻断项修复后仍有 **Warning / Suggestion** 或技术债 → 必须在离 InReview 前捕获为该 plan 的 **linked open issues**；**`Approve with residuals`** 仅当无 open **Critical**；PM 汇总结论与各报告面须披露 open 清单 —— 每条含 issue id + severity + 跟踪位置（close 面另含 blocker-defer 标记；无 open 时 `N/A — none open`）。
- **`severity`** 仅允许 `mstar-artifacts/references/status-and-residuals.md` 枚举。
- **关闭是独立授权动作**：只由 issue-store contract §4 的关闭权威执行（`resolved` / `waived` / `duplicate` / `superseded`；计划内 `mstar plan issue-close`）——捕获席位**不**自授关闭权，PM 不得把「已捕获」当作「已关闭」。
- 主 plan 仅作人类索引；不得作为唯一 SSOT。
- 未捕获确认 findings（`allow-residual`）或未清干净可修 findings（`zero-residual`）→ 不得进入 plan **Done**。

### Finding 关闭与验证

- After a fix, review/acceptance conclusions cite reproducible evidence; the primary `project-manager` closes the issue with verified disposition evidence under the issue-store contract §4.
- **`waived` / `duplicate` / `superseded`** 须在关闭证据里写清依据（`waived` 另需 PM + user/architect alignment）。

## PM consolidated 门禁（摘要）

Leaf reviewers apply verdict per **`mstar-roles/references/qc-specialist/report-template.md`**. PM **the current wave's consolidated report under `{SDD_DIR}/review/`** (naming → **`mstar-artifacts/references/plan-files-and-reports.md`** § Review bundle) synthesizes the selected seats' reports into one gate decision for implement fix waves and PM Acceptance gate, then records the durable summary in the main plan / store.db-backed plan row through public plan verbs. The consolidated decision also discloses the open-findings situation — the issue list + each severity + tracking location (`N/A — none open` when none) — per the **`Findings cleanup`** duties (`mstar-artifacts`「Findings cleanup modes」); capture itself follows **`mstar-project-governance`「Issue capture」**. Findings are advisory until that triage: seat findings are evidence, PM decides accept / reject / defer, and a candidate the default bar excludes (`references/review-responsibility-boundaries.md` § Default finding bar) is rejected without a fix wave.

### 覆盖语义（未提及 = 未审查）

- **未提及 = 未审查**：某 finding / severity 项 / 声明未被任何席位报告提及 → 不得在汇总中标记为已解决或通过；如实标注 `unreviewed`，仅对受影响项按需转 targeted re-review 或补充席位；不据此重审无关内容。
- **汇总层零注入**：consolidated 中每条发现可溯源到某 `qcN.md`；PM 不得在汇总层引入席位报告之外的新声明（PM 自身观察走独立 Status Update，不混入 gate 决策输入）。
- **Unconfirmed 传导**：任一席位 verdict = `Unconfirmed`（`report-template.md` 定义的证据通道失败态）→ gate 决策不得为 `Approve`——先补证据（重发 review-package / 修 diff 基线）再收敛；受影响席位走既有 targeted re-review 机制（同 `qcN.md` `## Revalidation` 原位更新 verdict），不新增 re-review 形态、不改 N 规则。

### 席位预算与截断（PM）

- **座次不放宽范围。** N=3 只增加视角：每个席位仍只审其 diff pack 与直接影响接口，预算也不因席位增加而变宽。PM 用 Assignment `budget` 收紧；默认与数字 SSOT → **`mstar-harness-core`** § 定向执行与验证边界。逐 limit 五要素（含 `review-seat-expansion` 与 PR-review tier caps，`capped` ≠ `timed_out`）→ **`mstar-harness-core/references/run-outcome.md`** § Per-limit facts。
- **截断报告保留 verdict。** 席位因触达预算而声明 `Truncated coverage:` 时，其 verdict 有效，PM **不得**因此升级为 `Unconfirmed`——`Unconfirmed` 仍是证据通道失败态（见上条传导规则）。
- **未覆盖范围不改写门禁。** 席位 verdict 只涵盖其已审范围：当 Assignment 范围未被完整覆盖时，**gate decision 不得为 `Approve`**。PM 二选一——把未覆盖范围按 targeted re-review 重新派发（席位在预算内补完），或显式收窄 `Review range` 并把收窄依据记入 `qc-consolidated.md` 后再收敛。截断范围仍按「未提及 = 未审查」在 `qc-consolidated.md` 中如实标注 `unreviewed`，PM 不重审无关内容来补全它。

> **Engine check:** run `mstar qc validate-report <report.md>` on each seat report (and `mstar dispatch validate <assignment-file>` for the Assignment-side round-bounding gate — `budget` + `return_shape` on review / audit rounds, plus the canonical **`task_budget`** capacity field on non-review / non-audit rounds; field guidance → `mstar-roles/references/project-manager/dispatch-and-assignment.md`; the review caps above are unchanged; engine `validateQcReport`). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 证据规则（PM · consolidated 输入）

- Critical 发现须含触发条件、影响范围、修复建议。
- 低置信度发现须含后续验证步骤。
- 跨任务重复模式应标记。

## Workflow

QC 编排主链：plan 全部 task 完成后 → PM 按 `mstar review seats` 的选择定座次（默认单席；具名 risk 追加 lens 席位；tri 为显式 override）→ 同一条消息发满所选席位（含 branch review-package + `{SDD_DIR}/review/qcN.md` report paths）→ 席位按 `mstar-roles/references/qc-specialist/report-template.md` 落盘 verdict → PM 汇总**当前波次**的 consolidated 决策（`{SDD_DIR}/review/`；命名与波次归属 → **`mstar-artifacts/references/plan-files-and-reports.md`** § Review bundle；覆盖语义：**未提及 = 未审查**；汇总层零注入）→ `Request Changes` 走 targeted re-review（**当前波次**报告的 `## Revalidation` 原位更新 verdict）→ findings 按 `Findings cleanup` 捕获为 issue / 按 §4 关闭 → durable summary 回写主 plan。

## References

- Leaf QC 执行（checklist / 报告模板 / 透镜）→ **`mstar-roles/references/qc-specialist/`**：本席执行 QC 检查、取报告模板或选透镜时打开
- 捕获契约（唯一权威）→ **`mstar-project-governance`「Issue capture」**
- Per-task review（L2，implement 波次内）→ **`mstar-sdd`**
- Review bundle 命名与 QC 触发时机 → **`mstar-artifacts/references/plan-files-and-reports.md`**：排 QC 波次或给 review 报告命名时打开
