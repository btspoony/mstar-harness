# Phase 2: Autonomous Execute — per-plan loop and isolated delivery
> Loaded by `mstar-iteration` on **execute / resume**. Read `mstar-harness-core` first。连续执行/push 纪律归 SKILL.md §2.6。
Applies after Phase 1 via `pm-iteration`. Worktree isolation remains active unless this turn explicitly passes `Worktree mode: waived` (§ Waiver). Delivery merges are always serial. Findings use plan-linked collaboration issues (`mstar issue add`); unresolved critical findings block approval.
## 2.0 前置条件（五道闸）
1. **Run active**：`mstar run status --run <id>` 返回 active，且至少一个登记 plan 尚未 `Done`。
2. **Pre-implement gate = GO**：plan locked、tasks ready（`mstar-phase-gates`）。
3. 用户意图为 continue Autonomous Execute。
4. **Branch metadata gate**：ledger 的 base/target 与 compass 一致；缺失则 STOP，不默认 `main`/`master`。
5. **Worktree / concurrent-write safety**：主 checkout、detached delivery checkout 与各 feature checkout 分离；track 的绝对 `worktree_path`/branch 与 ledger 一致，可写路径无冲突。用 `mstar worktree verify --run <id> --entry` 与 `--plan <plan-id>` 核验。
任一闸失败即停回 Phase 1 / Prepare。全部 plan `Done` 但 PR stack 尚未发齐时，跳过实现，对账未发布 range/refs 与 compound disposition，补发 layer 后再进入 Phase 3。
## 2.1 Progress tracking
不使用宿主 Todo。每个 wave 在 compass `## Plans` 记录当前 plan、下一批 gates 与分支 checkpoint；用 `mstar run track` 记录真实 track head/PR。仅剩一个非 Done plan 时准备 close；首个 layer PR 发布后跟踪 delivery chain。
## 2.2 Read backlog
1. 读各 plan 文档与 compass；执行事实读 `mstar run status --run <id>`。
2. 优先级：`InProgress` → `InReview` → `Todo` → 解除 `Blocked`。
3. 核对 ledger base/target、track branch/head/PR 与 plan `metadata.primary_spec`。
## 2.3 Branch anchors and delivery worktree
- base/target 以 run ledger 为准，并与 compass 对齐；缺失时回 Phase 1 确认，不猜默认分支。
- 在主 checkout 按需 `git fetch`，从 base（首次）或已 landed predecessor 建 detached checkout：`git worktree add --detach <delivery-path> '<commit>'`。恢复时先核验既有 checkout，HEAD 必须等于预期 commit；不新建第二个。
- 用 `mstar run track --run <id> --track <delivery-track> --worktree <abs> --branch <delivery-ref>` 记录 delivery checkout 与 layer ref。`mstar run init` 必须带 `--plan <plan-id>`（或让首个 track id 等于 plan id）：`worktree verify --run <id> --entry` 以 `ledger.plan ?? tracks[0].id` 解析 `{PLAN_DIR}/<planId>.md` 的 `main_worktree_branch` 声明，缺失会拒绝 `worktree.entry.plan-not-found`。
- `mstar worktree verify --run <id> --entry` 校验存在、detached、HEAD 与干净度。所有控制面路径从 `{HARNESS_DIR}` 解析。
- Phase 1 路线只建立并记录 checkout，不 push。后续 accepted layer 落地后，在 clean checkout detach 到新 commit。
## 2.4 Per-plan loop（直到全部 Done）
跨 plan 仅在依赖、可写域与 L1/L2 隔离成立时并行；否则串行。每个 active plan：
1. **Configure**：`mstar worktree verify --run <id> --plan <plan-id>` 校验 feature checkout/branch；缺漏先修正再派发。
2. **Dispatch**：默认 SDD，独立 ready tasks 用 fresh implementer + 隔离 worktree；Assignment 含绝对 worktree/branch/plan 路径与 owned files。写出 Assignment 不等于已派发。
3. **Implement → review**：任务完成后按需 fresh task reviewer；全部 task 后运行有界只读 verifier。Strict Review-Once：PR-bot 仓库本地 0 席；无 bot/离线最多一轮统一 `code-reviewer`。
4. **验证 / PM Acceptance**：保持 `InReview`，用 `mstar verify status --run <id>` 读取证据与 checkpoint；仅激活生命周期时执行 PM Acceptance（`skills/pm/references/acceptance.md`）。问题写入 plan-linked issues；未处置 Steering Memo 硬停。
5. **Publish layer**：按 `references/pr-stack.md`「Sizing」测 range、build 与 final-tree check，写 `PR stack` 行，push layer ref 并开 PR。
6. **Drive merge**：按 `mstar-delivery/references/pr-delivery.md` 处理 CI/review、thread gate 与 merge authorization；发布或 merge-ready 不等于 Done。
7. **Git landing proof**：PR merge 后 fetch target，执行 `mstar run land --run <id> --track <track-id> [--merge-commit <sha>]`。它通过纯 Git `proveLandedDelivery` 验证 accepted content 已到 target；未处置 Steering Memo 拒绝 `coordination.steering-unresolved`；失败保持当前状态并修复，不伪造 landed。
8. **Done + compound**：landed evidence 齐备后把 plan 标 `Done`，同步 compass。执行 `mstar-knowledge` compound disposition 并写 plan `## Review Gate Summary`；有 tracked 变更才提交并推进 layer，reasoned `skipped` 不建空提交。
9. 回到下一个 ready plan/wave。
全部 plan `Done` → 停止 per-plan loop，打印 `## Phase 3: iteration-close`，执行 `references/phase-3-iteration-close.md`。
## 2.5 Dispatch-first boundaries
- PM 产品编辑遵循 `skills/pm/SKILL.md` § PM Execution Boundary；不满足 bounded-lead 的修复派发 `fullstack-dev` / `ops-engineer`。
- PR tracker 只观察、triage 与返回 evidence，不 merge、不收授权、不写 chain records；修复回所属 implementer，每个 PR head 一个 pusher。
- 同一轮完成派发或指名下一 Assignment；不得用「是否继续」结束可执行工作。
## Feature worktree
每个并发 active plan 使用独立绝对 worktree 与专属 feature branch，从 base 或当前 landed predecessor 分出，且不同于主/控制 checkout 与 delivery checkout。L1 默认每 plan 一条可写轨；同 plan 多轨须满足 L2 `parallel-writable-pre-dispatch`（`mstar-branch-worktree`）。产品编辑只在 feature worktree。
## Waiver
本轮显式 `Worktree mode: waived` 仅豁免 per-plan feature worktree 默认；主 checkout 不切 lifecycle 分支，dedicated detached delivery checkout 与串行 merge 仍必需。waiver 不豁免跨 plan 写隔离；命令不从缺失 worktree 自动推断 waiver。
