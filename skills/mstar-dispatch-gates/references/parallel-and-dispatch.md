# Parallel dispatch, SDD waves, and unified review

## 并发分派完整性门禁（PM 强制 · Evidence）

当 PM 声明「并发分派」时，须同时满足**文案并发**与**工具并发**；宿主封装限制不构成串行理由，无法真实并发时如实报告限制。批调用与逐次异步启动的差异、count 自检、角色绑定字段自检、准备回合与派发回合分离、未齐不发 → **`mstar-host`** § `1. Delegation & Role Binding`（宿主特定 payload/通道限制见 `mstar-host/references/hosts/<host>.md`）。

- **Strict Review-Once:** PR-bot 仓库写后本地 0 席静态审查，PR 开启后禁止本地静态重审 bot 修复 delta；无 PR bot/离线仓库可选一轮统一 `code-reviewer`。Assignment 含 scope、budget 与 report path；不得增加额外静态审查波次或 consolidated 产物。

### 具名 subagent 宿主：文案分派 ≠ 调度完成

在支持具名角色 / Task 的宿主上，`## Assignment` **正文不会**拉起子会话；派发回合的条数、顺序、角色绑定字段与「未齐不发」规则 → **`mstar-host`** § `1. Delegation & Role Binding`。

> **Dispatcher channel:** the mounted host layer decides the dispatch channel, not the shape of one task; channel choice, seat budget and wake discipline live in **`mstar-host/references/hosts/<host>.md`** and the active host reference. One Assignment is one delegation on every channel.

> **Engine check:** run `mstar roles dispatch <assignment-file> [--branch <branch>]` (engine `validateAssignmentFields` over the declared `delegation_*`, `review_risks`, `review_handoffs` keys through `decideDelegation`, plus `assertDefaultBranchProtected`) to validate the Assignment **front matter** — the only field contract; its keys and required sets → `mstar-dispatch-gates/references/dispatch-and-assignment.md` § Assignment Template (Canonical) — including the **`task_budget`** key on non-review / non-audit rounds: presence-only, absent / empty / `N/A` → validation fail — and the default-branch gate (normative default-branch prose: **`mstar-branch-worktree/references/branch-authorization-and-policy.md`** § "Git 功能分支门禁（业务仓库）" — this skill covers dispatch mechanics only). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## SDD implement 波次（PM only）

When **`execution_mode: sdd`** (`mstar-sdd`):

- **依赖驱动**：按 **`mstar-sdd`** § Ready-task scheduling 并行派发独立 ready tasks；task review 被选中时（`--handoffs` 或 protected risk）各 task 后一位 fresh reviewer。真实依赖、共享写目标和 delivery merge 串行。
- **Sticky session** (`implementer-session.json`)：same implementer may **resume** across tasks; **reviewers never resume** → **`mstar-sdd`** (`mstar-sdd/SKILL.md`).
- File handoffs only — no pasted plan/diff/history in dispatch prompts.
- **scope 与凭据边界**：`{SDD_DIR}/task-N-brief.md` 携带继承的 plan 作用域（plan id + 绝对路径）；**不下发** session JSON、`--expect <revision>` 等写凭据，也不得让 implementer/reviewer 自选 plan（见 § Plan 作用域与 credential 不下发）。leaf 不持有 merge 写锁；delivery merge 由 coordinator 串行执行（`merge.lock`）。
- Record per-task BASE SHA; use `review-package` for diffs — **never `HEAD~1`**.
- After all tasks: one bounded read-only `verifier` (default model), then Strict Review-Once. No extra plan-level static review seat.

> **Review evidence:** `mstar-audit/references/pr-review-operations.md` and `mstar-roles/references/code-reviewer.md` own the one optional unified round.

## 并行规则（摘要）

**两条独立门禁（均须满足，不可互相替代）**：

| 门禁 | SSOT | 常见误满足 |
|------|------|------------|
| **工具并发** | 同条消息发满 N 次 invoke | 已发 2 个 Task ⇒ 误以为「并行合规」 |
| **同仓写隔离** | 派发 **前** 每轨独立 `worktree_path` | 只写了 `working_branch` / `checkout -b` |

- 独立模块可并行 **implement 轨道**（不同 dev Assignment）；**同仓 ≥2 可写并发** → **`mstar-branch-worktree`** **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**（先于 invoke；同 plan 多轨 = L2）。
- **SDD 单 plan 内**：独立 ready tasks 默认并行；每轨先完成 L2 隔离，fresh session 与独立产物路径，PM 唯一写共享 ledger。规则 → **`mstar-sdd`** § Ready-task scheduling。
- **Cross-plan versus within-plan concurrency:** ready rows may implement in parallel through ordinary leaf dispatch with distinct recorded source checkouts and safe atomic coordination (run ledger `merge.lock` and atomic file writes). Without that shared coordination safety choose serial scheduling; an unresolved unsafe parallel Assignment is blocked with that recovery. No missing plans under gitignore, serial policy or worktree waiver waives the parallel safety gate or actual checkout isolation. Procedure → `mstar-iteration` §2.0/§2.4; write-domain ownership → `mstar-branch-worktree` “Harness path SSOT under default gitignore”.
- **`write_domain: control`**（取值 `control` | `work`，缺省 `work`）：只写控制根 gitignored 过程目标（plans/assignments/sdd/iterations/runs（`{RUNS_DIR}`）/notes/reviews）的 Assignment 用它声明，可 `worktree_path` = 控制根 + `working_branch` = 控制检出**当前检出**的分支（默认 `main` 的仓库即 `main`；`main` 只是示例）且豁免默认分支保护，并必须在 `control_write_paths` 列出实际目标；三种分支写法仍全部有效（含 `branch_policy: direct on <branch> — <reason>`），声明值须与控制检出实际检出的分支一致。同一核验在共享宿主 dispatch 门禁（OpenCode v2 / dsh / omp 的 hard enforcement）内运行——声明 `write_domain: control` 不能绕过宿主硬门禁，控制根不可核验时 dispatch 照旧被拒并给出修复路径；拒绝码 → **`mstar-branch-worktree`** § 控制域写入。
- **Delivery merge serialization（单 pusher + `mstar run land`）**：交付线（run `target` / layer ref）上的 Git merge 始终由单 pusher 串行执行；`mstar run land` 在 merge 后获取短生命周期 `merge.lock` 验证落地并写入 ledger（`merge.lock` 保护 ledger 写入/落地证明，不序列化 Git merge 本身）→ **`mstar-iteration`** · **`mstar-artifacts`**。
- **`Plan parallelism: serial`** constrains scheduling, not actual checkout isolation, atomic writers or serial delivery-merge safety.
- **L2 就绪 = 隔离事实 + 最终树事实**：`worktree_path` 唯一与 `working_branch` 对齐只证明隔离，不构成 L2 就绪；已有候选最终树与将要发布的最终 HEAD 须用 `mstar worktree verify --delivery-check <json>` 验证，一次 install/build/scoped-test 命令在临时 detached checkout 中运行。新 wave 的 commit 尚未存在时，派发前只验证已有候选树并把最终树检查记为 **pending**；每个 wave 的最终 HEAD 产生后、任务完成 / 依赖释放 / 发布之前再跑一次。中间 commit 不阻断派发或发布；逐 commit 验证仅限显式本地 bisect/release 诊断。两阶段步骤、环境前置与恢复语义 → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`** § Pre-dispatch checklist。
- **Strict Review-Once** after the SDD task loop: zero local static seats with a PR bot; one optional unified `code-reviewer` otherwise/offline. Scope fields stay aligned when a round is selected.
- **同消息规则**：implement invokes 同条消息发满；static review 仍受 Strict Review-Once 限制，不因批量派发自动增设席位。

> **Engine check:** run `mstar worktree verify <plan-id> --run <id>` (L1；入口模式 `mstar worktree verify --entry --run <id>`) / `mstar worktree verify --l2 --tracks <json>` (L2) (engine `l1PreDispatchCheck`, `l2PreDispatchCheck`) to verify the 同仓写隔离 gate above (per-track feature worktree, branch alignment) before parallel dispatch. The readiness half is `mstar worktree verify --delivery-check <json>` (engine `deliveryTreeCheck`) — a red final tree blocks the dispatch or publication the same way. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
