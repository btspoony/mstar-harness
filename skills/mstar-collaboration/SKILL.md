---
name: mstar-collaboration
description: "Single authority for repository-scoped collaboration: issue capture/disposition and issue batch, repository milestones, optional 0..1 GitHub/Linear binding, dated notes boundary, and entry to issue sync or remote observation."
---

# mstar-collaboration（仓库协作权威：issues + milestones + binding + mirror/remote）

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict. Paths → `mstar-conventions`; field semantics → `mstar-artifacts/references/severity-and-findings.md`. Mode refs: issue sync → `references/linear-mirror.md`; `remote` → `references/remote-provider.md`.

## Scope

仓库是唯一 collaboration scope：无 project 层级或 `_default` 归属；milestone/issue 权威在仓库级 `collaboration.db`（user-level `~/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`，以 `mstar harness paths` 的 `dbPath` 为准）。三层记忆架构：1) 短期速记板 `{HARNESS_DIR}/planboard.md`（`mstar planboard show|add|done|prune`）；2) 长期按天 notes `{NOTES_DIR}/YYYY-MM-DD/<slug>.md`（默认 `{HARNESS_DIR}/notes/`，`.mstarc` `notes_dir` 可覆盖；create-only、gitignored、无 DB/gate）；3) `collaboration.db`（Issues/Milestones + issue-sync，local/mirror/remote）。plan 身份来自 Git 文件；多轨执行归属来自 `{RUNS_DIR}` 的 run ledger（`mstar run`），与协作库互不替代。

## Mode dispatch

- **`local` / `mirror`** — local issue/milestone/binding work uses this page; to sync local issues with GitHub or Linear or import native state back, open `references/linear-mirror.md`.
- **`remote`** — a provider-authoritative checkout (`linear | github`) binds scope and observes through `mstar store collaboration remote status|bind|observe` as a read-only cache (`references/remote-provider.md`); writes refuse `collaboration.mode-unavailable`. A `local`/`mirror` checkout has no checked remote selector.

## Repository provider binding（0..1 可选）

- 仓库到 GitHub repository 或 Linear Project 的 provider binding 是单例 collaboration authority（`repository_binding` 行）。唯一绑定面：`mstar store collaboration bind --harness <abs> --provider linear --workspace-id <uuid> --team-id <uuid> --project-id <uuid> --operation <id>`，或 `--provider github --owner <owner> --repo <repo> --repository-id <id> --audience-policy private-required|public-opt-in --operation <id>`（可加 `--expect-store <n>`）；不同 provider/scope 重绑拒绝 `linear.rebind-refused`。只读检查用 `mstar store collaboration show --harness <abs>`（无绑定时 `linear.binding-absent`）。没有 binding 照常使用 local/mirror issue 与 milestone；文档不是 binding 行，也没有登记路径。

## Milestone（结构化路线目标）

- **唯一机制**：仓库结构化目标是 `collaboration.db` 的 `milestones` 表（ordinal/name 唯一）+ `issues.milestone_id`，三种模式同落点（local/mirror 为权威，remote 为 observation）。`mstar milestone add | update` 写元数据（store revision CAS；`effort_sessions` → **`mstar-conventions/references/effort-estimation.md`**）；`mstar milestone assign`（`--issue <id>` 或 `--clear`）是 `issues.milestone_id` 唯一写面，`--actor` 限 `pm`/`mgr`/`orche`（叶席位禁写），`--expect-issue`/`--expect-store` 同事务 CAS，无需会话参数；跨仓关联用 `mstar issue link`（迁移目标 issue 在目标仓 `mstar issue add` 新建）；`milestone list | status` 只读含 open/resolved/other-retired rollup。详见 `mstar milestone --help`。
- **交付判定**：`delivered` 的必要条件是至少一个关联 issue 且零 open（同事务校验）；交付只经显式状态变更，从不自动触发，也从不关闭 issue。retired（waived / duplicate / superseded）≠ resolved，rollup 分列展示，不把退役计成已完成工作。

## Issue capture（collaboration lane）

**本节是 capture duty 的唯一权威**：下方两段是 issue-store contract §6 的规范文本（逐字）；其余 skill（`mstar-artifacts` / `mstar-audit` / `mstar-audit/references/pr-review.md` / `mstar-harness-core`）只做指针引用，**不复述**本契约。引文中的 §4 / §7 指该契约的「Lifecycle and closure authority」与「Migration, activation and retirement」两节。

> A confirmed finding becomes an issue in the collaboration lane (`collaboration.db`, or the bound provider under `remote`) at the moment it is confirmed — before, and independently of, any decision to plan it. Capture records **evidence** (source identity, location, observed behaviour, discovery time) and never a disposition; **disposition is a separate authorized act** per §4. A recurrence of a confirmed finding **appends an occurrence** to the existing issue — deduplication is by source identity + root cause, never by title — and never opens a second issue. Issues are plan-independent: they exist before, during and after any plan; only the closure authorities in §4 retire one.

**授权（谁捕获）**

> The seat that owns the confirmed outcome captures it: the PM seat (dispatch/consolidation, bounded verification, iteration close), the `mgr` non-delivery orchestration lead (confirmed non-delivery audit/PR findings), the `orche` cross-session lead for repository-scoped writes under owner instruction, confirmed steering, or portfolio triage, and the main agent of a PR-review round at Stage 3 synthesis. Leaf audit/review seats and `drt` **return evidence and never write the store** (survey §7 step 4); `orche` never writes plan-scoped issues. Capture goes through the `mstar issue` verbs; flags live in `--help` and are never restated in skill texts.

- 捕获统一走 `mstar issue add`（计划内/外同一入口）；复发用 `mstar issue occurrence --id <id>`。写动词 `--actor` 限 `pm`/`mgr`/`orche`（禁叶席位/`drt`；`orche` 仅仓库级），可配 `--operation-id` 重放；除 `add` 外单条写须 `--id <id>`，写动词需 `--payload` 或 `--file`，`triage`/终态/`link` 另需 `--expect <n>`（先用 `mstar issue show --id <id>` 读 revision；过期报 `issue.revision-conflict`）。选项见各 `--help`。
- **批量事务（一个 verb）。** `mstar issue batch --file <manifest|-> --actor <pm|mgr|orche> [--operation-id <id>]` 执行七种变更：`add`、`occurrence`、`triage`、`close`、`reopen`、`link`、`assign-milestone`。`local`/`mirror` 在一个 collaboration 事务提交；`remote` 为只读观察缓存，`issue batch` 以 `collaboration.mode-unavailable` 拒绝（详见 `references/remote-provider.md`）。`id` 为可读 id、`mstar:issue:<uuid>` 或 `$<index>`；`expect` 为逐 issue revision 守卫；含 `assign-milestone` 时 `expectStore` 必填。开 lane 前一次报完结构错误（`details.errors[].index/op/path/code`）；replay 为 batch 级；`operations` 1–100；形状见 `mstar schema --command issue.batch`。
- **删除 = obsolete 关闭。** `delete` 不是 op，也不是别名：退役 issue 用 `{op: "close", disposition: "obsolete", evidence}`——append-only transition，要求非空 reason 与至少一条 removal reference，保留全部 occurrence/transition/relation 且可 reopen。
- **捕获 ≠ 处置**：关闭是独立授权动作，只由契约 §4 关闭权威执行（`mstar issue close | waive | duplicate | supersede`；plan 内捕获与关闭同样走这组 `mstar issue` 动词）；捕获席位**不**自授关闭权。关联 plan/run 来源用 `mstar issue link`（`IssueLink` payload；plan/iteration target 作来源标签记录，不校验目标存在性）或在证据字段记录 `{RUNS_DIR}/<run-id>/` run id。
- **直接可用**：`local`/`mirror` 的 `collaboration.db` issue store 接受普通捕获/查询并作为唯一权威，无需执行态激活门槛或额外会话；`remote` 只读观察缓存的写一律拒绝 `collaboration.mode-unavailable`。

Payload authoring: consult `mstar schema CaptureInput` for `issue add`, `OccurrenceInput` for recurrence, `IssueTriage` for triage, `ClosureEvidence` for each terminal disposition, and `IssueLink` for provenance/relation links (or `mstar schema --command <verb-id>`). The schema lists required and disposition-specific fields; the verb's help supplies flags. Prepare complete JSON from observed evidence before writing, never guess a minimal payload through successive refusal messages. The actor and intended operation are not derivable from the payload and remain explicit.

## Legacy residual registers（read-only history）

Legacy `projects/<id>/residuals.json` registers are read-only migration history, never a live write target: the current build has no reader or writer for them, and open items live in the repository issue store (`collaboration.db`, → § Issue capture). Never dual-write registers or copy legacy prose back into registers.

Live capture and closure use § Issue capture and contract §4 closure authority; activated PM Acceptance owns verification/disposition for activated plans, with specialist evidence as needed. Severity and issue closure → **`mstar-artifacts/references/severity-and-findings.md`**；acceptance → **`skills/pm/references/acceptance.md`**。

### Findings cleanup（plan 消费的 residual 策略）

- Cleanup mode（`zero-residual | allow-residual`，默认 `allow-residual`）由 PM 在 plan 或 Assignment 正文中声明；独立仓库协作不依赖此节。
- `allow-residual`（默认）：仅 unresolved **critical** 阻止 Approve；收口前须把每条剩余 open finding 用 `mstar issue add` 捕获为**本 plan 关联的 linked open issue**（machine-enum `severity`，并用 `mstar issue link` 关联来源），在各决策面披露（issue id + severity + 跟踪位置）——语义全文 → **`mstar-artifacts/references/severity-and-findings.md`**「Findings cleanup modes」。
- `zero-residual`（显式 opt-in）：可修 findings 当轮 fix → re-review 清干净；仅真 blocker 可 defer 且须已在可追踪载体（milestone 或 issue）登记后续路线（`critical` 不属 defer）；`nit` 必须当场修或删；waived/risk-accepted 必须经 `mstar issue close | waive` 关闭，不得留 open。
- mode 全文与关闭边界 → **`mstar-artifacts/references/severity-and-findings.md`**（「Findings cleanup modes」与「Issue capture, link and lifecycle mapping」）。

## Workflow

1. 确认仓库 scope：仓库是唯一 collaboration scope，milestone/issue 直接仓库级读写；需要 GitHub/Linear 同步时用 `mstar store collaboration show` 检查单例 binding，缺失则用 `mstar store collaboration bind` 绑定。临时待办速记写 `mstar planboard add`，长期笔记写 `{NOTES_DIR}/YYYY-MM-DD/<slug>.md`，持久缺陷/路线写 issue/milestone。
2. 路线目标：结构化目标建 milestone（`mstar milestone add`）并用 `mstar milestone assign` 显式关联 issue（§ Milestone），不用文件 stub 表达状态。
3. 捕获 finding：`mstar issue add`（计划内/外同一动词）；同一 finding 复发 `mstar issue occurrence`；批量原子变更 `mstar issue batch`；关联 plan/run 来源用 `mstar issue link`。
4. 关闭：由 §4 关闭权威执行（`mstar issue close | waive | duplicate | supersede`）；批量退役走 `issue batch` 的 `close` + `disposition: obsolete`（或单条 `close`）。
5. 汇总：`mstar issue list` / `mstar issue show` 查询明细，`mstar issue tech-debt` 打印 collaboration lane 的 open-issue rollup（`total_open` / `by_severity`），`mstar milestone list | status` 查看 milestone rollup。

## Decision Rules

- **Issue store only**: new captures write issues (→ § Issue capture); historical registers remain read-only and must never be dual-written.
- **Batch 原子性与 delete 语义**：`local`/`mirror` 下 `issue batch` 的单事务是原子边界（1–100 ops，batch 级 replay 幂等）；`remote` 为只读观察缓存，写操作以 `collaboration.mode-unavailable` 拒绝；`delete` 不在 op vocabulary 中，退役只经 `close` + `disposition: obsolete`——两者都不产生第二套写路径。
- **fail-loud handoff**：捕获前必须过 engine 校验；malformed → reject + rewrite，绝不静默降级写入。
- **severity 是机器字段**：审查报告的 Critical / Warning / Suggestion 是**章节标题**，不得逐字抄入 JSON `severity`（合法枚举以 schema 为准）。
- **仓库级唯一 scope**：所有流程（单 plan、hotfix、iteration、run）统一走仓库 issue store，无 `project_id` 或 `_default` 分支，字段与关闭权威不变。

## Evidence

正确结果 = milestone 写入返回 receipt（同请求 replay 幂等、冲突/stale 拒绝且无变更），`mstar milestone list | status` 的 rollup 与 collaboration store 一致；plan 声明的 residual mode（`zero-residual | allow-residual`）按 § Findings cleanup 逐条核对 open linked issues 与披露齐全，`mstar issue tech-debt` 输出与仓库 open issues 一致。拒绝「仅对话声称」。

## References

- **`mstar-artifacts`**（`mstar-artifacts/references/severity-and-findings.md`）— severity 语义、findings cleanup mode 全文或 issue 关闭/关联边界时打开
- `references/linear-mirror.md` — 运行 GitHub/Linear `mstar issue-sync pending|apply|ingest`（marker 与可选 bundle 指针）或配置宿主 provider 工具时打开
- `references/remote-provider.md` — 进入 `remote`（`linear | github`）只读观察缓存，运行 `mstar store collaboration remote status|bind|observe` 时打开
- **`mstar-conventions`** — `{NOTES_DIR}` / `{RUNS_DIR}` 路径符号、`.mstarc` 声明、gitignore 策略；速记板与 run ledger 位置
- **`mstar-audit`** — Strict Review-Once；仅无 PR bot/离线仓库可选一轮统一 `code-reviewer`
