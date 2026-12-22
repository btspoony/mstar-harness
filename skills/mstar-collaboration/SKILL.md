---
name: mstar-collaboration
description: "Single authority for repository-scoped collaboration: issue capture/disposition and issue batch, repository milestones, optional 0..1 Linear binding, local dated notes boundary, and the mode entry to Linear mirror sync or remote provider collaboration."
---

# mstar-collaboration（仓库协作权威：issues + milestones + binding + mirror/remote）

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict. Paths → `mstar-conventions`; field semantics → `mstar-artifacts/references/status-and-residuals.md`. Mode refs: Linear mirror → `references/linear-mirror.md`; `remote` → `references/remote-provider.md`.

## Scope

仓库是唯一 collaboration scope：无 project 层级、选择器或 `_default` 归属。milestone 与 issue 权威在仓库级 collaboration 记录（→ § Milestone / § Issue capture）；本地 notes/handoff 写 `{NOTES_DIR}`（默认 `{HARNESS_DIR}/notes/`，`.mstarc` `notes_dir`），约定 `{NOTES_DIR}/YYYY-MM-DD/<slug>.md`，create-only、gitignored、无 DB/schema/gate。legacy `projects/<id>/residuals.json` 仅作迁移历史（当前构建无读写器，前代版本线 bridge 见 `docs/migration-6.0.md`）；legacy `projects/<id>/references/` 迁往 `{NOTES_DIR}`。iteration/plan/document identity 来自 Git 文件本身，不登记在 `{HARNESS_DIR}/store.db`。

## Mode dispatch

- **`local` / `mirror`** — local issue/milestone/binding work uses this page; to mirror local issues to Linear or ingest Linear state back, open `references/linear-mirror.md`.
- **`remote`** — a provider-authoritative checkout (`linear | github`) binds provider scope, observes, adopts, dispatches queued effects and migrates through `references/remote-provider.md`. A `local`/`mirror` checkout has no checked remote selector.

## Repository Linear binding（0..1 可选）

- 仓库到 Linear Project 的镜像绑定是单例 collaboration authority：local/mirror 的 `repository_binding` 行，remote 的 singleton bound provider scope。旧 project 命令家族已删除；唯一绑定面是 `mstar store collaboration bind --harness <absolute-path> --provider linear --remote-project <name-or-id> --operation <id> [--expect-store <n>]`，workspace/team 来自仓库 `.mstarc [linear]` block；只读检查用 `mstar store collaboration show --harness <absolute-path>`（无绑定时给出 `linear.binding-absent`）。没有 binding 的仓库照常使用 local/mirror issue 与 milestone；文档不是 binding 行，也没有登记路径。

## Milestone（结构化路线目标）

- **唯一机制**：仓库结构化目标是 collaboration 库的 milestone + `issues.milestone_id`——行在 user-level `<user home>/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`（以 `mstar harness paths` 的 `dbPath` 为准）`milestones` 表（ordinal/name 唯一），三种模式同落点、不在 `{HARNESS_DIR}/store.db`（local/mirror 为权威，remote 为可重建 observation）。`mstar milestone add | update` 写元数据（CAS 于 store revision；`effort_sessions` 口径 → **`mstar-conventions/references/effort-estimation.md`**）；`mstar milestone assign` 是 `issues.milestone_id` 唯一写面（explicit move / clear），`--actor` 限授权 lead（`project-manager`/`mgr`/`orche`，见 `mstar-dispatch-gates` § Layer 0；叶席位禁写），`--expect-issue`/`--expect-store` 同事务 CAS，无需 workflow session、不接 `--session-id`/`--session-ref`；跨仓走 `mstar issue move --to-authority <repo-key> --payload '{"reason":"..."}'`；`list | status` 只读含 open/resolved/other-retired rollup。动词/标志见 `mstar milestone --help`。
- **交付判定**：`delivered` 的必要条件是至少一个关联 issue 且零 open（同事务校验）；交付只经显式状态变更，从不自动触发，也从不关闭 issue。retired（waived / duplicate / superseded）≠ resolved，rollup 分列展示，不把退役计成已完成工作。

## Issue capture（collaboration lane）

**本节是 capture duty 的唯一权威**：下方两段是 issue-store contract §6 的规范文本（逐字）；其余 skill（`mstar-artifacts` / `mstar-audit` / `mstar-review-qc` / `mstar-audit/references/pr-review.md` / `mstar-harness-core`）只做指针引用，**不复述**本契约。引文中的 §4 / §7 指该契约的「Lifecycle and closure authority」与「Migration, activation and retirement」两节。

> A confirmed finding becomes an issue in the collaboration lane (`collaboration.db`, or the bound provider under `remote`) at the moment it is confirmed — before, and independently of, any decision to plan it. Capture records **evidence** (source identity, location, observed behaviour, discovery time) and never a disposition; **disposition is a separate authorized act** per §4. A recurrence of a confirmed finding **appends an occurrence** to the existing issue — deduplication is by source identity + root cause, never by title — and never opens a second issue. Issues are plan-independent: they exist before, during and after any plan; only the closure authorities in §4 retire one.

**授权（谁捕获）**

> The seat that owns the confirmed outcome captures it: the PM seat (dispatch/consolidation, plan QC, iteration close), the `mgr` middle-layer lead (confirmed non-delivery audit/PR findings), the `orche` cross-session lead for repository-scoped writes under owner instruction, confirmed steering, or portfolio triage, and the main agent of a PR-review round at Stage 3 synthesis. Leaf audit/QC seats and `drt` **return evidence and never write the store** (survey §7 step 4); `orche` never writes Layer 2 plan-scoped issues. Capture goes through the `mstar issue` verbs; flags live in `--help` and are never restated in skill texts.

- 计划内（Layer 2 delivery plan 会话内）捕获走 `mstar plan issue-add`（PM-only）；仓库级计划外确认发现走 `mstar issue add`（无需 workflow session）；同一 finding 复发用 `mstar issue occurrence` 追加。所有 `mstar issue` 写动词（含 `link`）均为 actor-only store write（`--actor` 限 `project-manager`/`mgr`/`orche`，禁叶席位/`drt`，`orche` 仅限仓库级，配 `--operation-id`）；每项写需 `--payload` 或 `--file`，`triage`/终态处置/`link` 的 row-CAS 需 `--expect`（缺则 `issue.revision-conflict`）；选项见各 `--help`。
- **批量事务（一个 verb）。** `mstar issue batch --file <manifest|-> --actor <project-manager|mgr|orche> [--operation-id <id>]` 执行七种变更：`add`、`occurrence`、`triage`、`close`、`reopen`、`link`、`assign-milestone`（跨权威 `move` 仅限单条）。`local`/`mirror` 在一个 collaboration 事务提交；`remote` 经共享 batch-admission ledger（`remote_outbox_batches`）冻结为 `enqueued`（`attempt_id: null`，不发 permit），再由 `remote migrate-dispatch` / `migrate-receipt` 逐项派发与结算（详见 `references/remote-provider.md`）。`id` 为可读 id、`mstar:issue:<uuid>` 或 `$<index>`；`expect` 为逐 issue revision 守卫；含 `assign-milestone` 时 `expectStore` 必填。开 lane 前一次报完结构错误（`details.errors[].index/op/path/code`）；replay 为 batch 级；`operations` 1–100；形状见 `mstar schema --command issue.batch`。
- **删除 = obsolete 关闭。** `delete` 不是 op，也不是别名：退役 issue 用 `{op: "close", disposition: "obsolete", evidence}`——append-only transition，要求非空 reason 与至少一条 removal reference，保留全部 occurrence/transition/relation 且可 reopen。
- **捕获 ≠ 处置**：关闭是独立授权动作，只由契约 §4 关闭权威执行（`mstar issue close | waive | duplicate | supersede`；Layer 2 plan 会话内 `mstar plan issue-close`）；捕获席位**不**自授关闭权。`mstar issue link` 的 plan/iteration target 作来源标签记录，不校验目标存在性。
- **激活边界**：collaboration lane 的 issue store 接受普通捕获/查询并作为唯一权威，仅在 ACTIVE authority 下 —— staged issue store 会被拒（`store.not-active`）；file-era register cutover 已退役，保留的历史输入按 `docs/migration-6.0.md` 的前代版本线 bridge 处理。
- issue 与 plan 解耦（plan 外的确认发现同样可捕获）；store 的路径与权威分界 → **`mstar-conventions`**。

Payload authoring: consult `mstar-harness schema CaptureInput` for `issue add`, `OccurrenceInput` for recurrence, `IssueTriage` for triage, `ClosureEvidence` for each terminal disposition, and `IssueLink` for provenance/relation links. The schema lists required and disposition-specific fields; the verb's help supplies flags. Prepare complete JSON from observed evidence before writing, never guess a minimal payload through successive refusal messages. The actor and intended operation are not derivable from the payload and remain explicit.

## File-era residual registers（historical migration source）

Legacy `projects/<id>/residuals.json` registers are migration history, not live authority: the current build has no reader or writer for them, and open items live in the repository issue store (→ § Issue capture). A repository still holding file-era registers follows the published prior release line pre-upgrade bridge in `docs/migration-6.0.md` before upgrading.

Live capture and closure use § Issue capture and contract §4 closure authority; PM Acceptance owns verification/disposition for all plans, with specialist evidence as needed. Severity, cleanup and issue closure → **`mstar-artifacts`** `mstar-artifacts/references/status-and-residuals.md`; acceptance → **`mstar-roles/references/project-manager/acceptance.md`**.


### Findings cleanup（Layer 2 delivery plan 消费）

- Cleanup mode（`zero-residual | allow-residual`，默认 `allow-residual`）由 `mstar plan prepare` 配置记录（`mstar roles dispatch` 派生默认值）；独立仓库协作不依赖此节。
- `allow-residual`（默认）：仅 unresolved **critical** 阻止 Approve；离 InReview 前须把每条剩余 open finding 捕获为**本 plan 的 linked open issue**（machine-enum `severity`），并在各决策面披露（issue id + severity + 跟踪位置；close 面另含 blocker-defer 标记）—— 捕获与披露职责全文 → **`mstar-artifacts`**「Findings cleanup modes」。
- `zero-residual`（显式 opt-in）：可修 findings 当轮 fix → re-review 清干净；仅真 blocker 可 defer 且须已在可追踪载体（milestone 或 issue）登记后续路线（`critical` 不属 defer —— 定义 → **`mstar-artifacts`**「Findings cleanup modes」）；`nit` 必须当场修或删；waived/risk-accepted 必须关闭，不得留 open。
- mode 全文与 enforcement → **`mstar-artifacts`** `mstar-artifacts/references/status-and-residuals.md`（「Findings cleanup modes」+ 其 engine check）。

## Workflow

1. 确认仓库 scope：仓库是唯一 collaboration scope，milestone/issue 直接仓库级读写；需要 Linear mirror 时以 `mstar store collaboration show` 检查单例 binding，缺失则经 `mstar store collaboration bind` 绑定。
2. 路线目标：结构化目标建 milestone 并显式关联 issue（§ Milestone），不用文件 stub 表达状态。
3. 捕获 finding：仓库级走 `mstar issue add`（Layer 2 plan 内 `mstar plan issue-add`）；批量原子变更走 `mstar issue batch`。
4. 关闭：由 §4 关闭权威执行（`mstar issue close | waive | duplicate | supersede`；Layer 2 plan 内 `mstar plan issue-close`）；批量退役走 `close` + `disposition: obsolete`。
5. 汇总：`mstar issue tech-debt` 打印 collaboration lane 的 open-issue rollup（`total_open` / `by_severity`）。

## Decision Rules

- **Issue store only**: new captures write issues (→ § Issue capture); historical registers remain read-only and must never be dual-written.
- **Batch 原子性与 delete 语义**：`local`/`mirror` 下 `issue batch` 的单事务是原子边界（1–100 ops，batch 级 replay 幂等）；`remote` 下 admission 原子入队、结算可逐项完成；`delete` 不在 op vocabulary 中，退役只经 `close` + `disposition: obsolete`——两者都不产生第二套写路径。
- **fail-loud handoff**：捕获前必须过 engine 校验；malformed → reject + rewrite，绝不静默降级写入。
- **severity 是机器字段**：QC 报告的 Critical / Warning / Suggestion 是**章节标题**，不得逐字抄入 JSON `severity`。
- **仓库级唯一 scope**：所有流程（单 plan、hotfix、iteration）统一走仓库 issue store，无 `project_id` 或 `_default` 分支，字段与关闭权威不变。

## Evidence

正确结果 = milestone 写入返回 receipt（同请求 replay 幂等、冲突/stale 拒绝且无变更），`mstar milestone list | status` 的 rollup 与 store 一致；`mstar plan findings-cleanup <plan-id>` 按 Assignment mode 绿、`mstar issue tech-debt` 输出与仓库 open issues 一致。拒绝「仅对话声称」。

## References

- **`mstar-artifacts`**（`mstar-artifacts/references/status-and-residuals.md`）— 需要 severity/lifecycle 语义、findings cleanup mode 全文或 close 协议时打开；字段语义 SSOT：severity 含义与门禁关系、findings cleanup modes 全文、close 协议、engine-check 查询示例
- `references/linear-mirror.md` — 运行 `mstar issue-sync pending|apply|ingest`、配置宿主 Linear MCP / DSH `@deepseek-ai/dsh-linear` 连接器时打开
- `references/remote-provider.md` — 进入 `remote`（`linear | github`）provider-authoritative checkout 的 bind / observe / adopt / outbox / migration 流程时打开
- **`mstar-conventions`** — `{NOTES_DIR}` / `{WORKFLOW_DIR}` 路径符号、`.mstarc` 声明、gitignore 策略
- **`mstar-review-qc`** — PM QC 编排与 findings 捕获 / QC gate（PM 同轮必读）
