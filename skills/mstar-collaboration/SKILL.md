---
name: mstar-collaboration
description: "Single authority for repository-scoped collaboration: issue capture/disposition and issue batch, repository milestones, optional 0..1 Linear binding, local dated notes boundary, and the mode entry to Linear mirror sync or remote provider collaboration."
---

# mstar-collaboration（仓库协作权威：issues + milestones + binding + mirror/remote）

## Load Order

Read `mstar-harness-core` first. Paths → `mstar-conventions`; field semantics → `mstar-artifacts/references/status-and-residuals.md`. Mode references: Linear mirror sync → `references/linear-mirror.md`; `remote` provider-authoritative checkout → `references/remote-provider.md`.

## Scope

仓库是唯一 collaboration scope：没有 project 层级、项目行、project 选择器或 `_default` 归属。milestone 与 issue 的权威是仓库级 collaboration 记录（→ § Milestone / § Issue capture）；本地研究 notes 与 handoff 写到 `{NOTES_DIR}`（默认 `{HARNESS_DIR}/notes/`，`.mstarc` `notes_dir`），约定 `{NOTES_DIR}/YYYY-MM-DD/<slug>.md`，create-only、gitignored、无 DB 表、无 frontmatter schema、无 engine gate。legacy file-era `projects/<id>/residuals.json` registers are migration history only: the current build has no reader or writer, and the published prior release line pre-upgrade bridge is documented in `docs/migration-6.0.md`; legacy `projects/<id>/references/` research moves to `{NOTES_DIR}`, never into the three-layer corpus. iteration / plan / document 的 identity 与路径来自 Git 文件本身（路径 + frontmatter，`listDocuments` / `getDocument`），不登记在 `{HARNESS_DIR}/store.db`；结构化目标与 issue 关联（→ 下两节）不写文件正文权威。

## Mode dispatch

- **`local` / `mirror`** — local issue/milestone/binding work uses this page; to mirror local issues to Linear or ingest Linear state back, open `references/linear-mirror.md`.
- **`remote`** — a provider-authoritative checkout binds provider scope, observes, adopts, dispatches queued effects and migrates through `references/remote-provider.md`. A `local`/`mirror` checkout has no checked remote selector.

## Repository Linear binding（0..1 可选）

- 仓库到 Linear Project 的镜像绑定是单例 collaboration authority：local/mirror 的 `repository_binding` 行，remote 的 singleton bound provider scope。旧 project 命令家族已删除；唯一绑定面是 `mstar store collaboration bind --harness <absolute-path> --provider linear --remote-project <name-or-id> --operation <id> [--expect-store <n>]`，workspace/team 来自仓库 `.mstarc [linear]` block；只读检查用 `mstar store collaboration show --harness <absolute-path>`（无绑定时给出 `linear.binding-absent`）。没有 binding 的仓库照常使用 local/mirror issue 与 milestone；文档不是 binding 行，也没有登记路径。

## Milestone（结构化路线目标）

- **唯一机制**：仓库路线的结构化目标是 collaboration 存储的 milestone 记录 + `issues.milestone_id` 关联——milestone 行在 user-level collaboration 库（`<user home>/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`，以 `mstar harness paths` 输出的 `dbPath` 为准）的仓库级 `milestones` 表（ordinal 与 name 仓库内唯一），local / mirror / remote 三种模式同一落点、无模式分支，不在 `{HARNESS_DIR}/store.db`；local 与 mirror 下该库即权威，remote 下权威是 singleton bound provider、该库是可重建的 observation。`mstar milestone add | update` 写元数据（name / effort_sessions / ordinal / status，CAS 于 store revision；`effort_sessions` 的估算口径与量表 → **`mstar-conventions/references/effort-estimation.md`**，本 skill 不复述）；`mstar milestone assign` 是 issue milestone 归属（`issues.milestone_id`）的唯一设置/变更面（explicit move / clear），授权与 `mstar issue` 直连写入一致：`--actor` 须为 `project-manager` 席位，并以 `--expect-issue` / `--expect-store` 对 issue 与 store revision 做 CAS（同一写事务内校验），不需要 workflow session，也不接受 `--session-id` / `--session-ref`；跨仓库移动走独立的 `mstar issue move --to-authority <repo-key> --payload '{"reason":"..."}'`，与 milestone 归属无关；`list | status` 只读并给出 open / resolved / other-retired rollup。动词与标志以 `mstar milestone --help` 为准，本 skill 不复写。
- **交付判定**：`delivered` 的必要条件是至少一个关联 issue 且零 open（同事务校验）；交付只经显式状态变更，从不自动触发，也从不关闭 issue。retired（waived / duplicate / superseded）≠ resolved，rollup 分列展示，不把退役计成已完成工作。

## Issue capture（collaboration lane）

**本节是 capture duty 的唯一权威**：下方两段是 issue-store contract §6 的规范文本（逐字）；其余 skill（`mstar-artifacts` / `mstar-audit` / `mstar-review-qc` / `mstar-audit/references/pr-review.md` / `mstar-harness-core`）只做指针引用，**不复述**本契约。引文中的 §4 / §7 指该契约的「Lifecycle and closure authority」与「Migration, activation and retirement」两节。

> A confirmed finding becomes an issue in the collaboration lane (`collaboration.db`, or the bound provider under `remote`) at the moment it is confirmed — before, and independently of, any decision to plan it. Capture records **evidence** (source identity, location, observed behaviour, discovery time) and never a disposition; **disposition is a separate authorized act** per §4. A recurrence of a confirmed finding **appends an occurrence** to the existing issue — deduplication is by source identity + root cause, never by title — and never opens a second issue. Issues are plan-independent: they exist before, during and after any plan; only the closure authorities in §4 retire one.

**授权（谁捕获）**

> The seat that owns the confirmed outcome captures it: the PM seat (dispatch/consolidation, QC tri, iteration close) and the main agent of a PR-review round at Stage 3 synthesis. Leaf audit/QC seats **return evidence and never write the store** (survey §7 step 4). Capture goes through the `mstar issue` verbs; flags live in `--help` and are never restated in skill texts.

- 计划内捕获走 `mstar plan issue-add`（仍在活跃 plan session 内），计划外确认发现走 `mstar issue add`；同一 finding 再次出现用 `mstar issue occurrence` 追加 occurrence —— **不**新开第二个 issue。所有 `mstar issue` 写动词（包括 `link`）均为 actor-only store write（`--actor` + `--operation-id`）；每个写入都要求 payload（`--payload` 或 `--file`），而 `triage`、终态处置和 `link` 的 row-CAS 均要求 `--expect`（缺失时 `issue.revision-conflict`）；具体选项以各命令组 `--help` 为准。
- **批量事务（一个 verb）。** `mstar issue batch --file <manifest|-> --actor project-manager [--operation-id <id>]` 在一个 collaboration 事务里执行全部七种可组合变更：`add`、`occurrence`、`triage`、`close`、`reopen`、`link`、`assign-milestone`（intra-repository `move` 已删除）。它是 local/mirror 写入面；remote checkout 在开 lane 前拒绝 `collaboration.mode-unavailable`（remote 批量迁移走 `references/remote-provider.md` § Remote batch migration，不在本页）。`id` 是可读 id、`mstar:issue:<uuid>` 或前序 `add` 的 `$<index>`；`expect` 是逐 issue revision 守卫；manifest 含 `assign-milestone` 时 `expectStore` 必填且属于 replay identity。结构错误在开 lane 前一次报完（`details.errors[].index/op/path/code`）。Replay 是 batch 级：同一 operation id + 同一 manifest 返回记录 receipt；不同 manifest 拒绝 `store.operation-conflict`。任一 item 失败回滚全部 item 与 receipt，refusal 保留 body 的 code 并附 `{index, op, issueId}`；`operations` 为 1–100。manifest 形状以 `mstar schema --command issue.batch` 为准，不在此复述字段。
- **删除 = obsolete 关闭。** `delete` 不是 op，也不是别名：退役 issue 用 `{op: "close", disposition: "obsolete", evidence}`——append-only transition，要求非空 reason 与至少一条 removal reference，保留全部 occurrence/transition/relation 且可 reopen。
- **捕获 ≠ 处置**：关闭是独立授权动作，只由契约 §4 的关闭权威执行（`mstar issue close | waive | duplicate | supersede`，计划内 `mstar plan issue-close`）；捕获席位**不**自授关闭权。`mstar issue link` 的 plan/iteration target 作为来源标签记录，不做目标存在性校验。
- **激活边界**：collaboration lane 的 issue store 接受普通捕获/查询并作为唯一权威，仅在 ACTIVE authority 下 —— staged issue store 会被拒（`store.not-active`）；file-era register cutover 已退役，保留的历史输入按 `docs/migration-6.0.md` 的前代版本线 bridge 处理。
- issue 与 plan 解耦（plan 外的确认发现同样可捕获）；store 的路径与权威分界 → **`mstar-conventions`**。

Payload authoring: consult `mstar-harness schema CaptureInput` for `issue add`, `OccurrenceInput` for recurrence, `IssueTriage` for triage, `ClosureEvidence` for each terminal disposition, and `IssueLink` for provenance/relation links. The schema lists required and disposition-specific fields; the verb's help supplies flags. Prepare complete JSON from observed evidence before writing, never guess a minimal payload through successive refusal messages. The actor and intended operation are not derivable from the payload and remain explicit.

## File-era residual registers（historical migration source）

Legacy `projects/<id>/residuals.json` registers are migration history, not live authority: the current build has no reader or writer for them, and open items live in the repository issue store (→ § Issue capture). A repository still holding file-era registers follows the published prior release line pre-upgrade bridge in `docs/migration-6.0.md` before upgrading.

Live capture and closure use § Issue capture and contract §4 closure authority; PM Acceptance owns verification/disposition for all plans, with specialist evidence as needed. Severity, cleanup and issue closure → **`mstar-artifacts`** `mstar-artifacts/references/status-and-residuals.md`; acceptance → **`mstar-roles/references/project-manager/acceptance.md`**.


### Findings cleanup（与 Assignment 联动）

- Cleanup mode（`zero-residual | allow-residual`，默认 `allow-residual`）由 `mstar plan prepare` 配置记录（`mstar roles dispatch` 输出同名派生默认值，不作 Assignment front matter 键）；迭代 Phase 2 默认 `allow-residual`。
- `allow-residual`（默认）：仅 unresolved **critical** 阻止 Approve；离 InReview 前须把每条剩余 open finding 捕获为**本 plan 的 linked open issue**（machine-enum `severity`），并在各决策面披露（issue id + severity + 跟踪位置；close 面另含 blocker-defer 标记）—— 捕获与披露职责全文 → **`mstar-artifacts`**「Findings cleanup modes」。
- `zero-residual`（显式 opt-in）：可修 findings 当轮 fix → re-review 清干净；仅真 blocker 可 defer 且须已在可追踪载体（milestone 或 issue）登记后续路线（`critical` 不属 defer —— 定义 → **`mstar-artifacts`**「Findings cleanup modes」）；`nit` 必须当场修或删；waived/risk-accepted 必须关闭，不得留 open。
- mode 全文与 enforcement → **`mstar-artifacts`** `mstar-artifacts/references/status-and-residuals.md`（「Findings cleanup modes」+ 其 engine check）。

## Workflow

1. 确认仓库 scope：仓库是唯一 collaboration scope，milestone/issue 直接仓库级读写；需要 Linear mirror 时以 `mstar store collaboration show` 检查单例 binding，缺失则经 `mstar store collaboration bind` 绑定。
2. 路线目标：结构化目标建 milestone 并显式关联 issue（§ Milestone），不用文件 stub 表达状态。
3. 捕获 finding：单条走 § Issue capture 的 issue 动词（计划内 `mstar plan issue-add`，计划外 `mstar issue add`）；同一原子事务的多条变更（含 add → link/triage/close 组合）走 `mstar issue batch`；register 是迁移历史，**不再**是写入目标。
4. 关闭：由契约 §4 的关闭权威执行（`mstar issue close | waive | duplicate | supersede`，计划内 `mstar plan issue-close`）；批量退役/删除走 `close` + `disposition: obsolete`，从不删除行。
5. 汇总：`mstar issue tech-debt` 打印 collaboration lane 的 open-issue rollup（`total_open` / `by_severity`）。

## Decision Rules

- **Issue store only**: new captures write issues (→ § Issue capture); historical registers remain read-only and must never be dual-written.
- **Batch 原子性与 delete 语义**：`issue batch` 的单事务是原子边界（1–100 ops，batch 级 replay 幂等），不做逐 item 尽力而为；`delete` 不在 op vocabulary 中，退役只经 `close` + `disposition: obsolete`——两者都不产生第二套写路径。
- **fail-loud handoff**：捕获前必须过 engine 校验；malformed → reject + rewrite，绝不静默降级写入。
- **severity 是机器字段**：QC 报告的 Critical / Warning / Suggestion 是**章节标题**，不得逐字抄入 JSON `severity`。
- **仓库级唯一 scope**：所有流程（单 plan、hotfix、iteration）统一走仓库 issue store，无 `project_id` 或 `_default` 分支，字段与关闭权威不变。

## Evidence

正确结果 = milestone 写入返回 receipt（同请求 replay 幂等、冲突/stale 拒绝且无变更），`mstar milestone list | status` 的 rollup 与 store 一致；`mstar plan findings-cleanup <plan-id>` 按 Assignment mode 绿、`mstar issue tech-debt` 输出与仓库 open issues 一致。拒绝「仅对话声称」。

## References

- **`mstar-artifacts`**（`mstar-artifacts/references/status-and-residuals.md`）— 需要 severity/lifecycle 语义、findings cleanup mode 全文或 close 协议时打开；字段语义 SSOT：severity 含义与门禁关系、findings cleanup modes 全文、close 协议、engine-check 查询示例
- `references/linear-mirror.md` — 运行 `mstar issue-sync pending|apply|ingest`、配置宿主 Linear MCP / DSH `@deepseek-ai/dsh-linear` 连接器时打开
- `references/remote-provider.md` — 进入 `remote` provider-authoritative checkout 的 bind / observe / adopt / outbox / migration 流程时打开
- **`mstar-conventions`** — `{NOTES_DIR}` / `{WORKFLOW_DIR}` 路径符号、`.mstarc` 声明、gitignore 策略
- **`mstar-review-qc`** — PM QC 编排与 findings 捕获 / QC gate（PM 同轮必读）
