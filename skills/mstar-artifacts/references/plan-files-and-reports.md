# Plan 文件与 Review Bundle 留档（Morning Star）

> **Load order（与其它 `mstar-*` skill 一致）**：依赖本 reference 排 review bundle / QC 波次前，须已 Read **`mstar-harness-core`** skill（SKILL.md；多 worktree 与 QC 单一 `HEAD` 见 **`mstar-branch-worktree`**）。冲突以 **`mstar-harness-core`** 为准。

## Plan 文件（`{PLAN_DIR}/<name>.md`）

每个 plan 的详细内容（任务清单、决策、Sign-off）。

**命名（推荐）**：`<plan-id>-<plan-name>.md`（例：`01-data-infrastructure.md`）。执行 plan 行的 `file` 字段填相对仓库根或 `{PLAN_DIR}` 下的实际路径。

**身份与路径权威**：plan 的 id / title / 文档路径来自 `{PLAN_DIR}` 内的 authored 文件本身，由 `listDocuments` / `getDocument` 按路径与 frontmatter 发现。ACTIVE 的 `execution_plans` 行承载 **prepare 时冻结的输入**：`id/title/file` 与 `metadata` 的 `primary_spec` / `spec_refs` / `iteration_compass` / `iteration_refs`，其 Git 事实（commit + repository-relative path + sha256）在 `execution_inputs.input_pin_json` 的 `GitInputPin` 中，**不是**可独立编辑的第二份登记。文档编辑不静默刷新在途输入，进度更新也不改写它。project 身份是 collaboration `projects` 行，不随 plan 登记。

## Edit attribution (process-local SSOT)

For each substantive edit, the local gitignored iteration/process record carries actual ISO-8601 edit time, editor seat, model **only if observable** (otherwise `unknown`), iteration/workflow identity, and edited scope. Record a correction at its actual correction time and disclose the prior unobserved edit; never backdate or infer another agent's model. Tracked plans and examples may contain synthetic attribution only, not real runtime paths, persons or model provenance. Plan QC and iteration close review the local record against edits and report omissions for correction; this is review-side judgment, **not** a status field, signature, author database or machine gate.

## Review bundle（`{SDD_DIR}/review/`）

QC/PM Acceptance 原始过程报告默认是 **ephemeral review bundle**，置于 `{SDD_DIR}/review/`（即 `{HARNESS_DIR}/sdd/<plan-id>/review/`）。该目录随 `{SDD_DIR}` gitignored，不作为长期 git 审计链。

**QC basename rule**：`{SDD_DIR}` 已含 `<plan-id>` — **do not** repeat it in report filenames. Put `plan_id` in YAML frontmatter only.

| 类型 | 文件名（相对 `{SDD_DIR}/review/`） |
|------|--------|
| QC 席位报告（`Execution mode: sdd`，每个所选席位；seat N → `qcN.md`） | `qc1.md`、`qc2.md`、`qc3.md` |
| Targeted re-review（更新**当前波次**同一份，`## Revalidation`） | 当前波次的 `qcN.md`（首波 `qcN.md`；full tri 新波次后为对应 `qcN-rev2.md`）；**不另开波次** |
| Full tri re-review 波次（新波次，首波保留） | `qc1-rev2.md` … `qc3-rev2.md`、`qc-consolidated-rev2.md` |
| QC 单席报告（**`inline` / hotfix 例外**） | `qc.md` |
| QC 汇总结论（**每种选择**；每波一份） | 首波 `qc-consolidated.md`，full tri 新波次 `qc-consolidated-rev2.md` |
| PM Acceptance report | `pm-acceptance.md` (or an explicitly chosen same-directory basename; named after its gate, not a seat) |
| L2 task review 报告（task review 被选中时；否则 `taskReview: none`，无 L2 报告） | `../task-N-review.md` |
| Implementer 报告（**`Execution mode: sdd`**） | `../task-N-report.md` |

后两行的 `../` 是**必需**前缀：这两份 artifact 落在 `{SDD_DIR}` 根，**不在** review bundle 内。按上表表头解析，`../task-N-review.md` = **`{SDD_DIR}/task-N-review.md`**，`../task-N-report.md` = **`{SDD_DIR}/task-N-report.md`**；漏掉该前缀（即让它们落在 `{SDD_DIR}/review/` 下）就是错误解析。两者由不同角色写、互不覆盖：implementer 始终写 `task-N-report.md` —— 它是 L2 的**输入**，永不被 L2 覆盖，也不能充当独立审查；被选中的 fresh L2 task reviewer 写 `task-N-review.md`（仅当该轮选择 task review 时；选中后不是可选、也不是只留在对话里）。**不存在**接受任一 basename 的 fallback。

**Active wave 归属**：gate 只读**当前波次**的 consolidated 决策（每波一份，见上表）——上一波的 `qcN.md` 与 `qc-consolidated.md` 只作历史，不并入新决策；durable `QC inputs` 与该波次 consolidated 的 active-wave 声明指向同一份。

PM Acceptance always lands its AC → evidence → result report; report procedure and template → `mstar-roles/references/project-manager/acceptance.md`. Report-only delivery does not waive landing.

## SDD 运行时（不入 reports）

Per-task briefs, implementer reports, review diffs, branch review packages, and QC/PM Acceptance bundle files live under **`{SDD_DIR}`** (`mstar-conventions`). Gitignored. Main plan may index `{SDD_DIR}` / `{SDD_DIR}/review/` paths only — do not paste SDD bodies or raw QC/PM Acceptance reports into plan markdown.

Plan template with Global Constraints / Interfaces → **`templates/plan.main.md`**.

## QC 模式（L3 plan 级）

职责分层 L1–L4 → **`mstar-review-qc/references/review-responsibility-boundaries.md`**。bundle basename 见上表；触发时机与 re-review 波次见下节 **§ QC 触发时机**。

## Durable summaries（主 plan / status）

Raw bundle files may disappear after the working context is gone. Before Done, PM must preserve the durable decision surface:

- Main plan `## Review Gate Summary`:
  - `Decision`: `Approve` | `Approve with residuals` | `Request Changes` | `Needs Discussion`
  - `Review range / Diff basis`
  - `Review bundle`: `{SDD_DIR}/review/`
  - `QC inputs`: the **active wave's** selected seat reports (`qc1.md`… / `qc.md`; `qcN-rev2.md` in a full tri re-review wave) + that wave's consolidated decision (`qc-consolidated.md`, or `qc-consolidated-rev2.md`)
  - `Task reviews`: compact per selected task review — task number + review range + earned `Task quality` + report pointer (`task-N-review.md` → `{SDD_DIR}/task-N-review.md`); `N/A — none selected` otherwise. The pointer names the L2 report, never the implementer's `task-N-report.md`
  - `Blocking result`: fixed / none / deferred with reason
  - `Residual findings`: each open issue — id + short title + issue severity + store tracking location + owner/target + blocker-defer flag (`N/A — none open` when none)
  - `Compound disposition`: `created` | `updated` | reasoned `skipped` (`N/A — report-only`) — appended after `Done` by the per-plan compound step; it does not amend the engine completion payload
- Main plan `## PM Acceptance Summary`:
  - acceptance owner: primary project-manager; completion carrier `acceptance` (gate value `pm-acceptance`; the member name is the wire spelling, not a report filename)
  - compact per-goal/AC provenance (goal item → AC → task → evidence record) with declared evidence type, result, applicable revisions and coverage/gaps; disputed outcomes kept against their original revisions; independent-review coverage recorded with its reason — unresolved as `missing`, `truncated`, `abstained` without a human rating or `cross-family-unavailable` (a reviewer limit reported as `cross-family: unavailable`), covered as `human-rated`, with a reference to that rating, where a human rating exists on the same evidence; exact report pointer (`pm-acceptance.md` → `{SDD_DIR}/review/pm-acceptance.md`)
  - evidence reused versus newly executed bounded checks, with provenance preserved and the accepted decision unchanged by reuse; what each coverage state means, what it leaves unsupported and how it recovers stay owned by `mstar-roles/references/project-manager/acceptance.md` § Coverage and stopping
  - related issue dispositions and verification evidence
- `{HARNESS_DIR}/store.db` linked issues: open-item machine SSOT (`mstar issue list` / `mstar issue show`); legacy `projects/<id>/residuals.json` registers are migration history only (no reader in the 6.0 release candidate rc.2; migrate on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading).

The durable summary is not a paste of raw reports. It is a small gate record sufficient for handoff after `{SDD_DIR}` is unavailable. The `Compound disposition` line is the one post-`Done` append: it records the authored outcome on a development plan without amending the engine completion payload.

Decision rationale that must outlive the plan is not a durable-summary body: it is written as an ADR (contract: `mstar-doc-corpus/references/adr.md`). `## Review Gate Summary` carries the pointer — `ADR: <path>` or `ADR: none` — filled before `Done`, so a named record already exists in the delivery branch when PM Acceptance reads it; Acceptance checks both the line and the record's presence. This is the plan-level judgement for every plan, iteration or standalone; iteration close only re-checks freshness and supersession for records already named. A plan whose deliverable is the proposal itself points at a `proposed/` record; the change that implements such a record promotes it to `implemented/` before that plan's `Done`, and its pointer follows the new path.

## Residual findings（R#）：权威在哪、和主 plan 谁先谁后？

- **Open 条目的单一事实来源（SSOT）**是 **`{HARNESS_DIR}/store.db` 的 plan-linked issues**（canonical → `mstar-artifacts` SKILL.md；字段 → `references/status-and-residuals.md`）。会话 handoff、关闭流程以 issue 状态为准；历史 project register 仅作迁移历史，任何 authority 状态下都不是写目标。**跨 clone** 须持久的 finding 须提升入 tracked `{KNOWLEDGE_DIR}/` / `{SPECS_DIR}/` 等。
- **推荐操作顺序**（避免报告与 store 两套身份漂移）：
  1. PM 读完 review bundle 并完成去重合并；已有 issue 复用身份，重复出现追加 occurrence。
  2. **立即**经 `mstar plan issue-add`（计划内）或 `mstar issue add` 捕获，保留 reviewer seat、bundle basename、finding id 与 review range 等来源证据；以回执 issue id 追踪，不写 register。
  3. **可选**：主 plan 增加「Residual findings（索引）」，仅复述 issue id + 短标题 + 决策摘要，注明「**权威列表见 store 的 plan-linked issues（`mstar issue list` / `mstar issue show`）**」。
- **不要**把主 plan 当作唯一登记处：仅更新散文而未捕获 issue，下一任 agent 无法继承权威债务状态。

## QC 触发时机（单 plan · 多 batch）

- **默认（SDD）**：同一 **`plan_id`** 下，交付完成后对**集成交付物**做一次 plan QC（默认单席 `qc1.md`；具名 risk 追加其 lens 席位；tri 为显式 override），**每种选择**都写该波次的 consolidated 决策（命名与波次归属 → § Review bundle）。**不要**在每个中间 batch 重跑完整波次。
- **单席例外**：`Execution mode: inline` / hotfix → 交付完成后 **一次** `qc.md`（`QC mode: single`）。
- **batch 之间**：依赖实现方（`fullstack-dev*` / `frontend-dev` / `ops-engineer`）按 **`mstar-coding-behavior`** 提供完成证据、主 plan 任务勾选与 PM 协调；需要书面中间意见时，用对话、主 plan 批注或**非完整波次**的定向检查（如单审、架构 review），**不**默认等同「又一轮完整 QC 波次」。
- **After `Request Changes` (default — targeted re-review)**：PM maps each **blocking** finding to the QC seat that raised it (`source` on R#, consolidated table, or the originating `qcN.md` / `F-###`). Dispatch **only** those reviewers (`QC re-review: targeted — reviewers: qc-specialist, qc-specialist-2, …`). Each re-reviewing QC **updates the current wave's** bundle file (`qc1.md` / `qc2.md` / `qc3.md`, or its `-rev2` counterpart after an explicit `--tri` full tri wave) in place (add `## Revalidation`, refresh verdict / `generated_at`); **do not** start a new wave for targeted re-review. PM **updates the current wave's** consolidated file and durable plan summary.
- **Three-seat re-review**（仅显式 `--tri` override；默认单席或具名 risk lens）：Only when all three seats have affected findings; Assignment may state **`QC re-review: full tri-review`** for the seat count. Each reviews only its findings and fix delta, never unchanged scope; use **new bundle basenames** (`qc1-rev2.md` … `qc3-rev2.md`, `qc-consolidated-rev2.md`) so wave-1 files stay distinct; PM states **active wave** in consolidated decision and durable plan summary. See `mstar-review-qc` · `mstar-dispatch-gates`.
- **显式例外**：仅当用户与 PM 书面同意**中间门禁**时，在 Assignment 写清 **`QC gate: incremental — <scope>`**（或等价），并仍须保证该次 QC 的 **`plan_id` + `Review range` / `Diff basis`** 三份一致；**优先**用 `{SDD_DIR}/review/<scope>/` 子目录，避免与终局 `qc1..3.md` 混名。
- **同仓多 worktree 并行 dev**：**推荐**在排各 batch / 各轨 worktree 前确立 **plan 集成分支** 与各轨 topic 线及 **merge 靶**（见 `mstar-branch-worktree` **「推荐默认编排：先建 plan 集成分支，再挂各 worktree」**）。**多 `plan_id` 同属一条 `primary_spec`（Spec 文档）时**：该「集成分支」在计划语义上即 **Spec 集成分支**；各 Plan 的 topic 分支 **merge 回 Spec 集成分支**，**全部 Plans 完成后** 向显式 `target_branch` **走 PR**，见 `mstar-conventions` SKILL.md **「Spec 驱动的分支模型」**。终局（或增量）QC 派单前，PM 仍须满足 **单一待审 `Working branch` / `HEAD`** 或已按上条 **拆 scope**；**不得**假设「整 plan 一次 QC」可只靠某一个开发 worktree 路径覆盖未合并的其他并行轨。

### 多 `plan_id` 同时 `InReview`（PM 编排）

- **流程**：实现完成 → 该 **`plan_id`** 进入 **`InReview`** → **plan QC（所选席位，仅针对该 plan 的 `Review range`）** → PM consolidated → **PM Acceptance** → **`Done`**。**禁止**在多个 `plan_id` 已 `InReview` 的情况下，只推进新实现、不派 QC，或把多个 plan 的变更**伪装成**一套 QC 字段（单一 `plan_id` / 单一 diff 范围覆盖多 plan）。
- **并行 vs 串行**：不同 `plan_id` **相互独立**时，可 **并行**派发多组 QC（每组各自的 Assignment 与 `{SDD_DIR}/review/`）；若有真实依赖需串行，须在 Status Update 写明依赖与顺序——**每组仍须按其选择完成 plan QC + PM Acceptance**，不是「一个大 QC」混审。
- **读 skill**：书写或派发 QC 相关 Assignment 前，PM **必须** Read **`mstar-review-qc`**（编排与 residual）；leaf `qc-specialist*` → **`mstar-roles/references/qc-specialist/`**。见 `mstar-conventions` SKILL.md **QC pre-dispatch gate**。

**QC 落盘与宿主权限**：`qc-specialist` / `qc-specialist-2` / `qc-specialist-3` 在支持路径白名单的宿主上，默认 **仅可** 写入或编辑 Assignment 指定的 **`{SDD_DIR}/review/`** 下 **`.md`**。权限范围应按 Assignment 的绝对报告路径配置；worktree 默认根为 `<parent-of-repo-root>/{repo-basename}.worktrees/`（repo root 为 Git top-level 的 realpath），不据此假定任何相对权限 glob 的解析基准或覆盖范围。报告文件**必须**以 YAML **frontmatter** 开头（键见各 QC agent 提示词）。

**QC 报告与 Git**：默认 raw QC/PM Acceptance bundle **不**执行 `git add` / `git commit`。PM 将 durable gate summary 写入主 plan（authored artifact；默认 gitignored），并在当轮捕获/关闭 store 中的 plan-linked issues。**跨 clone 须持久的** finding 或决策须提升入 tracked `{KNOWLEDGE_DIR}/` / `{SPECS_DIR}/` 或 `{HARNESS_DIR}/AGENTS.md` — **勿**默认 `git add` `status.json` / `workflows/` / `notes/` / `plans/`。若项目显式 opt-in 跟踪审计报告，在 Assignment 写 `Review archive mode: tracked reports` 并使用项目 allow rules。PM 提交显式 opt-in 的 tracked reports 时仅用已配置身份；身份缺失或失败则 **Blocked**，不得编造或逐次提交覆盖身份 → `mstar-roles/references/_shared/leaf-executor-core.md`「Git NEVER (repo writes)」。

## 主 plan 内任务清单（Markdown checkbox）

- **Who updates:** implementation/ops/product/architecture/prompt owners update only their delivered task checkboxes when authorized; shared-control assignments return checkbox changes to PM instead of editing shared plans. Completion Reports retain the supporting evidence.
- **范围**：**只勾选与当前任务直接对应、且已由本角色交付证据支撑的条目**；不得代为勾选他人负责或未完工项。若正文用分段、Owner 或角色标签区分任务，以 Assignment 与文内约定为准。
- A task checkbox is not row closure. Only the primary PM signs off and writes plan `Done`; other status changes remain subject to Assignment and lifecycle authority.
- **`qc-specialist*`**：**不得**修改主 plan（宿主仅允许 Assignment 指定的 review bundle `.md`）；审查结论落在 `{SDD_DIR}/review/` 内。若主 plan 需新增或勾选与审查相关的条目，由 `project-manager` 或 Assignment 明确授权的角色据报告回写。
- **只读角色**：不直接改主 plan；将建议交给 `project-manager` 代为更新清单。

Plan front matter 与执行行必须保持一致；不一致时以 store plan 行状态为准，尽快纠正 front matter 或经公共动词追加 notes（`workflows/<id>/notes.jsonl`）。

## Done 标记方式

完成标记只写 plan front matter 的 `status`（`Todo` / `InProgress` / `InReview` / `Done` / `Blocked`；无 `done_at` 字段）；不重命名文件，`DONE__<name>.md` / `<name>.done.md` 不是标记方式。

执行状态经 `mstar plan done` 等公共 plan 动词写入 store；完成交付尾段后由 `mstar workflow close` 收口 root register。不要手写 root `status.json` 或 workflow snapshot；它们是 migration sources / retained history，不是执行权威。主 plan 标记不是执行状态权威。
