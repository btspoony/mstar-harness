# Phase 2: Autonomous Execute — per-plan loop + delivery worktree + lease

> Loaded by `mstar-iteration` SKILL.md on the **execute / resume** route. **Read `mstar-harness-core` first.** Entry = §2.0 五道闸全过；continuous execution / push 纪律 SSOT → `mstar-iteration` SKILL.md。

Field semantics → `mstar-artifacts/references/status-and-residuals.md`; CLI shapes/recovery → `mstar-use-cli/references/plan-and-workflow.md`. The primary coordinator uses public plan domain verbs on the ACTIVE DB route (atomic transactions/CAS/receipts live inside those verbs); leaves receive only assigned paths/scope.

## When it applies

Applies to Phase 2 (after Phase 1 via `pm-iteration`). Worktree isolation defaults remain active unless this turn explicitly passes `Worktree mode: waived` (§ Waiver); `Plan parallelism: serial` only serializes cross-plan implement scheduling and does not waive checkout isolation or serial delivery merges. 已发布 layer 的 merge-ready 修复走独立 fix feature worktree，不直接改 delivery checkout（`mstar-iteration/references/pr-stack.md`「Propagation」、`mstar-roles/references/project-manager/pr-delivery.md`「Fix boundary」）。

**Findings cleanup（默认 `allow-residual`）**：open finding 先经 `mstar plan issue-add` 捕获为 store issue 再离 InReview，披露 id / severity / 跟踪位置；`zero-residual` 仅显式 opt-in（`mstar-artifacts`「Findings cleanup modes」）。

## 2.0 前置条件（五道闸）

1. ACTIVE `execution_plans` 至少一条 plan `status` ≠ `Done`，且 `execution_registry` 含该 iteration（`mstar status validate` / `mstar plan status`）。
2. **Pre-implement gate = GO**：plan 已 locked、tasks ready（`mstar-phase-gates`）；安全缺漏由 auto-prepare 补齐。
3. 用户意图为 continue Autonomous Execute。
4. **Branch metadata gate**：确认 `--entry` 的 branch 元数据事实（`branch.base`/`branch.target` 已注册，无退役 `metadata.spec_integration_branch`/`metadata.merge_target`）。缺失则 STOP，按 §2.3 补齐，不默认 `main`/`master`。
5. **Worktree and concurrent-write safety**：独立 delivery checkout 与 feature checkouts 已备妥（`--entry` 校验 main-residency 与 recorded delivery checkout）。状态经控制 `{HARNESS_DIR}/store.db` 公共动词读写；计划/Assignment/SDD 用绝对控制路径；leaf Assignment 含绝对 `worktree_path`/`working_branch`/`plan_path`/`sdd_dir`；独立可写任务满足 L1/L2 隔离。

> **Engine-check pointer:** `mstar worktree verify --workflow <id> --entry` owns the workflow-entry facts (branch metadata, main residency, recorded delivery checkout, merge-lease state); per-plan L1 uses `mstar worktree verify --workflow <id> --plan <plan-id>`. Isolation contract → `mstar-branch-worktree`.

任一闸未通过则停回 Phase 1 或 Prepare。**全部行已 Done 但 `PR stack` 未发齐时**：跳过五道闸与 implement，执行 delivery-only 恢复——对账未发布 range/refs，补完 compound disposition 并提交到 layer ref，重测后按 `pr-stack.md` 发布，再进入 all-Done 转换。

## 2.1 Progress tracking（自有任务板，不用宿主 Todo 工具）

每个 wave 前记录目标（不调宿主 Todo 工具，`mstar-host` § `3. Plan & /goal Projections (No Host Todo Tools)`）：当前 `plan_id`、下一批 gates、分支 checkpoint；仅剩 1 个非 Done plan 时记 `phase-3-iteration-close`；首个 layer PR 发布时记 `delivery-chain`，整链证明后记 `workflow-close`（`references/command-shared-invariants.md` § Progress tracking）。

## 2.2 Read backlog

1. 读 `mstar-artifacts`；经 `mstar status validate` / `mstar plan status` 读执行行。
2. 列出 `Todo`/`InProgress`/`InReview`/`Blocked`（优先序：`InProgress` → `InReview` → `Todo` → unblock `Blocked`）。
3. 读 workflow `branch.base`/`branch.target`/`delivery.head_ref` 与 plan `metadata.primary_spec`。

## 2.3 Branch anchors + delivery worktree（Phase 2 入口）

本节 checklist 亦被 Phase 1 尾部复用（该路径不触发 `phase-2-entry`）。

**Branch anchors 解析顺序**（缺失则 STOP，不默认 `main`/`master`；门禁 → `mstar-branch-worktree/references/branch-authorization-and-policy.md`）：

1. ACTIVE workflow `branch.base`/`branch.target`（首个 accepted layer 后含 `delivery.head_ref` 与 `delivery_worktree_path`）。
2. 缺字段时读 compass frontmatter `iteration_base_branch`/`target_branch`。
3. compass 有值而权威缺失时走受守卫 workflow 动词（Phase 1 §1.5）；否则升级，不手改状态。
4. 仍缺则向用户确认 base/target，不因 `origin/HEAD` 指向 `main` 自动采用。
5. 各 plan feature branch 从当前 `delivery.head_ref` 分出（尚无 accepted layer 时从注册 `branch.base`）；`delivery.head_ref` 仅由 completion 前进。

**Delivery worktree（detached，所有模式含 waived）**：在主 checkout 按需 `git fetch`，用 `git worktree add --detach <delivery-path> '<commit>'` 建立（`<commit>` 按 `delivery.head_ref` tip → `delivery.base_sha` → 注册 `branch.base` commit 取值；目录已存在时在 clean checkout 就地 `git checkout --detach '<commit>'`），核对 `rev-parse HEAD === <commit>`。Merge 目标为 `delivery.head_ref`；QC merge-base 优先取 `branch.target`。

## Delivery worktree (Phase 2 entry) + control root

1. 解析 starting commit：`delivery.head_ref` tip → `delivery.base_sha` → 注册 `branch.base` commit；不可解析则 STOP。
2. 经 Git（`readMainWorktree`）解析 control root（primary checkout），校验其分支等于 main plan `Main worktree branch` 且未被非终态 workflow 占用；不符则 STOP，不切 main 分支。
3. 在独立路径建立 detached linked checkout：`git worktree add --detach <path> '<starting-commit>'`（已存在则 detach）。不复用主 checkout、不挂分支。
4. 经 `mstar worktree register` 将 canonical absolute `delivery_worktree_path` 写入 ACTIVE workflow。
5. 经 `mstar worktree verify --workflow <id> --entry` 校验存在、detached、HEAD 对齐与工作树干净。
6. 协调面产物全部从 `<main-repo-root>/{HARNESS_DIR}/` 解析（逐项路径 → `mstar-conventions/references/artifact-storage-paths.md`）；迁移源 `status.json`/`snapshot.json`/`residuals.json` 不是协调面。
7. **Phase 1 路线仅建并记录 checkout，不 push 任何分支**（Phase 1 工件默认 gitignored；全局 `{SPECS_DIR}` 在 Phase 3 提升）。每次 Phase 2 进入/恢复均校验既有 checkout 而非新建第二个；accepted layer 推进后在 clean checkout 执行 `git checkout --detach '<commit>'`，历史分叉则 STOP。

不从 feature worktree 缺失 gitignored `plans/` 推断 `Worktree mode: waived`。

<!-- host-hook: phase-1-lock -->
> Execute the active host reference's `## Host hooks` declaration for `phase-1-lock`; this file defines no host action.
>
> **Phase 1 路线仅一次**：在步骤 1–6 建立并记录 detached delivery checkout 后触发；后续 Phase 2 execute/resume 不再重触发。

### Atomic coordination writes

公共动词在控制 DB 事务内完成读-检-写、scope CAS 与 receipt；状态写只走公共动词。**Cross-plan parallel safety gate**（含 waived）：依赖、独立写入域与 L1/L2 隔离须成立，跨宿主共享同一 DB 事务权威；无共享协调权威时用 `Plan parallelism: serial`。delivery merge 始终串行。

<!-- host-hook: phase-2-entry -->
> Execute the active host reference's `## Host hooks` declaration for `phase-2-entry`; this file defines no host action.
>
> Phase 2 execute/resume entry：§2.0 与 §2.3 后的第一个 Phase 2 动作（Phase 1 复用 §2.3 时不触发）。

## 2.4 Per-plan loop（直到全部 Done）

跨 plan 并行受上述安全闸约束；delivery merge 始终串行。

### Rescheduling trigger（主动调度触发点）

<!-- host-hook: rescheduling-trigger -->
> Execute the active host reference's `## Host hooks` declaration for `rescheduling-trigger`; this file defines no host action.

唯一 procedure home（不另建 scheduler/DAG/ready register）。宿主 receipt 若存在仅记录评估事实，消费以下**五个冻结 reason**（不自造同义词；锚点契约 → `mstar-host` § 4）：

| reason | 触发时刻 |
| --- | --- |
| `before-wait` | 进入任何 wait 之前 |
| `result-settled` | 子任务完成、review 返回或消费结果后 |
| `dependency-changed` | 依赖事实变化（如 prerequisite 进入 dependent base） |
| `ownership-changed` | 可写路径、source branch 或 checkout ownership 变化 |
| `capacity-changed` | Native leaf capacity 随任务启停变化 |

PR tracker 结果按 `result-settled` 消费一次并派发所属 implementer（每 PR head 一个 pusher）；`sync-checkpoint` 的跨 plan Verification Checkpoint 独立运行（`mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints），均不新增第六个 reason。

**Delivery line advance & layer publication**：串行 merge 后以 `mstar plan done --delivery-base-sha/--delivery-result-sha/--delivery-layer-ref` 发布 layer ref 并推进 `delivery.head_ref`，再将 delivery worktree detach 对齐到结果提交。Task-reviewed range 可在 plan 完成前按 `pr-stack.md` 提前发布为 layer；landing 仍等所属 plan `Done`。size stop 只停该 PR，不停交付线或独立实现。

**决策步骤**：
1. 用户 steering 与真实 blocker 优先；已返回结果消费一次再判 acceptance（job 完成 ≠ accepted）。
2. 选择当前 workflow 内就绪行/本地任务（仅 primary coordinator 改状态）。
3. 排除已派发、已占有、终态、契约未就绪或真依赖未入 base 的工作（`mstar-sdd` § Dependent-task readiness）。
4. 应用约束：显式 serial 策略、native leaf capacity、DB CAS 与 L1/L2 隔离。
5. 一次性派发全部已授权 ready batch；仅 delivery merge 串行。
6. 无已授权动作则 native wait 一次，记 wait reason：`dependency` / `ownership` / `capacity` / `user-blocked` / `no-ready-work`。

结果仅在 transcript/ledger 记一行（reason、作用域、已派发 ID 或 wait/block reason）；不对不变的空 ready 集合重复自证或轮询。安全条件不变（idle ≠ 完成、不盗用/重复已占有工作、PR tracker 仅观察 triage、opaque `execution_policy` 不冒充引擎线性调度器）。

对本轮每个 active `plan_id`（默认可交错/并行）：

1. **Configure/source facts**：`mstar worktree verify --workflow <id> --plan <plan-id>` 校验源 checkout/branch；安全缺漏由 auto-prepare 补齐，显式修订走 `mstar plan prepare`（默认 PM Acceptance / `allow-residual` → `mstar-roles/references/project-manager/acceptance.md`）。
2. **Start**：可写派发前经 `mstar plan progress` 或直接状态推进离开 `Todo`（`evidence_paths` optional，默认 `[]`；无强制中间调用）。
3. **Implement → InReview**（默认 `execution_mode: sdd`，hotfix 可 `inline`）：载入 `mstar-sdd` 直接执行——fresh implementer + 任务切片/owned files（`mstar sdd workspace`/`task-brief`/`review-package` 与 `progress.md` 为可选助手）→ 选中时 fresh task reviewer → 修净后记录行状态并释放就绪后继。`capped`/`timed_out` 恢复 → `mstar-harness-core/references/run-outcome.md`。
4. **QC → PM Acceptance**：保持 `InReview`；跑完选中 QC 席位（`{SDD_DIR}/review/` + `qc-consolidated.md` + 主 plan 摘要）与 PM Acceptance → `mstar-roles/references/project-manager/acceptance.md`。本地报告是 advisory：`plan done` 时提供则如实记录，缺失或 lint 不完美写 `recovery.warnings[]` 继续；open 未处置 Steering Memo 硬拒绝。
5. **Direct completion after real serial merge**：
   - 在 clean detached delivery checkout 执行一次 `git -C <delivery-worktree-path> merge --no-ff --no-edit <reviewed-source-sha>`（用已配置 git 身份；缺失报 Blocked），保留真实两父 `[base, source]` 合并（若更早 batch 已集成，须安排最终 batch 产生真实合并而非 no-op）。
   - 建 layer ref 前在最终结果树通过双门：`mstar worktree verify --delivery-check <json>` 与 build probe，并在 pending `PR stack` 行写 `Build: pass (<command>)`；随后创建/推进 `iteration-stack/<workflow-id>/sNN` 并调用 `mstar plan done`（附 `--delivery-base-sha/--delivery-result-sha/--delivery-layer-ref`）。
   - 引擎核验两父、detached checkout 与祖先链后原子写 `Done` 并推进 `delivery.head_ref`。冲突时留在 `InReview` 解决或 abort，不造假 `Done`；响应丢失时按原 SHAs 重试 `plan done`，不重复 merge。
6. **Per-plan compound**：`Done` 后在 delivery worktree 执行 compound disposition（Q1–Q8）并写入 plan `## Review Gate Summary`。仅当产生 tracked `{KNOWLEDGE_DIR}`/`CONCEPTS.md` 变更时提交并推进 layer ref，随后在最终 HEAD 复检双门并刷新 `Build` 行；reasoned `skipped` 或无改动不建空 commit。
7. **Publish the layer**：按 `pr-stack.md`「Sizing」「Opening」「Tracking」量测 range、push layer ref、开 PR 并启 PR tracker。`## PR stack` 容忍 `Plan` / `Accountable plan` 表头；更早 `Done` plan 缺本地 layer ref 或表头不匹配属 Yellow（advisory `recovery.warnings[]`），补行/发布即可，不阻断完成。
8. **Cross-plan 进度同步**：更新 `delivery-compass.md` 的 `## Plans` 状态列。
9. **Next ready row/wave**：回到步骤 1。

全部 plan `Done` → **Phase transition gate**：停止 per-plan loop，打印 `## Phase 3: iteration-close`，按 `references/phase-3-iteration-close.md` §3.0–§3.5 执行。

### Same-round plan cleanup（timing lane 1；merge 成功同轮）

`mstar worktree cleanup --workflow <id> [--harness <path>] [--apply] [--remote] [--worktree <path>] [--all-workflows] [--verbose]`

先 dry-run 再 `--apply`（lane 1 不带 `--remote`；远端清理留给 Workflow Close Out）。cleanup 不改状态、不推进父迭代；受保护行保持 `refuse` 属正常行为。公开调用与恢复 → `mstar-branch-worktree/references/worktree-cleanup.md`「Public calls」。

## 2.5 Dispatch-first（implement 派发约束）

派发纪律 → `mstar-dispatch-gates` · `mstar-sdd` · `mstar-host` § 1。

- **SDD 默认**：独立 ready tasks 并行（各自 fresh implementer + 隔离 worktree）；sticky 可选（记录在 `{SDD_DIR}/implementer-session.json`，不作 Assignment front matter → `mstar-sdd/references/sticky-implementer-session.md`）；dispatch prompt 只给路径/任务切片；Assignment 含 `execution_mode: sdd`、绝对 `sdd_dir`/`worktree_path`/`working_branch`/`plan_path`；不把整份 plan 塞进单个 leaf 冒充 SDD；全部 task 后按需生成 `mstar sdd review-package MERGE_BASE HEAD` 交 plan QC。
- **Lead 边界**：PM 产品编辑遵循 `mstar-roles/references/project-manager.md` § PM Execution Boundary；写出 Assignment 但 `Subagent invokes issued: 0` 为 dispatch incomplete，补发 invoke 而不由 PM 顶替；QC 席位按 `mstar review seats`（`mstar-review-qc`）；`Findings cleanup` 默认 `allow-residual`。

## Feature worktree (per plan)

- 每个并发 active plan 使用独立绝对 `worktree_path` 与专属 feature branch（从 `delivery.head_ref` 或注册 `branch.base` 分出），且不同于主/控制 checkout 与 delivery checkout。
- 缺漏/修正经 `mstar plan prepare` 记录并在派发前校验；产品编辑在 feature worktree 进行，控制文档/state 使用绝对控制路径。
- 默认 L1（每 plan 一条可写轨）；同 plan 多轨须满足 L2 `parallel-writable-pre-dispatch`（`mstar-branch-worktree`）。

## Concurrent-write exclusion

行状态写入依赖 DB 事务/CAS/receipts 与已校验源元数据，不依赖历史 per-row lease；无历史 lease 的 `InProgress` 行不构成 orphan 失败。

## Multi-plan parallelism

Cross-plan parallel safety gate 在是否 waived 下均适用；delivery merge 始终串行。

## Serial delivery-merge safety

`execution_integration_leases` 保护并发 delivery 写者（不授新席位、不按时长盗取）。失败或未完成的 Git merge 须先清理/证明结果，再走 public verb 收尾。

## Waiver

本轮显式 `Worktree mode: waived`（或等价用户指令）仅豁免 per-plan feature worktree 默认；dedicated delivery checkout 与主 checkout 分支保持不变。waiver 不豁免 cross-plan parallel safety gate（无共享控制库时用 `serial`）；命令不从缺失 worktree 或单会话自动推断 waiver。
