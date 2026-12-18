# Phase 2: Autonomous Execute — per-plan loop + delivery worktree + lease

> Loaded by `mstar-iteration` SKILL.md on the **execute / resume** route, and by the Phase 2+ entry layer. **Read `mstar-harness-core` first.** Entry = §2.0 五道闸全过；continuous execution / push 纪律（§2.6）的 SSOT 仍在 `mstar-iteration` SKILL.md。

Field semantics → `mstar-artifacts/references/status-and-residuals.md`; public parameter shapes and recovery → `mstar-use-cli/references/plan-and-workflow.md`. The primary coordinator uses ordinary plan domain operations on the ACTIVE DB route. Atomic writes, CAS and operation receipts belong inside those actions; no per-plan identity, claim or transfer step is required. Leaf executors receive only assigned paths/scope, never coordinator session references. This reference owns the iteration execution checklist, not another field or transport protocol.

## When it applies

**Phase 2**（SKILL.md execute/resume route + `pm-iteration` resume/drive and autonomous entry
layer；Phase 1 via `pm-iteration` ends before this）. Defaults are **hard** unless the current turn
explicitly waives via Assignment `Worktree mode: waived` (or equivalent user
instruction), within the limited scope in § Waiver; main residency and the
dedicated delivery checkout remain mandatory. `Plan parallelism: serial` is **not** a waiver — it only forces
serial cross-plan **implement** scheduling while checkout isolation, atomic coordination
and workflow-wide serial delivery-merge safety remain required.

Phase 1 Review & Edit may edit uncommitted docs on the primary checkout under the Prepare policy (bounded exception; the main worktree never switches branch). The delivery-worktree safety gate
starts at **Phase 2 entry** — Phase 1 did walk §2.3's delivery-worktree checklist once at its end (`pm-iteration`'s delivery-worktree step), but the gate those steps guard opens only when Phase 2's per-plan loop begins.

**Phase scope**：本参考仅约束 **Phase 2**（含 serial delivery merge 与「control root / delivery worktree 禁止产品编辑 / 每 plan feature worktree」）。已发布 layer 的 merge-ready 修复同样 **不**直接在 delivery checkout 上改——产品修复走独立 fix feature worktree，review 后由该 PR 的单一 pusher merge 回它的 layer ref，coordinator 再串行推进交付线并向上层传播 → **`mstar-iteration/references/pr-stack.md`**「Propagation」，修复边界 → **`mstar-roles/references/project-manager/pr-delivery.md`**「Fix boundary」。

This Phase owns the complete per-plan dispatch loop: entry checks, progress tracking, backlog, delivery line/checkout management, isolated implementation, QC, PM Acceptance, real serial merge, direct Done and dispatch-first discipline. Read §2.0–§2.5 and the workflow merge-exclusion guidance below before iteration execution.

**Findings cleanup（默认）**：Phase 2 Assignment 默认 **`Findings cleanup: allow-residual`**；open finding 先经 `mstar plan issue-add` 捕获为 store issue，再离 InReview，并披露 id / issue severity / 跟踪位置。`zero-residual` 为显式 opt-in；清理与披露权威 → **`mstar-artifacts`**「Findings cleanup modes」。project register 无条件退役为迁移历史。

## 2.0 前置条件（五道闸）

进入 Autonomous Execute 前必须满足：

1. ACTIVE `execution_plans` 至少一条 plan `status` ≠ `Done`，且 `execution_registry` 含该 iteration（经 `mstar status validate` / `mstar plan status` 读取）
2. **Pre-implement gate = GO**：plan 已 locked、tasks ready（见 `mstar-phase-gates`）
3. 用户意图为 **continue Autonomous Execute**（推进迭代 Execute、继续 per-plan 循环等）
4. **Branch metadata gate:** verify the `--entry` branch-metadata fact (workflow `branch.base` / `branch.target` registered, and no ACTIVE plan row carrying the retired `metadata.spec_integration_branch` / `metadata.merge_target`); resolve missing facts through §2.3. Missing → **STOP**; never default to `main` / `master` (default-branch prohibition → **`mstar-branch-worktree/references/branch-authorization-and-policy.md`** § Git 功能分支门禁（业务仓库）).
5. **Worktree and concurrent-write safety:** establish a separate delivery checkout and distinct feature checkouts before writable dispatch; verify the `--entry` main-residency and recorded-delivery-checkout facts. Record missing or corrected source branch/worktree through ordinary prepare. Execution state is read/written through public verbs against control `{HARNESS_DIR}/store.db`; authored plans, Assignments, iteration package, SDD and append-only `notes.jsonl` use absolute control paths. Leaf Assignments include absolute feature `worktree_path`, `working_branch`, control `plan_path` and `sdd_dir`. Shared coordination writes use the control DB transaction/CAS authority; independent writable tasks use L1/L2 isolation. Missing gitignored plans in a feature checkout never justify waiver. Serial scheduling does not waive checkout isolation; delivery merges always remain serial.

> **Engine-check pointer:** `mstar worktree verify --workflow <id> --entry` owns the workflow-entry facts (branch metadata, main residency, recorded delivery checkout, merge-lease state — the engine-enforced subset only); per-plan L1 uses `mstar worktree verify --workflow <id> --plan <plan-id>`. `mstar-branch-worktree` owns the L1/L2 isolation callout. These checks do not confer row authority.

任一 false → **stop**。Phase 1 / Prepare 未完成 → 先完成 Phase 1 或 per-plan Prepare，再进入本 Phase。

**Resume with every row Done:** when the compass `PR stack` record shows fewer published layers than the accepted delivery line holds, the resume does not enter these five gates or implement admission, and does not jump to iteration-close: it runs the delivery-only recovery — first reconcile that unpublished reviewed range against the exact refs, so the range published is the range those refs hold; then any plan whose compound disposition is not yet recorded completes it, with its tracked output committed on the delivery line (the plan's layer ref) and its outcome recorded in the plan's `## Review Gate Summary`, and any disposition already recorded is verified: its tracked output is committed on the delivery line when that capture produced tracked changes — an uncommitted capture is completed again — while a recorded no-change disposition is itself sufficient; the range is then measured again and published per `pr-stack.md`「Layer」「Sizing」「Opening」— then continues to the all-Done transition.

## 2.1 Progress tracking（自有任务板，不用宿主 Todo 工具）

每个 plan wave 启动前在 Morning Star 自有进度载体（`{HARNESS_DIR}/store.db`、`{PLAN_DIR}`、`{SDD_DIR}/progress.md`）记录本波目标，防止范围漂移；**禁止**调用宿主 Todo 工具（见 `mstar-host` § `3. Plan & /goal Projections (No Host Todo Tools)`）：

| 跟踪载体 | 记录范围 | 最小集合 |
|----------|----------|---------|
| `store.db` / `{PLAN_DIR}` / `{SDD_DIR}/progress.md` | 当前 `plan_id` 与波次里程碑 | 当前 `plan_id`；下一批 gates（implement/QC/**PM Acceptance**）；分支 checkpoint；**仅剩 1 个非 Done plan 时记录 `phase-3-iteration-close`**（open 直至 §3.5）；首个 layer PR 发布时记录 **`delivery-chain`**，整链证明记录后记录 **`workflow-close`**（关闭条件 → `mstar-iteration/references/command-shared-invariants.md` § Progress tracking） |

SSOT = ACTIVE `store.db` 执行行 + `{PLAN_DIR}/` authored plans + `{SDD_DIR}/progress.md`；不向宿主 Todo 工具同步或投影。

## 2.2 Read backlog

1. 读 `mstar-artifacts`；经 `mstar status validate` / `mstar plan status` 读取执行行与 DB 根 register
2. 列出当前权威 `status` ∈ `{Todo, InProgress, InReview, Blocked}` 的 plan（优先级：`InProgress` → `InReview` → `Todo` → unblock `Blocked`）
3. 读 workflow `branch.base` / `branch.target` / `delivery.head_ref` 与 plan `metadata.primary_spec`

## 2.3 Branch anchors + delivery worktree（Phase 2 入口）

本节的 delivery-worktree checklist **也被 Phase 1 路线复用**（`pm-iteration` Phase 1 的 delivery-worktree 步骤），且在该路线上**不**触发 `phase-2-entry`。

**Branch anchors 解析顺序**（任一环节缺失则 STOP，**禁止**默认 `main`/`master`；门禁与例外 → **`mstar-branch-worktree/references/branch-authorization-and-policy.md`** § Git 功能分支门禁（业务仓库））：

1. ACTIVE workflow 执行行 → `branch.base` / `branch.target`；首次 accepted layer 之后还有 `delivery.head_ref` 与 `delivery_worktree_path`（plan 行只携带 `metadata.iteration_refs`）
2. 若缺字段 → 读当前 compass frontmatter 的 `iteration_base_branch` / `target_branch`：优先 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md`，否则 legacy flat compass
3. compass 有值而当前权威无值 → 经受守卫公共 workflow 动词处理（Prepare 注册/修订见 Phase 1 §1.5）；没有合法修订路径则升级，不手写状态。
4. 仍缺 → 向用户确认 base / PR target；**不得**因 `git symbolic-ref refs/remotes/origin/HEAD` 指向 `main` 就自动采用
5. 各 plan 的 feature branch 从当前 delivery head ref 分出（尚无 accepted layer 时从注册 `branch.base`）；`delivery.head_ref` 是唯一串行合并点，只由 completion 前进，**不**接受手工指定或 anchor repair

**Delivery worktree（所有模式 — HARD）**按下方「Delivery worktree (Phase 2 entry) + control root」checklist 建立并记录：它是一个 **detached** checkout（绝不挂分支），HEAD 跟随交付线（`delivery.head_ref`，尚无 accepted layer 时为 `delivery.base_sha` 或注册 base 的 commit）。

**Git 操作（含 `Worktree mode: waived`）**：

1. 在主 checkout 按需 `git fetch` 确认记录的 `iteration_base_branch` 与交付线 ref 存在；主 checkout 保持记录分支。
2. 用一个**参数**创建 detached checkout：`git worktree add --detach <delivery-path> '<commit>'`（`<commit>` = 记录的 `delivery.head_ref` tip，否则 `delivery.base_sha`，否则注册 `branch.base` 的 commit）。永不对已存在路径 `worktree add`——那里的 clean checkout 就地 `git -C <delivery-path> checkout --detach '<commit>'`。
3. `git -C <delivery-path> rev-parse HEAD` 必须等于 `<commit>`；后续 merge 仅在该 checkout。waiver 仅豁免每 plan feature worktree 默认，不豁免 delivery 协调 checkout；产品写入仍须避开主 checkout 和 delivery checkout。

Merge 目标就是 `delivery.head_ref`（尚无 accepted layer 时是注册 base 的 commit）。QC merge-base 参照优先用当前权威 workflow `branch.target`（执行行；或 PM 书面指定 base），不无依据写死 `origin/main`。

## Delivery worktree (Phase 2 entry) + control root

1. Resolve the starting commit in this order: the recorded `delivery.head_ref`
   tip, else the pinned `delivery.base_sha`, else the registered `branch.base`
   commit. Any unresolvable choice → **STOP**; never substitute `main`/`master`.
2. Resolve the **control root** = the **primary checkout** (main worktree) via
   Git (`readMainWorktree`); verify its attached branch equals the recorded
   **`Main worktree branch`** from the main plan header and is not owned by any
   non-terminal workflow — mismatch → **STOP** (never switch main; never
   substitute `branch.base`).
3. Create the dedicated **delivery worktree** as a detached linked checkout
   distinct from the main worktree:
   `git worktree add --detach <path> '<starting-commit>'`; never add a worktree
   over an existing path — detach that existing clean checkout instead. Never
   reuse the primary checkout for delivery merges and never attach the checkout
   to a branch.
4. 经 `mstar worktree register` 记录 canonical absolute repository-root
   `delivery_worktree_path` 到 ACTIVE workflow 执行行（形状以 help 为准）。主 worktree 由 Git 派生，不是该字段。
5. Verify the recorded delivery checkout — exists, detached (no attached branch), HEAD at the recorded
   delivery line and working tree clean before merge operations — via the `--entry` delivery-checkout fact (`mstar worktree verify
   --workflow <id> --entry`).
6. 从 **control root** 解析协调面：所有协调面产物（ACTIVE authority、authored plans、iteration package、SDD tree、retained notes）都在 `<main-repo-root>/{HARNESS_DIR}/` 下，逐项路径 → **`mstar-conventions`** `mstar-conventions/references/artifact-storage-paths.md`。迁移源 root `status.json` / workflow `snapshot.json` / session envelopes **不是**协调面（runtime consumer 读写被拒）；project `residuals.json` 是迁移历史，当前构建不读写，findings 权威始终是 store issues。
7. **Phase 1 route — record the checkout, push nothing.** There is no iteration branch to create or push: the delivery line advances only through plan completion. Phase 1 writes only default-gitignored paths — compass / plans / the `<iteration-id>/` package — while the global `{SPECS_DIR}` is written at Phase 3 iteration-close promotion (`phase-3-iteration-close.md` §3.5) and joins the delivery line with the close commit. The primary checkout keeps its uncommitted Phase 1 docs, never switches branch, and carries no docs or unrelated user changes into the delivery worktree (Phase-1 bounded exception → `phase-1-prepare.md` §1.6).
   **Every Phase 2 entry — first execute and resume alike, including the first entry after an auto-continued Phase 1 — verifies the recorded checkout instead of creating a second one**: detached (no attached branch), clean tree, and HEAD equal to the recorded delivery line (or its `delivery.base_sha` / registered-base fallback). Realign only by `git checkout --detach '<commit>'` in that clean checkout once a landed layer advanced the line; diverged history is **STOP**, never forced, and there is no upstream ref to reconcile.

The coordinator refreshes the authoritative control-root workflow view before a plan mutation or delivery-merge action. Public verbs re-read state and merge exclusion in the DB transaction and check scope CAS. No row claim/release/transfer step is introduced.

**Do not** infer `Worktree mode: waived` from a feature worktree's missing gitignored `plans/` → **`mstar-branch-worktree`** § Worktree mode: waived.

<!-- host-hook: phase-1-lock -->
> Execute the active host reference's `## Host hooks` declaration for `phase-1-lock`; this file defines no host action.
>
> **Phase 1 route only, exactly once**: it fires after checklist steps 1–6 left the detached delivery checkout recorded at the registered base commit (there is no branch to push). Any later walk of §2.3 — the first Phase 2 execute or a resume — never re-fires it (repeat semantics → active host reference).


### Atomic coordination writes

The plan/workflow domain writers own the complete read-check-write transaction. Control DB authority uses transactions, scope CAS and operation receipts; snapshot lockdirs are migration-era artifacts, never proof. All state writes use public domain verbs. Read-only validators do not authorize raw snapshot edits or replace a mutation.

**Cross-plan parallel safety gate** (including waived): dependencies, independent write ownership and L1/L2 checkout isolation must hold. Writers use the shared control DB transaction/CAS authority; cross-host execution does not bypass that authority. Without that shared coordination authority use `Plan parallelism: serial`. Waiver alone supplies no race authorization.

Before writable dispatch, verify the actual source checkout/branch against ordinary row metadata and the leaf Assignment, not a row holder/session. Never steal another workflow's write or merge claim; direct completion releases only applicable exclusion for its verified attempt. Delivery merges always remain serial.


<!-- host-hook: phase-2-entry -->
> Execute the active host reference's `## Host hooks` declaration for `phase-2-entry`; this file defines no host action.
>
> 这是 **Phase 2 execute/resume entry**：§2.0 五道闸与 §2.3 的 branch / worktree 解析之后的第一个 Phase 2 动作，位于 per-plan loop 之前。Phase 1 路线的 `pm-iteration` Phase 1 步骤只**复用** §2.3 的 delivery-worktree 步骤，**不**触发本 anchor。

## 2.4 Per-plan loop（直到全部 Done）

Cross-plan ready work follows the **Cross-plan parallel safety gate** above, including under an explicit worktree waiver. Delivery merges stay serial. No per-row execution lease/bind/claim qualification exists.

### Rescheduling trigger（主动调度触发点）

<!-- host-hook: rescheduling-trigger -->
> Execute the active host reference's `## Host hooks` declaration for `rescheduling-trigger`; this file defines no host action.

Phase 2 缺的不是新调度器，而是一个**具名的重新评估时刻** —— `Rescheduling trigger` 就是它。本文件是 procedure 的**唯一 home**：**不**新增 scheduler / DAG / 第二 ready-state register，判断仍由 PM 按下列步骤做出，结果只落在 PM 正常 transcript / ledger。

**五个冻结 reason**（trigger 触发词；宿主若在 `rescheduling-trigger` 锚点声明 receipt，消费的是**同一词汇** —— 该 receipt 只记录「已按本 procedure 评估」的事实 + decision/reason，**不**推断依赖就绪、**不**选择派发；**禁止**自造同义词 —— 锚点契约 → **`mstar-host`** § 4. Host Hooks (Anchor Contract)）：

| reason | 触发时刻 |
| --- | --- |
| `before-wait` | 进入任何 wait **之前** |
| `result-settled` | 结果落定后：子任务完成、review 返回，或消费已返回结果 |
| `dependency-changed` | 依赖事实变化（例如已审 prerequisite 已进入 dependent 的 assigned base） |
| `ownership-changed` | Assigned writable paths, source branches or checkout ownership change |
| `capacity-changed` | Native leaf capacity changes as tasks start or settle |

PR tracker 返回的结果是 `result-settled` 输入之一：只消费一次，把确认的 finding 作为普通 fix 派发给所属 implementer（每 PR head 一个 pusher），并在下一次 delivery line advance 时按既有 reason 安排传播触发点——不新增第六个 reason，也不把 tracker 报告当成已接受的工作 → `mstar-iteration/references/pr-stack.md`「Tracking」「Propagation」。

本节只管派发调度：`Rescheduling trigger` 五个冻结 reason 保持仅用于调度判断。若 plan 声明 `verification_cadence: sync-checkpoint`（正文 `## Verification Checkpoints`），跨 plan Verification Checkpoint 与之分离——被门控的 plan 落到 `delivery.head_ref` 后、依赖它的 plan 开始构建前，由生产方运行 Verification Checkpoint Probe，PM 将干净盲包交只读 `verifier` 脉冲，并按 `on-track` / `impl-drift` / `goal-or-assumption-break` / `evidence-missing` 路由恢复（契约 → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints）；它不新增第六个调度 reason，无关就绪工作继续并行，`on-track` 零人工中断，权威与审阅席位不变。

**Delivery line advance**：每次 coordinator 串行 merge 后，结果提交经 `mstar plan done` 的 `--delivery-base-sha` / `--delivery-result-sha` / `--delivery-layer-ref` 发布为该 plan 的 layer ref，并写入 `delivery.head_ref`；随后把 delivery worktree 对齐到该提交（clean checkout 中 `git checkout --detach <result>`）。交付线没有独立 upstream 同步：push 只按 layer ref 的普通 push cadence（`pr-stack.md`「Opening」）。size stop 只停该 layer PR，从不停已接受的交付线。

**Layer publication**：task-reviewed delivery range（含为某个 dependent task 先合入的 earlier batch）可在其 plan 完成前即按 `pr-stack.md`「Layer」「Opening」发布为 layer；landing 仍等该 accountable plan 的 `Done`。发布被停住（size stop、interruption）的 layer，无论其 plan 行状态如何，都在本 checkpoint 对 compass `PR stack` 记录做对账，并在停止条件解除后发布；发布延迟从不延迟独立实现的派发。

**决策步骤**（每次 checkpoint 按序执行）：

1. **用户 steering 与真实 blocker 优先于**任何调度续行；已返回结果**只消费一次**并判定其 acceptance —— **禁止**把 job completion 当作 accepted work。
2. **Select work:** consider ready rows and their local tasks within the selected workflow. Only the primary coordinator changes row/workflow state.
3. **Exclude unavailable work:** dispatched, already owned, terminal, contract-not-ready or genuinely dependent work. A prerequisite is ready only after its reviewed commit enters the dependent task's assigned base (`mstar-sdd` § Dependent-task readiness). Active leaf scope and `BASE_SHA` remain fixed; revise undispatched work before dispatch.
4. **Apply constraints:** current user/plan serial policy, native leaf capacity, engine CAS, atomic coordination and L1/L2 isolation. Shared files/session/ledger or missing integration interfaces create serial edges; numbering and unrelated QC/PM Acceptance do not.
5. **Dispatch the full authorized ready batch:** use native leaf dispatch; no secondary primary PM transport. Only the coordinator's delivery merge is serial.
6. **没有有用且已授权动作 → native wait 一次**，并写下真实 wait reason：`dependency` / `ownership` / `capacity` / `user-blocked` / `no-ready-work`。

**结果记录**：正常 PM transcript / ledger 的一行即可 —— checkpoint reason、考虑过的作用域、已派发 ID 或具体 wait / block reason。**禁止**：重复完成投递、tick 计数、「still waiting」报告、对**不变的空 ready 集合**反复自证或重跑同一推理、为保持忙碌而造工作、timer / 轮询循环。等待是合法结论 —— 同一组未变事实**只陈述一次**；只有新事实（显式用户消息、新的已接受结果、dependency / ownership / capacity 观察变化）才重新打开 checkpoint，「turn 结束」不是理由。

**checkpoint 不放宽任何既有安全条件**：

- Native background leaf tasks remain the task transport.
- Host idle status is not evidence that all tasks/jobs settled; native wait/completion delivery remains host-owned, never a polling loop.
- Never duplicate owned/running/completed work or change an active assigned base. Checkout names, idle age and terminal labels confer no authority.
- delivery merge 到 `delivery.head_ref` 仍**串行**；跨 plan 并行仍受本节首段跨 plan 安全闸约束。
- PR tracker 只观察、triage 并报告：本 checkpoint 不让它获得 dispatch、merge 或 waiver 权限，修复仍由所属 implementer 在隔离 fix checkout 中完成。
- `execution_policy` 取值（如 `serial`）是 accepted-but-opaque：**禁止**描述为引擎强制的线性调度器；实际策略从当前用户 / plan 推导，并保留显式 serial 约束。

对每个本轮要推进的 active `plan_id`（**可交错 / 并行**是默认读法：非强制 plan A 全 Done 再 plan B，plan 编号或 task 编号本身都不是串行理由）：

1. **Configure/source facts:** show the selected workflow/plan, verify its feature checkout/branch (`mstar worktree verify --workflow <id> --plan <plan-id>`), and correct missing facts through ordinary prepare. Defaults are PM Acceptance / `allow-residual`; no ceremonial prepare is needed for valid metadata/defaults. A legacy active `mandatory` row uses ordinary prepare (which records `pm-acceptance`; there is no gate option) before completion → `mstar-roles/references/project-manager/acceptance.md`.
2. **Start:** record `Todo → InProgress` through ordinary `progress` before writable dispatch. Leaf Assignments carry front matter `worktree_path`, `working_branch` and control-root `plan_path` / `sdd_dir`; parallel tracks additionally satisfy L2 isolation.
3. **Implement → InReview** (product edits in the feature worktree; authored plans, iteration package and SDD use absolute control paths; execution state uses public domain verbs):
   - **默认 `execution_mode: sdd`**（多 task plan；hotfix 可 `inline`）。
   - PM 载入 **`mstar-sdd`** 后，按依赖与 ownership 派发 **独立 ready tasks 并行** 的 per-task 循环（**不是**一次派发 dev 做全部 tasks）：
     1. `mstar sdd workspace <plan-id>` → `{SDD_DIR}`
     2. `mstar sdd task-brief <plan-file> N` → `{SDD_DIR}/task-N-brief.md`；记录 `BASE_SHA`
     3. Dispatch **one** implementer subagent（`mstar-sdd/references/implementer-prompt.md`：brief 路径 + report 路径；**禁止**贴整份 plan）
     4. Implementer `DONE` → `mstar sdd review-package BASE HEAD` → task diff 文件
     5. 当该轮选择 task review 时，Dispatch **one** fresh task reviewer subagent（brief + report + diff + Global Constraints）
     6. Fix until any selected task review is clean; append `{SDD_DIR}/progress.md`; update the authoritative row through `mstar plan progress` and the authored plan checkbox.
     7. Release ready dependent tasks without waiting for unrelated tasks; PM alone writes shared progress, and state changes use public verbs.
   - After each accepted Completion Report, the primary coordinator updates the row through `mstar plan progress` and the main plan. Status is `InProgress`, `InReview` or `Blocked`, never `Done`; paths remain within the resolved plan/SDD area. Leaves never write execution state.
   - `capped` / `timed_out` / interrupted runs resume from `{SDD_DIR}/resume-checkpoint.json` (`mstar sdd checkpoint` / `mstar sdd resume`); unsupported conditions, inherited origin and per-host capability disclosure → **`mstar-harness-core/references/run-outcome.md`** § Per-limit facts.
4. **QC → PM Acceptance:** keep InReview; finish any selected SDD task review, then independent plan QC over the selected seats (default single seat; tri override; inline single-seat exception) and PM-owned acceptance → `mstar-roles/references/project-manager/acceptance.md`. Reports land in `{SDD_DIR}/review/`; every selection writes `qc-consolidated.md`, and durable summaries go in the main plan. Capture/disclose findings under the effective cleanup policy; residuals never select another acceptance owner.
5. **Direct completion after the real serial merge:** in the clean detached delivery checkout (`delivery_worktree_path`; HEAD equals the delivery-line commit — `delivery.head_ref` resolved to its commit when present, else `delivery.base_sha`, else the registered `branch.base` commit), record the actual base SHA and explicitly run `git -C <delivery-worktree-path> merge --no-ff --no-edit <reviewed-source-sha>` once. **Before creating the ref**, pass the two publication gates on the final result tree — the final-PR-tree install/build/test check (`mstar worktree verify --delivery-check <json>`) and the build probe at that result — and write `Build: pass (<command>)` into the layer's pending `PR stack` row; then create or advance the plan's layer ref `iteration-stack/<workflow-id>/sNN` to that result. Supply QC/PM Acceptance/source-review evidence and the delivery group `--delivery-base-sha <base> --delivery-result-sha <result> --delivery-layer-ref <ref>` to `mstar plan done`. The engine verifies the layer ref resolves to the result, the result carries exactly the two parents `[base, source]`, the delivery checkout is detached at the recorded line, and merge/source/review ancestry holds; it re-witnesses Git at commit, then atomically writes Done/completion evidence, advances `delivery.head_ref` and retains source ownership metadata. It releases only applicable write/merge exclusion. No pre-merge state record or ownership-transfer sequence is required.
   - The delivery merge commit uses the already-configured identity; identity refusal is Blocked, never fabricate or use per-commit identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).
   - On merge conflict, retain InReview and resolve or explicitly abort Git in that same checkout; do not invent Done. After a completed merge, retry complete with the same actual SHAs, never repeat the merge because a response was lost. Exact operation replay does not re-run Git or rewrite timestamps. Missing scope facts use ordinary prepare; actual Git conflicts must be resolved, not suppressed by state edits.
   - **Completion witness:** the merge completion proves is a real two-parent merge whose second parent is the QC-reviewed source SHA and whose `delivery.result_sha` is that resulting merge commit; when earlier batches were already integrated, plan the final batch so this merge still exists, and never record an already-integrated no-op as the merge.
6. **Per-plan compound:** after `Done`, run the compound disposition (Q1–Q8; `created` / `updated` / reasoned `skipped`) in the delivery worktree and record the outcome in the plan's authored `## Review Gate Summary` — the engine completion payload is already written and is not amended. Commit the tracked `{KNOWLEDGE_DIR}` / `CONCEPTS.md` changes and advance the plan's layer ref over them **only when the capture changed tracked files**; a reasoned `skipped` with no tracked change is satisfied by the recorded outcome and creates no empty commit. **When the capture advanced the layer ref, re-satisfy the publication gates on the final range before step 7 publishes**: rerun the final-PR-tree install/build/test check and the build probe on the final HEAD, and refresh the pending `PR stack` row's `Build` cell to that HEAD; a reasoned `skipped` or a capture with no tracked change leaves the pre-completion evidence valid, and step 5's gates still run before `plan done` because completion requires the ref to exist. Never defer the disposition to iteration-close, and never start the next row before this step finishes.
7. **Publish the layer**（`mstar-iteration/references/pr-stack.md`「Layer」「Sizing」「Opening」「Tracking」）：layer ref 与 `Build` 行已在 step 5 的门禁后建立，并在 step 6 推进 ref 时按最终 range 复检；这里按「Sizing」量测该 delivery range（size 档处置与 owner 书面例外），再按「Opening」push layer ref 并开 PR；`PR stack` 行字段由「Records」拥有，不在此处复述。本 plan 首个 layer 发布时启动其 PR tracker。量测或发布未完成 → 停在该 layer，不推进它的下一层；其它 plan 的独立 ready 工作照常派发（推迟发布，不推迟实现）。若 compass 里更早的 `Done` plan 仍无 `PR stack` 行，下一次 `plan done` 以 `coordination.layer-unpublished` 拒绝——行内容可为真实 layer PR 或空 range 的 `—`，补写行后重试同一次 completion。
   - 这里只 push layer ref；交付线没有独立 upstream 同步（只由 completion 前进）。
8. **Cross-plan 进度同步**：更新 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md` 的 `## Plans` 表状态列
9. **Next ready row/wave:** continue from step 1; rows may interleave, while all delivery merges remain serial.

全部 plan `Done` → **Phase transition gate**（见 `mstar-iteration` SKILL.md **Phase transition gates** 表）：

1. **STOP** per-plan loop — 禁止 merge 后继续下一 plan、禁止会话结束语；loop 在 iteration-close 之前结束，execute 期间发布 layer PR 是预期行为，开 PR 不等于交付。
2. 打印 **`## Phase 3: iteration-close`**。
3. 按 **`references/phase-3-iteration-close.md`** §3.0 起独立执行至 §3.5。final plan 的 Assignment / closure 仅作输入，**不能**替代 Phase 3 gate。

### Same-round plan cleanup（timing lane 1；merge 成功同轮）

After the successful real delivery merge and row Done, recover the owned merged feature/track checkout in the same round; an active parent does not make its Done child ineligible. No per-row execution lease is an admission requirement. Guarded ownership/merge/refusal/order semantics live only in `mstar-branch-worktree`'s cleanup section.

```text
mstar worktree cleanup --workflow <id> [--harness <path>] [--apply] [--remote] [--worktree <path>] [--all-workflows] [--verbose]
```

- 先 dry-run 看 `verdict | kind | ref | reason`（merge 刚完成 → 该 Done 行 eligible）；`--apply` 才变更。lane 1 只清**本地面**（无 `--remote`；远端残留留给 Workflow Close Out → `mstar-roles/references/project-manager/workflow-close.md`）。
- 分支可能仍被该 Done-child worktree 检出 → apply 内部先移 worktree，再 re-probe / re-plan 删分支（**worktree 移除 ≠ 分支删除**；细则 → 契约本体）。
- Cleanup never releases exclusion or advances state; direct complete owns that transaction. Ownership remains in row source metadata and retained track Assignments, not presence/absence of historical lease fields. Standalone plans use `branch.target` as evidence base and require terminal close before physical cleanup.
- **禁止**为让 cleanup 通过而推进/终结父迭代或改执行状态；受保护行保持 `refuse` 是正确行为，不是失败。
- 记录 / 释放 / 保留 checkout 的公开调用与恢复序列（`mstar worktree register`、`plan prepare --protect-worktree-path` / `--unprotect-worktree-path`、三个 `cleanup.refuse.*` 码）→ 契约本体 `mstar-branch-worktree/references/worktree-cleanup.md`「Public calls」；本文件不复述。

## 2.5 Dispatch-first（implement 派发约束）

派发纪律 SSOT → **`mstar-dispatch-gates`** · **`mstar-sdd`** · **`mstar-host`** § `1. Delegation & Role Binding`。

**SDD implement（Phase 2 默认）** — PM **已载入 `mstar-sdd`** 后执行：

| 规则 | 说明 |
|------|------|
| 并行 | 独立 ready tasks 各自 fresh implementer + 隔离 worktree；单一 canonical per-plan SDD root 内分离 task artifact 路径，context/progress 仅 PM 串行写；leaf 直接消费不可变绝对路径，不调用共享 context helper；task review 被选中时每 task 后一位 fresh reviewer；真实依赖与 merge 串行（`mstar-sdd`） |
| Sticky（可选） | Assignment front matter **`sdd_implementer_session: sticky`** + `implementer-session.json`；implementer **resume**，reviewer **fresh** — `mstar-sdd/references/sticky-implementer-session.md` |
| 文件交接 | brief / report / diff / `progress.md` 在 `{SDD_DIR}`；dispatch prompt **只给路径**，不贴 plan 全文或 task 历史 |
| Assignment 字段 | Every implement dispatch includes front matter `execution_mode: sdd`, absolute `sdd_dir`, source `worktree_path` / `working_branch` and inherited control-root `plan_path`. |
| 大包 inline | **禁止**把 T1–Tn 或整份 plan 写进 **一个** `fullstack-dev` leaf Assignment 冒充 SDD |
| 分支 diff | 全部 task 完成后 `mstar sdd review-package MERGE_BASE HEAD` → `{SDD_DIR}/review/` branch diff → plan QC（席位按 `mstar review seats` → **`mstar-review-qc`** § 分派时机） |

Iteration Phase 2 附加：

- PM 线程产品代码编辑按 **`mstar-roles/references/project-manager.md`** § PM Execution Boundary（满足 bounded-lead 条件才留在 lead，否则派发 dev；hotfix 例外见 **`mstar-phase-gates`**）
- `Subagent invokes issued: 0` 而 Assignment 已写出 → **`dispatch incomplete`**；下一条补发 invoke，禁止 PM 顶替
- QC 初轮：SDD / inline 的席位与同条消息要求 → **`mstar-review-qc`** § 分派时机（席位数不随 implement 轨数变化）
- **`Findings cleanup: allow-residual`（默认）**：open finding 经 `mstar plan issue-add` 捕获为 store issue，并在各决策面披露 id / issue severity / 跟踪位置；`zero-residual` 显式 opt-in。处置、blocker-defer 与披露规则 → **`mstar-artifacts`**「Findings cleanup modes」，不使用退役 project register。

## Feature worktree (per plan)

- Each concurrently active plan uses a **distinct** absolute feature-worktree
  path and dedicated feature branch from the current delivery head ref (the registered `branch.base` commit before the first accepted layer).
- Row `metadata.worktree_path` MUST differ from the main/control and registered delivery checkouts (ACTIVE workflow view).
- Record Worktree path and Working branch on the row through prepare when missing or corrected, and match them to actual checkout facts and writable leaf Assignments before dispatch.
- Product edits run from the feature worktree; authored plans / iteration package /
  SDD use absolute control paths, and state uses public verbs against the control
  authority, never feature-cwd relative `.mstar/...`.
- Assignment MUST include absolute feature **`worktree_path`** and absolute
  control **`plan_path`** / **`sdd_dir`** before writable implement dispatch.
- Default **L1**: one writable track per plan. Within-plan multi-writable tracks
  still follow L2 `parallel-writable-pre-dispatch` (`mstar-branch-worktree`).

## Concurrent-write exclusion

Row state writes use coordinator transaction/CAS/receipts and validated source metadata, not a retained per-row execution lease. An InProgress row without a historical lease is not an orphan admission failure. Recovery concerns actual coordinator identity, source facts or transaction conflict.

## Multi-plan parallelism

The **Cross-plan parallel safety gate** above applies whether or not `Worktree mode: waived` is in effect: feature checkouts/branches and write ownership remain distinct, waiver never silently authorizes lockless cross-host writes (scope → § Waiver), and delivery merges into `delivery.head_ref` stay serial.

## Serial delivery-merge safety

Workflow-wide merge exclusion (`execution_integration_leases`) protects actual concurrent delivery writers; it never grants a new per-plan seat. The coordinator verifies the clean recorded delivery checkout, performs one explicit merge at a time and supplies the real base/result to direct complete. Existing foreign claims are not stealable by age, idle status or labels. Complete releases the verified attempt's applicable merge claim atomically with Done. A failed/in-flight Git merge remains unresolved until Git is clean and its result is provable; never clear protection or repeat a successful merge to manufacture state.


## Waiver

Explicit `Worktree mode: waived` (or equivalent user instruction) this turn
waives **only**:

- Per-plan feature worktree defaults. The dedicated delivery coordination
  checkout remains required; the primary checkout keeps its recorded branch
  and remains the process-SSOT holder via absolute control-root paths.

It does **not** waive the **cross-plan parallel safety gate** above. Coordination remains DB-arbitrated; without the shared control store use serial scheduling. **Prefer serial scheduling when waived**.

Serial policy does not waive checkout isolation, coordinator transaction/CAS or real serial delivery-merge safety.

Iteration commands MUST NOT infer waiver from missing worktrees or single-session
starts. Explicit override this turn only.
