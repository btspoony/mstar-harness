---
name: mstar-dispatch-gates
description: "Dispatch gates: PM-only leaf dispatch, executor/delegation identity, anti-recursion, parallel readiness, SDD QC tri-review, inline single-seat exceptions. Read before dispatch or leaf execution."
---

## Load order（必读顺序）

**首次 Read 本 skill 前：必须先 Read `mstar-harness-core`（SKILL.md）。** 同仓 worktree、QC/PM Acceptance 检出字段 → **`mstar-branch-worktree`**。冲突时 **以 `mstar-harness-core` 为准**。

## 🚨 承接方：如果你是 leaf executor，先读本节！（身份锁 + 反递归红线）

- **`delegation: forbidden`（或未写 `delegation: allowed`）→ 你是 leaf executor**：`execute_as` 是身份锁，不是编排许可，工作由你在本会话内亲自完成（Read / Write / Edit / Shell / Grep / Glob）。
- **`delegation: allowed (...)`** 是唯一授权来源：工具可用 ≠ 授权，`Task` / subagent 出现在工具列表里不构成派发权；超出能力范围 → 写 `## Blocked` 回报 PM。
- 收到 Assignment 先读其顶部 **`**You are a leaf executor. You MUST NOT:**`** 块（IDENTITY + CAPABILITY BOUNDARY + prohibitions，见 **`mstar-roles/references/project-manager/dispatch-and-assignment.md`**）；命中任一条 → 停止并亲自完成或 `## Blocked`。
- **Direct invocation**（`code-reviewer` / `ops-engineer` 无 PM Assignment 时）：调用方请求即 Assignment，`execute_as` 为该角色，未写 `delegation: allowed` 即 forbidden，本节「回报 PM」改为回报调用方 → **`mstar-roles/references/_shared/leaf-executor-core.md`** § Direct invocation。
- 完整红线清单（doc-level 并行拆分 ≠ N 个 subagent、Handoff / 路由措辞 ≠ invoke、同角色 / 兄弟角色、仅 PM 可分派）→ **`mstar-roles/references/_shared/leaf-executor-core.md`** § Shared anti-recursion NEVER + § Non-Recursive Dispatch Rule (shared shape)。

## Direct owner boundary

A `direct` entry owns its unit: its View session completes the work and ends under **`mstar-harness-core/references/entry-contract.md`**, and it dispatches no second role seat. A leaf receiving a command that declares a `direct` View executes under that View only when the entry's `## Entry` block names it; otherwise the leaf refuses and reports the mismatch instead of adopting the role.

> **Engine 执行范围（caller-scoped，#156）**：engine `antiRecursionPrecheck` 比较的是**派发方自身角色**（caller）与新 Assignment 的 `execute_as`（target）。能否在 engine 层做这个判定取决于宿主是否向 engine 提供派发方身份（dispatcher binding）：**提供方**在 hard enforcement 下真正硬执行（含 caller 空绑定 fail-closed）；**不提供方**的角色绑定字段携带的是**派发目标**——目标 == `execute_as` 正是 C5 合规派发模式——这些宿主上红线保持 prompt 级约束（本节），engine 不做判定。当前宿主属于哪一类、字段名与 fail-closed 细节 → 当前宿主的 **`mstar-host` reference**（角色绑定字段 / engine 判定范围两行）。

## Plan 作用域与 credential 不下发（preflight 强制）

派发前，与工具并发 / 角色绑定字段同级的硬门禁：

- **Inherited leaf scope:** pass the front matter `plan_id`, absolute `plan_path` / `sdd_dir` / `control_harness_root` unchanged. Children never choose a new plan, write workflow/root/shared projections or release integration exclusion. Missing/relative/self-selected scope means dispatch incomplete.
- **Coordinator context never goes to a leaf:** session JSON paths/references, row revisions or full execution tokens and operation IDs stay with the primary coordinator. Leaves receive only their task scope and paths; report a mismatched Assignment without assuming workflow authority.
- **`project-manager` is never a dispatch target:** PM is the primary-session coordinator, not a subagent or a second per-row primary. Any invoke targeting project-manager is a dispatch defect (`mstar-roles/references/project-manager.md` § Primary coordinator authority).


## 调度防串扰（强制；leaf executor 已在上方读过反递归红线，此处为完整规则供 PM/对照用）

- 只有 **`project-manager`** 可以决定增加/并行 subagent；承接方**默认不得二次分派**。
- **`execute_as: <role-id>`** = 承接方**亲自**完成本单，**不是**再起同名 subagent 或嵌套同角色绑定字段的 Task（禁止**递归误派**）。
- 额外代理仅以 **`delegation: allowed (...)`** 为准；未显式写时视为 **`delegation: forbidden`**。
- Assignment 正文中的 role 引用：默认 **plain id**（`product-manager`）。个别宿主会把堆叠的角色提及扩写成系统行——该宿主的 mention hygiene 规则见其 **`mstar-host` reference**。
- 承接方若判断必须增加 subagent，应先回报 **`Blocked`** 请 PM 重分派。
- Per-task informal review, when PM explicitly allows it, must not use `qc-specialist*`; use `code-reviewer` (generic fallback only when that role agent is absent on the host). Formal QC remains `mstar-review-qc`; acceptance remains PM-owned.

## 并发分派完整性门禁（PM 强制 · Evidence）

当 PM 声明「并发分派」时，须同时满足**文案并发**与**工具并发**；宿主封装限制不构成串行理由，无法真实并发时如实报告限制。批调用与逐次异步启动的差异、count 自检、角色绑定字段自检、准备回合与派发回合分离、未齐不发 → **`mstar-host`** → `mstar-host/references/parallel-dispatch.md` § Mandatory order / § Hard rules / § Self-check before send / § Prerequisite vs dispatch turn。

- **QC 席位（分派侧）**：`execution_mode: sdd` 且全部 task 完成后 → `qc-specialist` / `qc-specialist-2` / `qc-specialist-3` 三席**同一条消息**发出，写 `{SDD_DIR}/review/qc1.md`…`qc3.md`；`inline`（hotfix 等）或 Assignment 显式 `qc_mode: single` / `qc_mode: single — override: <reason>` → `qc-specialist` ×1 写 `{SDD_DIR}/review/qc.md`；`QC re-review: targeted — reviewers: …` → 同条消息发满所列席位数（1–3）。席位计数与模式映射 → **`mstar-review-qc`** § 分派时机。Assignment 须含 branch **review-package** 路径与 report paths；PM 汇总 `qc-consolidated.md` + durable plan summary。

### 具名 subagent 宿主：文案分派 ≠ 调度完成

在支持具名角色 / Task 的宿主上，`## Assignment` **正文不会**拉起子会话；派发回合的条数、顺序、角色绑定字段与「未齐不发」规则 → **`mstar-host`** → `mstar-host/references/parallel-dispatch.md` § Mandatory order / § Hard rules。

> **On dsh:** the mounted layer decides the channel, not the shape of one task — **Agent Teams** is the default on dsh for a root session with Team mode on (the `team_task_*` tools exist only then; one teammate per writable track, each handed its own absolute checkout path in the prompt — which scope the board may carry → `mstar-host/references/dsh-agent-teams.md` § Worktree hand-off and write isolation), **`subagent`** is the fallback when they are absent, and **`workflow`** carries read-only fan-out only. A board-task dispatch counts as a delegation, so the invariant stays **1 Assignment ⇒ 1 delegation** on every channel; board protocol, seat budget and wake discipline are not restated here → **`mstar-host`** → `mstar-host/references/dsh.md` § Delegation channels + `mstar-host/references/dsh-agent-teams.md`.

> **Engine check:** run `mstar dispatch validate <assignment-file> [--branch <branch>]` (engine `validateAssignmentFields`, `assertDefaultBranchProtected`) to validate the Assignment **front matter** — the only field contract; its keys and required sets → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical) — including the **`task_budget`** key on non-review / non-audit rounds: presence-only, absent / empty / `N/A` → validation fail — and the default-branch gate (normative default-branch prose: **`mstar-branch-worktree`** SKILL.md § "Git 功能分支门禁（业务仓库）" — this skill covers dispatch mechanics only). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## PR feedback ownership (PM only)

- Record the owning dispatched implementer session's host continuation handle alongside its Assignment in the PM Task Board task defined by `mstar-roles/references/project-manager/operating-contract.md` § PM Task Board Contract (Non-Trivial Plan), creating the task when none exists and keeping it aligned with its authoritative plan row; once the PR is opened, link that record to the PR URL/number and branch. This is a host session handle, not an engine coordinator credential. Name the delivery implementer and retain the contributing Assignments' owners; PM opening the PR does not make PM its implementer.
- If checking the PR/branch's Assignment records, PM Task Board/status records and any available host dispatch history verifies that no implementer was ever assigned to the PR, first satisfy the existing plan-scope preflight and dispatch preconditions: for a harness-active non-hotfix flow, prepare/attach the main plan and register its workflow/plan row through `mstar-roles/references/project-manager/plan-management.md` before dispatch; existing hotfix and no-plan boundaries remain governed by `mstar-phase-gates` and `mstar-harness-core`. Then make a first-time Assignment through normal delegation and record that session as owner in the PM Task Board task, creating it when none exists and keeping it aligned with its authoritative plan row under the board contract above, with the PR URL/number, branch and host continuation handle. No prior handle or owner-unavailable disposition is required in this case. Incomplete history, human PR authorship or a single missing record does not prove that the PR was never assigned; if this cannot be confirmed, follow recovery below, as for a previously assigned owner with a missing handle.
- After PR opening, route CI failures and actionable review findings back to that owning session with the failed job/log excerpt or finding reference, current head, `working_branch` (or `branch_policy`), absolute `worktree_path` for the authorized fix checkout and bounded fix/verification scope. Resolve branch/checkout under the delivery path's fix-site rules, not a stale implementation Assignment. Use the active host's message/resume operation for the same session; a matching role name is not the same owner. PM coordinates and integrates, never implements the repair or starts a new implementer/session to replace the available owner. A first-time assignment for a distinct specialist evidence task is not owner replacement; it does not transfer PR repair ownership. Review-seat freshness does not replace the fix owner.
- Only replace an owner that has ended and cannot resume, or is otherwise demonstrably unrecoverable. Record its handle, observed terminal state or failed continuation result and reason; then redispatch through the active host's normal delegation interface. Give the replacement the original Assignment/report, PR/head/branch/checkout, failure logs or findings, pending fixes and scoped verification; update the existing ownership record. Silence or a completed task alone is not proof of unavailability. If the handle is missing or availability is unknown, recover it from dispatch history and attempt continuation first; if the host cannot establish recovery, report the cause and request the missing handle or an explicit owner-unavailable disposition before redispatch.

## SDD implement 波次（PM only）

When **`execution_mode: sdd`** (`mstar-sdd`):

- **依赖驱动**：按 **`mstar-sdd`** § Ready-task scheduling 并行派发独立 ready tasks；各 task 后一位 fresh reviewer。真实依赖、共享写目标和 delivery merge 串行。
- **`sdd_implementer_session: sticky`**：same implementer subagent may **resume** across tasks when host supports it; **reviewers never resume** — see **`mstar-sdd/references/sticky-implementer-session.md`**.
- File handoffs only — no pasted plan/diff/history in dispatch prompts.
- **scope 与凭据边界**：`{SDD_DIR}/task-N-brief.md` 携带继承的 plan 作用域（plan id + 绝对路径）；**不下发** session JSON、`--expect <revision>` 等写凭据，也不得让 implementer/reviewer 自选 plan（见 § Plan 作用域与 credential 不下发）。leaf 不持有行级执行 lease；delivery merge lease 由 coordinator 持有。
- Record per-task BASE SHA; use `review-package` for diffs — **never `HEAD~1`**.
- After all tasks: branch `review-package` in `{SDD_DIR}/review/` → plan QC tri (seat count per `execution_mode` → **`mstar-review-qc`** § 分派时机).

> **QC seats Engine-check 唯一规范体：** `mstar-review-qc` `SKILL.md`（Engine-check seats 行）。

## 并行规则（摘要）

**两条独立门禁（均须满足，不可互相替代）**：

| 门禁 | SSOT | 常见误满足 |
|------|------|------------|
| **工具并发** | 同条消息发满 N 次 invoke | 已发 2 个 Task ⇒ 误以为「并行合规」 |
| **同仓写隔离** | 派发 **前** 每轨独立 `worktree_path` | 只写了 `working_branch` / `checkout -b` |

- 独立模块可并行 **implement 轨道**（不同 dev Assignment）；**同仓 ≥2 可写并发** → **`mstar-branch-worktree`** **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**（先于 invoke；同 plan 多轨 = L2）。
- **SDD 单 plan 内**：独立 ready tasks 默认并行；每轨先完成 L2 隔离，fresh session 与独立产物路径，PM 唯一写共享 ledger。规则 → **`mstar-sdd`** § Ready-task scheduling。
- **Cross-plan versus within-plan concurrency:** ready rows may implement in parallel through ordinary leaf dispatch with distinct recorded source checkouts and safe atomic coordination (ACTIVE: control DB transactions/CAS). Without that shared coordination safety choose serial scheduling; an unresolved unsafe parallel Assignment is blocked with that recovery. No missing plans under gitignore, serial policy or worktree waiver waives the parallel safety gate or actual checkout isolation. Procedure → `mstar-iteration` §2.0/§2.4; write-domain ownership → `mstar-branch-worktree` “Harness path SSOT under default gitignore”.
- **`write_domain: control`**（取值 `control` | `work`，缺省 `work`）：只写控制根 gitignored 过程目标（plans/assignments/sdd/iterations/workflows/projects/reviews/`store.db`）的 Assignment 用它声明，可 `worktree_path` = 控制根 + `working_branch` = 控制检出**当前检出**的分支（默认 `main` 的仓库即 `main`；`main` 只是示例）且豁免默认分支保护，并必须在 `control_write_paths` 列出实际目标；三种分支写法仍全部有效（含 `branch_policy: direct on <branch> — <reason>`），声明值须与控制检出实际检出的分支一致。同一核验在共享宿主 dispatch 门禁（OpenCode v2 / dsh / omp 的 hard enforcement）内运行——声明 `write_domain: control` 不能绕过宿主硬门禁，控制根不可核验时 dispatch 照旧被拒并给出修复路径；拒绝码 → **`mstar-branch-worktree`** § 控制域写入。
- **Delivery merge lease（store `execution_integration_leases`）**：交付线（`delivery.head_ref`）上的 merge **始终串行**（一次仅一 holder）→ **`mstar-iteration`** · **`mstar-artifacts`**。
- **`Plan parallelism: serial`** constrains scheduling, not actual checkout isolation, atomic writers or serial delivery-merge safety.
- **L2 就绪 = 隔离事实 + 提交边界事实**：`worktree_path` 唯一与 `working_branch` 对齐只证明隔离，不构成 L2 就绪；已存在的 commit 与将要发布的 commit 须用 `mstar worktree check --commit-boundary <json>` 验证 `base..head` 每个 commit 都在独立临时检出中通过同一 caller 指定的 scoped 命令，首个 red boundary（或 cleanup 失败）阻断派发或发布并指名失败的 commit 与命令。新 wave 的 commit 尚未存在时，派发前只验证已存在的 predecessor 范围并把边界记为 **pending**——此时只能声称隔离就绪，不得声称完整 L2 ready；每个新 commit 之后、任务完成 / 依赖释放 / 发布之前再跑 `base..HEAD`。显式串行执行同样受支持、同样不豁免；两阶段步骤、环境前置与恢复语义 → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`** § Pre-dispatch checklist。
- **Plan QC tri** after SDD task loop；席位与 `inline` 单席例外 → **`mstar-review-qc`** § 分派时机。共用 `review_cwd` / `working_branch` / `plan_id` / `review_range`（**`mstar-branch-worktree`**）。
- **Tri 同消息规则**：plan QC tri（SDD 或 Assignment 显式 `qc_mode: full tri-review`）时三席 **同一条消息**、**同一套** scope 字段。

> **Engine check:** run `mstar worktree check --workflow <id> --plan <plan-id>` (L1) / `mstar worktree check --l2 --tracks <json>` (L2) (engine `l1PreDispatchCheck`, `l2PreDispatchCheck`) to verify the 同仓写隔离 gate above (per-track feature worktree, branch alignment) before parallel dispatch. The boundary half is `mstar worktree check --commit-boundary <json>` (engine `commitBoundaryCheck`) — a red boundary blocks the dispatch or publication the same way, and an explicitly serial wave does not skip it. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Specialist review-and-edit dispatch

当 PM 派发**文档编辑类**专业角色（如 product-manager、architect、writing-specialist）直接修订 harness 产物时：

- PM 写初稿；各角色通过宿主 invoke **直接编辑**目标文件（**不**另写仅评论式 `reports/` 替代修订）。
- **Prototype preparation** (§1.2.5): PM may invoke product-manager / architect for bounded contributions to the iteration-package prototype. These contributions are inputs to formal review selection, not fake formal-review receipts or permission to bypass host Plan restrictions.
- **Phase 1 role selection** (§1.6): PM selects product-manager / architect by complexity and remaining product/technical gaps, recording include/skip reasons and reusing prototype contributions. The selected subset runs sequentially in product-manager → architect order, followed by **mandatory writing-specialist last**. Each selected role must actually be invoked; skipped roles get no completion receipt and leave no role-owned markers or unresolved blocking questions. Reassess selection if drafting reveals new gaps; material design changes return to prototype review.
- **`Inputs` (Phase 1 review-and-edit Assignment)**: include approved/current prototype path and disposition, reusable prototype-stage contributions, draft and compass paths, direction decisions (or exact compass `## Decisions` pointer), owned open questions (or exact `## Open Questions` pointer), non-goal reasons and that role's owned marker list (`TODO(owner: …)`). Draft depth and marker vocabulary → **`mstar-iteration/references/phase-1-prepare.md`** §1.3; removal/reassignment counts belong in the role's Completion Report per §1.6. Do not make the recipient reconstruct PM-only context.
- **1 Assignment ⇒ 1 invoke**。
- **Phase 1 Review & Edit** (§1.6) edits the **`{ITERATION_DIR}/<iteration-id>/` package** and linked plans. No start-chain additions to `{KNOWLEDGE_DIR}` or global `{SPECS_DIR}`; per-plan capture and Phase 3 corpus promotion remain with `mstar-knowledge` / `mstar-doc-corpus`.
- 其他彼此独立、无先后依赖的文档编辑任务：可并行（同条消息发满 N），见 **`parallel-dispatch.md`**。
- PM 线程代做全部专业编辑 = **反模式**（`mstar-iteration` §1.6、`mstar-roles/references/_shared/leaf-executor-core.md`「Shared anti-recursion NEVER」）。
- PM merge / lock follows the final writer return and revised files. Do not create the delivery checkout or push a layer ref before the selected chain completes; Phase 1 commits no package artifacts.

## 反模式（派发）

共享反递归红线全清单见 **`mstar-roles/references/_shared/leaf-executor-core.md`**「Shared anti-recursion NEVER」；lease / worktree / Phase 相关反模式见 **`mstar-branch-worktree`** 与 **`mstar-iteration`**。本节仅列派发机制专属：

- 宿主支持批调用却把 QC 三审拆成等待完成的串行轮次（tri 模式），或单席未附 review-package 路径。
- 仅 1 次 invoke 却声称「tri-review 已并行启动」（tri 模式三席）。
- SDD 并行 implementer 未隔离 worktree / ownership / session；把任务独立当作跳过 L1/L2 安全闸的理由。
- 递归同角色 subagent；把 Handoff / 多轨编排措辞当 invoke。
- Review-and-edit 链未完成即推进交付线（layer ref）；PM 代做专业角色编辑而不 invoke。
- Dispatching selected Phase 1 shared-document editors in parallel or before the preceding selected role returns; skipping writer, manufacturing skip receipts, or leaving omitted-role markers / blocking questions.
- 派发 Phase 1 编辑角色时不给方向决策 / open questions（或只写「见 compass」而不给路径）⇒ 承接方被迫重推它看不到的上下文，且其 own 的 marker 无人清除。
- Assignment 已写、invoke 为零（paste-only）却进入下一 gate。
- Task/subagent item 漏写角色绑定字段（字段名与静默回退行为以当前宿主的 `mstar-host` reference 为准）⇒ **静默回退 generic worker**，却因 count=N 通过而误判「派发完成」；属 paste-only 同级的 **dispatch-incomplete**。N=1 顺序 Review-&-Edit 链最易在此漏字段。

## Workflow

派发检查顺序：承接方先读 Assignment 顶部 **IDENTITY / 反模式块**确认 leaf 身份（反递归红线）→ PM 核对字段契约（`execute_as` / `delegation` / 角色绑定字段；**先自检字段再发送**）→ 同一条消息**一次性发满 N 次** invoke（工具并发；N 按 `execution_mode` 映射）→ 派发前完成同仓写隔离（L1/L2 worktree）→ SDD 按 ready-task 依赖并行 implement + fresh reviewer → task 全完成后 `{SDD_DIR}/review/` review-package → **强制 tri-review**（`inline` 单席例外；席位 → **`mstar-review-qc`** § 分派时机）。准备用 read/bash 不计入 N，且与派发回合分离（**未齐不发**）。

## References

- 承接方反递归共享清单与自检 → **`mstar-roles/references/_shared/leaf-executor-core.md`**（「Shared anti-recursion NEVER」+「Non-Recursive Dispatch Rule (shared shape)」）：派发前自查反递归红线时打开；本 skill 的 dispatch 专属条目见 § 承接方反递归红线。
