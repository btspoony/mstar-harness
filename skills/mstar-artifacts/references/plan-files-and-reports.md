# Plan 文件与 Review Bundle 留档（Morning Star）

> **Load order**：使用前须已 Read **`mstar-harness-core`**（SKILL.md；worktree 与分支边界 → **`mstar-branch-worktree`**）。冲突以 **`mstar-harness-core`** 为准。

## Plan 文件（`{PLAN_DIR}/<name>.md`）
- **命名（推荐）**：`<plan-id>-<plan-name>.md`（例：`01-data-infrastructure.md`）。plan 的 `plan_id` / `title` / 内容权威是该 authored Markdown 文件本身（front matter + 正文）。
- **可选 run 关联**：多轨道或跨会话交付用 `mstar run init --id <run-id> --plan <plan-id>` 关联 ledger；run 状态读 `{RUNS_DIR}/<run-id>/ledger.json`（经 `mstar run status --run <id>`），不把运行状态写进 plan 正文当状态库。

## Edit attribution (process-local SSOT)
For each substantive edit, the local gitignored process record carries actual ISO-8601 edit time, editor seat, model **only if observable** (otherwise `unknown`), iteration/run identity, and edited scope. Record a correction at its actual correction time and disclose the prior unobserved edit; never backdate or infer another agent's model. Tracked plans and templates contain synthetic attribution only. Bounded verification checks the local record against edits; this is review-side judgment, **not** a status field, signature, or machine gate.

## Direct Contract and activated review bundles
The Direct Contract is the default for one PR / one write track: Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` → `Review-Once`. It needs no run ledger or `pm-acceptance.md` ceremony. `N >= 2` concurrent writers, stacked iterations, or cross-session recovery activate run tracking (`mstar run init` / `track` / `land`) for path ownership, merge order, and landing proof.

Only an activated review lifecycle uses `{SDD_DIR}/review/` as a gitignored, ephemeral process bundle. Do not repeat `<plan-id>` in report filenames; keep it in frontmatter.

| Type | Path relative to `{SDD_DIR}/review/` |
| --- | --- |
| Optional unified static review (no PR bot/offline only) | `code-review.md` |
| Activated PM Acceptance | `pm-acceptance.md` |
| Selected task review | `../task-N-review.md` |
| Implementer report | `../task-N-report.md` |

The `../` prefix is required for the last two rows: they live at `{SDD_DIR}` root. Implementer and reviewer reports never overwrite each other. Strict Review-Once gives PR-bot repositories zero local static seats after writing and prohibits local static re-review of bot-fix deltas after PR open; `mstar-inspector` + CI own that review. There is no formal plan-level multi-wave review seat or consolidation artifact.

When acceptance is activated, preserve a compact `## Review Gate Summary` and `## PM Acceptance Summary` in the main plan: scope, evidence pointers, result, applicability/gaps, blocking outcome, residual issue ids/severity/owner, and the explicit line `ADR: <path|none>` naming the implemented record when rationale must outlive the bundle (`skills/pm/references/acceptance.md`). A Direct Contract task records equivalent evidence in its task/PR completion.

## Residual findings（R#）索引与权威
- **Open 条目 SSOT** 是 collaboration issue store（字段与捕获契约 → `references/severity-and-findings.md` 与 `mstar-collaboration`「Issue capture」）。会话 handoff 与关闭以 issue 状态为准；跨 clone 须持久的决策提升入 tracked `{KNOWLEDGE_DIR}/` / `{SPECS_DIR}/`。
- **顺序**：1) PM 汇总去重；2) 立即 `mstar issue add` 捕获（复发用 `mstar issue occurrence`），保留 reviewer、report basename、finding id、review range 来源证据，可选 `mstar issue link` 关联 plan/iteration/pr/report 来源标签；3) **可选**在主 plan 写「Residual findings（索引）」，只复述 issue id + 短标题 + 决策摘要并注明权威查询用 `mstar issue list` / `mstar issue show`。只改散文而未捕获 issue 不算登记。

## 主 plan 内任务清单与 Done 标记
- **Checkbox 更新**：实施/文档/ops/architecture/prompt owners 只勾选有本人交付证据支撑的任务项；shared-control 角色把变更交回 PM。Read-only review 席位从不修改主 plan，由 `pm` 应用报告支持的更新；Completion Report 保留证据。Task checkbox ≠ plan completion：只有 primary PM 在门禁通过后签 `Done`。
- **Done 标记方式**：只写 front matter `status`（`Todo` / `InProgress` / `InReview` / `Done` / `Blocked`；无 `done_at`），不重命名文件（`DONE__<name>.md` 无效）。`status` 是 authored 计划状态；交付收口用 `mstar run archive` 写终态 ledger，互不替代。

## Run Close Out
前置条件：development 路线已验证 delivery merge（PR 路线由调用方核实远端合并事实，`mergeable` ≠ merged；iteration 全部 layer PR 合并且内容在 target 分支）；report-only 路线满足验收策略下的 PM Acceptance。固定顺序（HARD）：**Terminal write → Projection reconciliation → Cleanup handoff**。可跨会话执行；对已终态 run 重复 archive 拒绝 `run.already-archived`（不改写）。

1. **Terminal write**：`mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>` 把 `{RUNS_DIR}/<id>/ledger.json` 标为终态并原子重写 `ledger.md`（记录 outcome/reason/archivedAt）。活跃 `merge.lock` 拒绝 `run.merge-lock-active`（先 `mstar run status --run <id>` 查持有者解决）；存在未处置 Steering Memo 时 `mstar run land` / `mstar run archive` 拒绝 `coordination.steering-unresolved`；`--reason` 非空必填，`completed` 在 reason 写明已核实的合并证据。
2. **Projection reconciliation**：只把该路线实际拥有的投影对齐到已归档 ledger：① `{PLAN_DIR}` 主 plan front matter `status`（PM 标记；纯 report-only 无 run 时只更新 plan 与 issue）；② 仅 iteration：compass `## Plans` / `delivered` 标记与 milestone rollup（经 `mstar-collaboration`；iteration README 纯散文无登记行）；③ issue 视图如实反映 open/closed。**禁止**伪造 `Done` 或为对齐擅自关闭 open issue，**禁止**夹带新产品 commit（新修复另开 run）。
3. **Cleanup handoff**：物理清理（delivery worktree、本地/远端分支）是前两步之后**显式独立的一步**，从不自动执行；仅清理有 merge 证据支撑的资源（report-only 记 N/A）。守卫合同唯一权威 → **`mstar-branch-worktree`「Worktree / branch cleanup」**；清理前用 `mstar run status --run <id>` 与 `mstar worktree verify --entry --run <id>` 检查，squash 分支只走精确证明路径，**绝不** `git branch -D`；缺证明 → STOP → 保留残留。close 只查本地 ledger 终态，不代查远端 merge 或物理删除。

> **Engine check:** `mstar run status --run <id>`（只读 run ledger 与 Git 探针）。On `fail`/`refused`, fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
