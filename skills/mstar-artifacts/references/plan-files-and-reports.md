# Plan 文件与 Review Bundle 留档（Morning Star）

> **Load order（与其它 `mstar-*` skill 一致）**：依赖本 reference 排 review bundle / QC 波次前，须已 Read **`mstar-harness-core`** skill（SKILL.md；多 worktree 与 QC 单一 `HEAD` 见 **`mstar-branch-worktree`**）。冲突以 **`mstar-harness-core`** 为准。

## Plan 文件（`{PLAN_DIR}/<name>.md`）

每个 plan 的详细内容（任务清单、决策、Sign-off）。

**命名（推荐）**：`<plan-id>-<plan-name>.md`（例：`01-data-infrastructure.md`）。执行 plan 行的 `file` 字段填相对仓库根或 `{PLAN_DIR}` 下的实际路径。

**身份与路径权威**：plan 的 id / title / 文档路径来自 `{PLAN_DIR}` 内的 authored 文件本身，由 `listDocuments` / `getDocument` 按路径与 frontmatter 发现。ACTIVE 的 `execution_plans` 行承载 **prepare 时冻结的输入**：`id/title/file` 与 `metadata` 的 `primary_spec` / `spec_refs` / `iteration_compass` / `iteration_refs`，其 Git 事实（commit + repository-relative path + sha256）在 `execution_inputs.input_pin_json` 的 `GitInputPin` 中，**不是**可独立编辑的第二份登记。文档编辑不静默刷新在途输入，进度更新也不改写它。project 身份是 collaboration `projects` 行，不随 plan 登记。

## Edit attribution (process-local SSOT)

For each substantive edit, the local gitignored iteration/process record carries actual ISO-8601 edit time, editor seat, model **only if observable** (otherwise `unknown`), iteration/workflow identity, and edited scope. Record a correction at its actual correction time and disclose the prior unobserved edit; never backdate or infer another agent's model. Tracked plans and examples may contain synthetic attribution only, not real runtime paths, persons or model provenance. Bounded verification and iteration close review the local record against edits and report omissions for correction; this is review-side judgment, **not** a status field, signature, author database or machine gate.

## Direct Contract and activated review bundles

The Direct Contract is the default for one PR / one write track: Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` (default model) → `Review-Once`. It requires no `store.db`, `plan run`, `sdd workspace`, or `pm-acceptance.md` ceremony. `N >= 2` concurrent writers, stacked iterations, or cross-session recovery activate the Coordination Ledger for path ownership, interface splits, merge order, Steering Memos, and checkpoints only.

Only an activated lifecycle uses `{SDD_DIR}/review/` as a gitignored, ephemeral process bundle. Do not repeat `<plan-id>` in report filenames; keep it in frontmatter.

| Type | Path relative to `{SDD_DIR}/review/` |
| --- | --- |
| Optional unified static review (no PR bot/offline only) | `code-review.md` |
| Activated PM Acceptance | `pm-acceptance.md` |
| Selected task review | `../task-N-review.md` |
| Implementer report | `../task-N-report.md` |

The `../` prefix is required for the last two rows: they live at `{SDD_DIR}` root. Implementer and reviewer reports never overwrite each other. Strict Review-Once gives PR-bot repositories zero local static seats after writing and prohibits local static re-review of bot-fix deltas after PR open; `mstar-inspector` + CI own that review. There is no formal plan-level QC seat, wave, or consolidation artifact.

When lifecycle authority is active, preserve a compact `## Review Gate Summary` and `## PM Acceptance Summary` in the main plan: scope, evidence pointers, result, applicability/gaps, blocking outcome, residual issue ids/severity/owner, and an ADR pointer when the rationale must outlive the bundle. Procedure → `skills/pm/references/acceptance.md`. A Direct Contract task records equivalent evidence in its task/PR completion without this ceremony.

## Residual findings（R#）：权威在哪、和主 plan 谁先谁后？

- **Open 条目的单一事实来源（SSOT）**是 **repository collaboration issue store 的 plan-linked issues**（canonical → `mstar-artifacts` SKILL.md；字段 → `references/status-and-residuals.md`）。会话 handoff、关闭流程以 issue 状态为准；历史 project register 仅作迁移历史，任何 authority 状态下都不是写目标。**跨 clone** 须持久的 finding 须提升入 tracked `{KNOWLEDGE_DIR}/` / `{SPECS_DIR}/` 等。
- **推荐操作顺序**（避免报告与 store 两套身份漂移）：
  1. PM 读完所选审查证据并完成去重合并；已有 issue 复用身份，重复出现追加 occurrence。
  2. **立即**经 `mstar plan issue-add`（计划内）或 `mstar issue add` 捕获，保留 reviewer、bundle basename、finding id 与 review range 等来源证据；以回执 issue id 追踪，不写 register。
  3. **可选**：主 plan 增加「Residual findings（索引）」，仅复述 issue id + 短标题 + 决策摘要，注明「**权威列表见 store 的 plan-linked issues（`mstar issue list` / `mstar issue show`）**」。
- **不要**把主 plan 当作唯一登记处：仅更新散文而未捕获 issue，下一任 agent 无法继承权威债务状态。

## 主 plan 内任务清单（Markdown checkbox）

- **Who updates:** implementation/ops/product/architecture/prompt owners update only their delivered task checkboxes when authorized; shared-control assignments return checkbox changes to PM instead of editing shared plans. Completion Reports retain the supporting evidence.
- **范围**：**只勾选与当前任务直接对应、且已由本角色交付证据支撑的条目**；不得代为勾选他人负责或未完工项。若正文用分段、Owner 或角色标签区分任务，以 Assignment 与文内约定为准。
- A task checkbox is not row closure. Only the primary PM signs off and writes plan `Done`; other status changes remain subject to Assignment and lifecycle authority.
- **Read-only review seats** never modify the main plan or product checkout; `pm` applies report-backed plan updates.
- **只读角色**：不直接改主 plan；将建议交给 `pm` 代为更新清单。

Plan front matter 与执行行必须保持一致；不一致时以 store plan 行状态为准，尽快纠正 front matter 或经公共动词追加 notes（`workflows/<id>/notes.jsonl`）。

## Done 标记方式

完成标记只写 plan front matter 的 `status`（`Todo` / `InProgress` / `InReview` / `Done` / `Blocked`；无 `done_at` 字段）；不重命名文件，`DONE__<name>.md` / `<name>.done.md` 不是标记方式。

执行状态经 `mstar plan done` 写入 store；交付尾段完成后由 `mstar workflow close` 收口（不手写 `status.json`/snapshot；主 plan 标记不是执行状态权威）。
