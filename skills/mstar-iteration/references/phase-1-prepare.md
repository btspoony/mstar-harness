# Phase 1: start（启动迭代）— prepare detail

> Loaded by `mstar-iteration` SKILL.md on the **start** route（启动新迭代 / 重开方向锁定）。**Read `mstar-harness-core` first.** Per-plan gates → **`mstar-phase-gates`**；dispatch 机制 → **`mstar-dispatch-gates`**。Phase 1 在 PM lock 前不算完成（§1.6）。

## Load Order

After `mstar-harness-core`, read **`mstar-collaboration`** as the sole owner of repository milestone/issue read/write rules; this reference only defines when Phase 1 consumes them.

PM runs **`mstar-prepare`** once for the shared outcome: §1.1 supplies research, §1.2 settles direction, §1.2.5 makes the proposal inspectable and challenges it before §1.3. Each plan inherits applicable decisions and addresses its own gaps; §1.6 still checks each plan. The steps below add iteration-specific duties.

## 1.1 收集上下文

1. 从 `{ITERATION_DIR}` 下的迭代 package 读历史迭代：每个 `<iteration-id>/delivery-compass.md` 的 frontmatter 就是该迭代的身份，无需登记行（`{ITERATION_DIR}/README.md` 若存在只是散文导览，**不**是登记表；目录缺失即 absence，**不**读作「没有迭代」）
2. 读 `STRATEGY.md`（若存在），对齐战略方向（创建/维护 → `mstar-knowledge` `mstar-knowledge/references/strategy-document.md`）
3. 取 Research 候选：直接在 `{KNOWLEDGE_DIR}` 下发现 knowledge 正文，按路径与 frontmatter 的 document kind / lifecycle 取 `active` 项（无需注册或索引行；**不**要求阅读全部 knowledge 正文；README 表格不是权威）
4. 分三处读取仓库级候选来源（仓库是唯一 collaboration scope，无 project 层级）：
   - **Milestone 目标**：`mstar milestone list` 读仓库结构化目标。
   - **本地指针板**：先 `mstar iteration planboard` 取漂移报告，**再直接读 `{HARNESS_DIR}/planboard.md` 本身取指针**。该命令只回答哪些行有问题（`malformed` / `stale` / `missing` / `overdue` / `unverified`），返回的 `captured` / `candidates` 也是同一份文件的内容；干净的板在 `findings` 为空时仍列出它的指针，但 PM 判断「按什么顺序取什么」读的是文件正文，不是报告。planboard 缺失或无指针行时按 absence 记录。
   - **上一迭代投影**：读上一迭代 compass 的 `## Roadmap Position`（迭代 package 已持有的文件），取其中记录的 next iteration 内容、触发条件和 owner。

   三者一并纳入本次迭代范围候选。PM 随后在迭代起点编辑 planboard：删除 `stale` / `missing` 行；**每一个** `overdue` 候选都必须在重写 `review_after` 之前处置——用 `mstar issue add` 捕获成 issue，或直接删除该行；处置完才写新的 `review_after`。

   **候选转为已捕获时的改写方式**：候选行（`- ? …`）不能在原位改成 issue 行（`## Candidates` 只接受候选）。捕获成功后，**删除该候选行**；若仍要在板上保留指针，就在 `## Captured` 下**新增**一行 `- <id> — <ordering reason>`。id 的写法由 `.mstarc` 的 `[collaboration] mode` 决定：`local` / `mirror` 用 display id `I-xxxxxx`；`remote` 用 stable reference `mstar:issue:<uuid>`（remote 选择只按该引用解析，display id 在那里永远 `unverified`）。两种写法都合法，`check` 按当前模式解析。

   仓库缺少 milestone 时明确记录 absence；该命令只回答 `unverified` 时先分辨原因：`storeCode` 指向 store/lane 打不开（`collaboration.*` / `store.*`）就是本机 issue store 未作答，不读作 open；`issue.scope-refused` 则表示该行 id 形态与当前模式不符（见上），不是快照过期。上一迭代 compass 缺失或无 `## Roadmap Position` 同样明确记录 absence，不从 milestone 数据推断 handoff；绝不从本地 notes 或 README 索引行回退读取路线内容。`iteration planboard` 在控制 harness 无法解析时以 `planboard.harness-unresolved` 拒绝，而不是读 cwd 下的同名文件。issue/milestone 读写规则 → **`mstar-collaboration`**。
5. 读 ADR proposals：先用 `mstar harness paths` 解析 `{ADR_DIR}`，按记录层列出 `{ADR_DIR}/proposed/*/*.md`（`proposed/TEMPLATE.md` 骨架不是候选），逐份读 `Problem` / `Proposal` / `Acceptance criteria` 作为范围与验收种子。只有 `proposed/` 供给候选；ADR 不经任何登记行或索引读取（树内禁建索引）；无记录（`proposed/` 缺失、为空或只剩骨架）明确记录 absence。方向锁定后（§1.2），入选但不在本迭代实施的大改动**写回** `{ADR_DIR}/proposed/<class>/`（已存在则复用，不建第二份），供后续迭代读取。桶语义与记录形态 → **`{ADR_DIR}/README.md`**，不复述。
6. 读 open issues：`mstar issue tech-debt` 取汇总，`mstar issue list --disposition open` 取条目 —— 这些是 collaboration lane 的 open-issue SSOT（`local` / `mirror` 读 `collaboration.db`，`remote` 读 bound provider 的已校验 observation cache），按 severity 排序纳入候选。列表默认分页 50 行（上限 200），更晚的 issue 须用 `--limit` / `--offset` 翻页，或用 `--severity` / `--query` 收窄，不把首页读作全集。lane 未初始化 / 未激活时查询拒绝 —— `collaboration.not-initialized` / `collaboration.not-active`，**不**读作「没有 open issue」。契约 → **`mstar-collaboration`**「Issue capture」，不复述；历史 project register 不是来源（当前 6.0 构建无 reader/writer，升级前用 `docs/migration-6.0.md` 的前代版本线 bridge）。

**Direct skill entry** uses interactive direction lock by default; explicit caller opt-in may select autonomous mode without a command. Command-only helpers are not runtime dependencies.

## 1.2 定义迭代范围

与用户/产品对齐后（或按下方 **autonomous** 模式锁定后），确定：

| 字段 | 说明 |
|------|------|
| **Iteration ID** | 唯一标识，推荐 `v<major>.<minor>` 或 `iter-<YYYY-QN>` |
| **范围** | 本迭代要锁定的 spec 点（问题陈述清单） |
| **Plans** | 预期在本迭代中完成的 plan 列表（允许中途增减） |
| **里程碑** | 关键节点与日期 |
| **验收标准** | 迭代级别的 Done 定义 |
| **非目标** | 明确排除在本次迭代外的事项 |
| **Roadmap 上下文** | 从 store envelope 的 Direction + repository milestones 确定 current / next iteration 位置，引用 milestone ID + 关联 issue 证据；缺失明确记录。compass `## Milestones` 是迭代交付节点，区别于 store 的仓库 `milestones`，互不替代。 |
| **Delivery branch policy** | `iteration_base_branch`（delivery 线的起点，同时是注册 `branch.base`）、`target_branch`（最终 PR 目标） |
| **PR merge policy** | 三选一，适用于本迭代链中的每个 PR：`reviewed-auto` — 本地 `mstar-pr-loop` 提供 PR 级 review；`reviewed-bot` — 挂载的外部 review bot 提供 review，不跑本地 loop；`owner-gated` — 不起 review loop，等人类 owner 对当前 PR head 的 merge 批准。授权谓词与证据读取 → `mstar-roles/references/project-manager/pr-delivery.md`「Merge authorization」。`interactive` 下与用户显式确认；`autonomous` 下按 `references/autonomous-direction-lock.md`「Autonomous policy resolve」推荐并落盘 rationale，不询问用户。任何模式都不得静默默认。记入 compass frontmatter `pr_merge_policy`，并在 `## Decisions` 中带 `source` 记录。 |
| **Scale budget**（可选） | 仅当 caller **显式**给出或选用 **autonomous** 时适用：`S` = 1 **业务** plan；`M` = 2–3；`L` = 3–4（上限 4）；`XL` = **>4**（5+）。**只计实际业务交付 plan**，不计 harness 流程性工作（Review 链 / QC / PM Acceptance / compound / close / PR 等）。**interactive 默认不强制** S/M/L/XL。计数细则 → **`references/autonomous-direction-lock.md`** § Scale budget |

### Direction lock modes

compass/plans 初稿落盘前，必须锁定**单一**迭代方向、成功标准、非目标，并确认 delivery branch policy；决策写入 compass `## Scope` / `## Acceptance Criteria` / `## Non-Goals` 与 Delivery Branch Policy。**已决事项**另须落入 compass **`## Decisions`**（每条 = `decision` + `rationale` + `source`：user instruction / grill-me / autonomous ranking），**未决事项**落入 **`## Open Questions`**（每条带 owner —— `architect` / `writing-specialist` / `PM` —— 与 blocking 标记；无未决项写 `None`）。两节形态 → **`references/iteration-compass-template.md`**；初稿深度与清除义务 → §1.3 **Draft contract**。

| Mode | 何时选用 | 行为 |
|------|----------|------|
| **`interactive`** | **默认**（未显式声明 mode 时一律用此） | 与用户/产品**逐问**收敛方向与 branch policy；不得静默默认 `main`/`master` |
| **`autonomous`** | **仅**当 caller / Assignment **显式**声明 `Direction lock mode: autonomous`（或等价书面 opt-in） | 代码优先调研 → 排序候选 → **锁定推荐方向并落盘 rationale**；不因「是否同意该方向」例行问用户。细则 → **`references/autonomous-direction-lock.md`** |

**宿主 Plan UX（interactive）**：若宿主提供 Plan 会话（先写 session plan、后点 Build 才进入执行）：

- Where the host permits it, scaffold only the session-plan outline and preparation steps (without invoking host Todo tools), then update that same session plan from user feedback. Do not author the formal compass, guides, plans or specs before §1.2.5; an empty outline is not design approval.
- Branch policy：在 plan 中写推荐值 + rationale（不得静默 `main`/`master`，门禁 → **`mstar-branch-worktree/references/branch-authorization-and-policy.md`** § Git 功能分支门禁（业务仓库））；用户可用反馈改正；仅在用户明确结束反馈后仍缺字段时再追问。
- 访谈式收敛 **仅**在反馈结束后仍有阻塞缺口时可选发起。
- **禁止**为更新内容再开第二份 session plan。

The prototype checkpoint in §1.2.5 applies with or without a Plan session. Obey the active host's Plan-mode write and approval limits: if the package path is not yet writable, prepare the preview in the permitted session-plan surface, obtain the host-required transition, then persist it in the package before formal authoring. Do not use another writer or a second session plan to bypass that restriction. User design confirmation is not authorization to implement or to enter Build.

**禁止**：在未显式 opt-in 时自行切换到 `autonomous`（例如仅因读了本 reference 或存在 compass 记录的 next iteration 内容）。

**Branch policy gate（interactive — 默认路径）**：若用户、既有迭代记录、或项目约定未明确 `iteration_base_branch` / `target_branch`，PM 必须检查当前分支并向用户确认（**Plan 会话**走上方「推荐写入 plan + 反馈改正」；非 Plan 仍须确认）。**不得**因为存在 `main` / `master` 就默认从默认分支开 iteration 或向默认分支提 PR（默认分支门禁与 `Branch policy: direct on <branch>` 例外写法 → **`mstar-branch-worktree/references/branch-authorization-and-policy.md`** § Git 功能分支门禁（业务仓库））。

**Autonomous policy resolve**：仅 `autonomous` 模式。branch 的解析顺序与缺失时的 STOP → `references/autonomous-direction-lock.md`「Autonomous policy resolve」；`pr_merge_policy` 按同节证据顺序推荐，无 STOP（无 bot 证据时落到 `reviewed-auto`）。勿把这套顺序套用到 interactive 以跳过用户确认。


### 1.2.5 Prototype checkpoint — before formal authoring

After §1.2, create or reuse `{ITERATION_DIR}/<iteration-id>/prototypes/` (`mstar-conventions/references/artifact-storage-paths.md`). Apply **`mstar-prepare`** § Workflow steps 3–5 and § Decision Rules to the shared design. Use the PM's Verification framing for `prototyper` and read-only `verifier` contributions where permitted. PM presents and records the result; neither specialist approves it, triggers §1.5 or joins the formal §1.6 editing chain.

- **Interactive:** retain a human-readable **HTML prototype** in the package, even for non-UI work (show flows, states, relationships or before/after examples). Preview or link the current HTML, revise and re-present it after feedback until the user explicitly confirms **that revision**. Keep its path, revision, feedback history and confirmation in the prototype or an adjacent record. An outline or a standalone-style inline example cannot replace this checkpoint.
- **Autonomous, explicit opt-in only:** retain HTML, Markdown or JSON here with format rationale, choices, assumptions and an autonomous disposition separate from `direction-lock.md`. Apply `autonomous-direction-lock.md` without routine approval requests. This disposition permits drafting, not an `owner-confirmed` declaration. If a plan lacks a required owner decision, record that specific blocker and obtain the missing confirmation before locking that plan.
- **Plan mode:** during §1.2 feedback, as soon as document writes permit, PM shows a provisional package HTML, revises and re-presents it, and links its path, revision and feedback in the same session plan. Reuse it here; closing feedback is not approval. After confirmation proceed with permitted drafting; list restricted invokes and delivery setup on that carrier for Build/exit (`mstar-host/references/plan-mode-bridge.md`). Never bypass a host restriction.

**Checkpoint exit:** retained current design + genuine confirmation or autonomous disposition + no unresolved blocking design question. Only then draft the compass, guides, plans and specs. Pass decisions, owned open questions, path/revision and any prototype or architect contributions to §1.6. A material design change during drafting or review returns here for revised confirmation or disposition and realignment of affected documents. A direction change reopens §1.2 first.

**Semantic re-lock is not a new host start**: within the same iteration/workflow, retain the already-executed `direction-lock` action and current binding. Do not repeat a host's one-shot start/arm or rebind merely because feedback changed the direction; follow the active host's recorded action/result and lifecycle rules. This changes neither the initial hook's position/obligation nor model-selection semantics, and never waives prototype confirmation or Prepare gates. If a genuinely new iteration/workflow is needed, resolve the current binding/ownership through the active host's documented lifecycle/recovery route before a new identity's initial hook is permitted. Do not invent manual state repair, preference changes or implicit authorization to clear/re-arm a binding.

The confirmed prototype revision is the **acceptance baseline** for every visual criterion (evidence type `screenshot/video`), while remaining design context rather than a frozen spec, code/API implementation, runnable acceptance evidence or a Prepare-gate waiver. Formal documents must translate the baseline into real acceptance criteria, constraints and interfaces, and a `visual` plan (or any plan that explicitly declares a prototype baseline) records that revision in its `prototype_revision` / `prototype_confirmation` so each visual criterion names it; a `behavioral` plan without visual criteria needs no prototype baseline; `verification_surface: visual` capture records and a report's Scenario blocks (defined in `file-handoffs.md`) are revision-compared against it only when report lint receives `--plan` — without `--plan`, report lint checks their structure alone — while a nonvisual criterion (`test`, `trace`, `manual checklist`) keeps `N/A` in its `Prototype revision` cell and owes no capture, and a plan with `verification_surface: behavioral` or `none` owes no capture; per-plan `specify → clarify → plan` and host execution authorization remain required.

## 1.3 Author the iteration package + compass

After §1.2.5, write **`delivery-compass.md`** into the existing `{ITERATION_DIR}/<iteration-id>/` package (canonical; never a new flat `<id>-delivery-compass.md`). Use the full `references/iteration-compass-template.md` structure (YAML frontmatter, `## Roadmap Position`, close sections). Fill `end_date` only at iteration-close; prose completion does not replace frontmatter `status`. Create `guides/`, `specs/` and an optional package `README.md` as needed (shape it per `references/iteration-workspace-readme-template.md`). Link the retained prototype baseline from compass and affected plans; the confirmed revision is the one those plans declare as `prototype_revision`, naming it in their visual criteria and in any capture record their declared evidence route owes. Use existing `metadata.iteration_refs` through the normal producer path, not a new field or `primary_spec`/`spec_refs` for a prototype.

```markdown
---
iteration_id: <id>
start_date: YYYY-MM-DD
status: active
iteration_base_branch: <branch-or-ref>
target_branch: <branch>
pr_merge_policy: <reviewed-auto | reviewed-bot | owner-gated>
plans: []
---

# <iteration-id> Delivery Compass

## Scope
<本迭代要锁定的 spec 点>

## Decisions

| # | Decision | Rationale | Source |
|---|----------|-----------|--------|
| D1 | <已决事项> | <依据> | user instruction / grill-me / autonomous ranking |

## Open Questions

| # | Question | Owner | Blocking? |
|---|----------|-------|-----------|
| Q1 | <未决事项> | architect / writing-specialist / PM | Yes / No |

## Prototype baseline
- Retained prototype: <`prototypes/` path and revision>
- Disposition: <current-revision user confirmation or autonomous rationale; evidence link>
- Acceptance baseline: <the confirmed revision every visual criterion (evidence type `screenshot/video`) declares and its capture compares against; a nonvisual criterion keeps `N/A` there>

## Plans

| plan_id | Name | Status | Notes |
|---------|------|--------|-------|
| <id> | <name> | Todo | |
| ... | ... | ... | |

## Milestones
| Milestone | Target date | Status |
|-----------|-------------|--------|

## Acceptance Criteria
- <迭代级验收项>

## Non-Goals
- <明确排除的事项>

## Roadmap Position
- Current iteration: <what this iteration delivers>
- Next iteration: <what comes next, owner, trigger>

## Delivery Branch Policy

| Field | Value |
|-------|-------|
| iteration_base_branch | <branch-or-ref> |
| target_branch | <PR target> |
```

> **Engine check:** engine `validateCompassFrontmatter` to validate the compass frontmatter above (no CLI form yet). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Draft contract（PM 初稿的深度契约）

PM 的初稿是**上下文载体**：被派发角色看不到 PM 的会话，只从磁盘读（`delivery-compass.md` + plans + `<iteration-id>/` package）。所以初稿按 **「骨架 + 完整上下文」** 交付，深度边界如下。

**(i) Draft inputs**: the locked direction; retained prototype path/revision and its confirmation or autonomous disposition; settled decisions (compass `## Decisions`); remaining owned questions (`## Open Questions`); non-goals and rationale; constraint sources (user instructions / existing specs / knowledge / roadmap); acceptance seed; branch policy; and the §1.6 role-selection rationale. Carry forward the PM product decisions and any prototype-stage architecture contributions so the next role need not reconstruct them.

**(ii) Details may remain coarse**: candidate analysis, module/interface detail, per-task decomposition and plan-level technical design may be marked for an actual selected owner to complete. Do not invent detail or create markers for an omitted role. A remaining technical gap requires reassessing §1.6 selection; the product edit stays with PM. Neither treats the prototype as a finished spec.

**(iii) 标记形态（语法只在本节定义；其它文件按 path + 节号引用本处）**：

```text
<!-- TODO(owner: <role-id>): <what is missing and what must be decided> -->
```

Allowed owners are `architect`, `writing-specialist` or `PM` (a decision requiring user involvement). Specialist-owned markers/questions must belong to a selected §1.6 role; do not manufacture work for an omitted role. Unowned `TBD` / `...` / `etc.` remain prohibited at every stage.

**(iv) Clearance deadline**: compass `status: locked`. Before lock, clear all specialist-owned markers. A genuinely unresolved non-blocking user decision may be explicitly reassigned to `PM` with rationale and disclosed to the user; never silently delete it. Reassignment is not a way to omit necessary technical editing or bypass a blocking decision. Clearance/reporting duties → §1.6.

**(v) Open Questions disposition**: resolve each row into `## Decisions`, convert it to an owned marker subject to (iv), or explicitly reassign a genuinely non-blocking user decision to `PM` and disclose it. Never silently delete a row. Any `Blocking? Yes` question must become a settled decision before lock regardless of owner or representation; otherwise `Gate decision: blocked` and compass cannot be locked. Only non-blocking `PM` rows may remain after lock. An omitted specialist's unresolved gap requires re-selection (§1.6), not a skipped round.

## 1.4 迭代身份载体（execution + collaboration）

迭代 identity、compass 位置与仓库/iteration 归属分别是 **`{HARNESS_DIR}/store.db`** 的 execution workflow 行与 collaboration 记录；compass 是 `{ITERATION_DIR}` 下的文件，store 只存其 harness 相对指针。**不**在 `{ITERATION_DIR}/README.md` 维护「一行 = 一次迭代」的登记行（README 只作散文导览），也**没有**第二份文档登记表 —— knowledge / specs / ADR 直接由文档根发现（Git 是唯一文档权威），不欠任何注册行。

- **登记**：唯一入口是 §1.5 的 `mstar iteration run`；它在一次事务里写 workflow 行、Todo plan 行与 compass ref 并发布 receipt，不单独登记 document。
- **限制**：`store.db` 本地且默认 gitignored —— execution 行可丢弃，长期事实只在 compass 文件与 collaboration 记录里。

## 1.5 登记执行状态（formal iteration 必填）

iteration 正式全流程**必须**经 **`mstar iteration run`** 注册到当前权威（登记要求各 plan 行文档已就绪）。完成注册后先取得本 session 的 coordinator 席位 —— **席位绑定是各宿主自己的入口，不是 `## Host hooks` 锚点**：托管宿主 omp 用 `mstar_coordinator {operation:"bind", workflowId}`（→ **`mstar-host`** `mstar-host/references/host-quirks.md` § `omp`），dsh 用原生 `mstar_plan_bind`（→ `mstar-host/references/host-quirks.md` § `dsh`），其余本地操作者用短形式 `mstar workflow resume --workflow <id>`（形状 → **`mstar-use-cli`** `mstar-use-cli/references/plan-and-workflow.md`）；席位取得后再执行下面的 `direction-lock` host action，最后进入 §1.6 Review & Edit；该 ACTIVE arm 不支持未注册 workflow 的预留。
<!-- host-hook: direction-lock -->
> Execute the active host reference's `## Host hooks` declaration for `direction-lock`; this file defines no host action.


- **ACTIVE**：registration 写 `{HARNESS_DIR}/store.db` 的 workflow / Todo plan 行与 `execution_registry`；使用 `--operation <id>`（root token 由引擎内部派生；显式 `--expect` 仅为可选约束）。注册不授权实现。注册输入与写入顺序 → **`mstar-artifacts`** `mstar-artifacts/references/plan-workflow-lifecycle-contract.md` §4a。输入与 flags 以 `mstar iteration run --help` 为准。
- 分支锚点在 ACTIVE workflow 执行行：`base`（= `iteration_base_branch`，delivery 线的祖先 ref 与注册 base，**不是**隐式 `main`）、`target`（= PR 目标分支）。
- 各 plan 行的 `file` 指针统一走**唯一**的注册 plan 解析器：落盘的是**规范绝对路径** `{PLAN_DIR}/<plan-id>.md`，不是调用方拼写的副本。可接受的输入只有规范绝对路径或**规范化 harness 相对路径**；仓库相对拼写 `.mstar/plans/<id>.md` 在第一条 journal 行、snapshot 或任何根写入之前即被拒绝（诊断给出收到的形式、base、期望的规范目标与允许的形式）。既有合法的 harness 相对行仍由同一解析器可读——这是声明的输入形式，不是回退搜索。
- 各 plan 行 `metadata.iteration_refs` 由 producer 从 compass 输入**派生**——PM 无需也不应手工构造；`spec_integration_branch` / `merge_target` 是退役字段，ACTIVE 行携带即被拒（delivery 线只经 `delivery.head_ref` 前进）。

compass frontmatter 的 `iteration_base_branch` / `target_branch` **必须与**当前权威 workflow `branch` 一致；缺失处理见 Phase 2 §2.3。不得手工回填受保护状态。
- **注册重试与 phase 写入**：`mstar iteration run` 的 registration retry 只有在当前意图（anchors、`pr_merge_policy`、plan 行与 compass）与已提交 receipt 的 fingerprint 一致时才读取该 receipt；意图改变或同一 operation id 被另一意图占用时以 `execution.operation-conflict` 拒绝。Prepare 阶段省略 `--operation` 只读取该 receipt，绝不写 phase；任何 phase 迁移都必须携带自己的 `--operation`，省略时以 `iteration.run.operation-required` 拒绝。

ACTIVE 的中途增减范围先按 §1.5 取得 coordinator 身份（托管宿主走宿主入口，本地 `mstar workflow resume --workflow <id>`），再经 `mstar plan prepare` 修订受影响 plan 行的 Prepare 配置（source worktree/branch、PM Acceptance gate、findings cleanup；形状见 help）：行集只经 `mstar iteration run` 对注册 compass 的核对追加增长（规则见下），行配置的修订面是 `mstar plan prepare`。

**中途增减范围（已存在且仍在 Prepare 的 workflow）**：用户/产品批准的范围扩张**不得**手改受保护状态。先以**显式获取的身份**取得该 workflow 的 coordinator 席位 —— 本地操作者用 `mstar workflow resume --workflow <id>`（引擎从不生成 coordinator id，继承的 `MSTAR_HOST_SESSION_ID` 不授权 coordinator bootstrap），托管宿主走其宿主自有入口而**不经** shell；再经 `mstar plan status` 读取当前 plan 行视图、经 `mstar plan prepare` 修订受影响行的 Prepare 配置（PM Acceptance gate / findings cleanup / source worktree / branch）。行集只经下述核对追加增长；delivery checkout 与 execution policy 分别经 `mstar worktree register` / `mstar workflow config`。owner 席位丢失时经 `mstar workflow resume --recover` 恢复（**不是** per-row identity；attestation 由引擎自动生成，`--attestation <path>` 仅为显式覆盖）。字段权威 → **`mstar-artifacts`** `mstar-artifacts/references/status-and-residuals.md`；forms / exit codes → **`mstar-use-cli`** `mstar-use-cli/references/plan-and-workflow.md`。

**行集核对追加（`mstar iteration run`，已注册 iteration）**：以 coordinator 身份对**当前注册 compass** 重跑 `mstar iteration run --compass <注册 compass> --operation <id>` 时，它在评估 phase gate **之前**把 compass `plans[]` 中尚未注册的 plan 行按评审顺序**一次性原子追加**为 `Todo`，同时封存每行输入，既有行 / receipt / 输入钉 / coordinator 权威保持不变。compass 不是注册文档（`coordination.scope-mismatch`）、plan 文档缺失 / 不可读 / 准入不合格（`plan-path.*` / `coordination.invalid-input` 点名 plan id）、同批 id 重复（`coordination.invalid-input`）或已被 ACTIVE `plan` workflow 独占（`execution.plan-target-conflict`）都会整批拒绝且不产生部分追加。恢复按拒绝类型：`coordination.scope-mismatch` 重新传入注册 compass，或用 `mstar workflow config` 修复指针；`plan-path.*` / `coordination.invalid-input` 修复被点名的 plan id 与行文档；compass `plans[]` 重复 id（`coordination.invalid-input`）收敛为每个 plan 一行；`execution.plan-target-conflict` 续跑或收束占用该 plan 的 ACTIVE `plan` workflow，或从行集移除该 plan。追加与 phase 迁移是两个独立原子事务：追加成功后崩溃只留下 `Todo` 行、phase 不动，重跑即收敛。同一 `--operation` 与未变行集重跑时差异为空、不重复追加；只有已提交的 `--operation` 下意图改变（compass 行集又增长）才以 `execution.operation-conflict` 拒绝，恢复是换一个新的 `--operation`。追加后 phase gate 重新读取行集，不再为这些 plan 报 `PLAN_NOT_IN_STATUS`；但追加行仍是 `Todo`，完成必须经 `mstar plan prepare` → `mstar plan progress` → `mstar plan done` 并以真实留存证据支撑，命令绝不自动写 `Done`、不合并、不发布。

## 1.5.5 产物边界（specs · iterations · knowledge）

Phase 1 与 §1.6 须遵守 **`references/iteration-artifact-boundaries.md`**（HARD）；三棵树的落点、长期价值与写者 → **`mstar-doc-corpus`**（SKILL.md § The three layers）与 **`mstar-artifacts`** `mstar-artifacts/references/knowledge-and-designs.md`（iterations 与其它过程产物）。

**写入边界**：Phase 1（含 §1.6）的规格落在 `<iteration-id>/specs/`；全局 `{SPECS_DIR}/` 在 Phase 3 iteration-close 提升时写入；`{KNOWLEDGE_DIR}/` 由 **`mstar-knowledge`** 在每个 plan `Done` 后写入。

## 1.6 Review & Edit chain（delivery worktree 前强制）

**Phase 1 在 PM lock 前不算完成**——compass/plans 初稿落盘 ≠ Done。

**Assignment preflight（每次角色 invoke 前，HARD）**：**每个** Phase 1 角色派发前，PM 必须运行 assignment preflight（`references/command-shared-invariants.md` 的 warn-only / `enforcement: hard` fail-fast 片段；`enforcement: hard` 时校验失败即阻断派发）。`pm-iteration` skill entry 的各模式走同一 preflight，无独立 command 层例外。

派发机制 → **`mstar-dispatch-gates`**（specialist review-and-edit dispatch，**顺序链**）。PM **不得**在 §1.6 链完成前创建 delivery worktree（Phase 1 的全部写入目标——compass / plans / `<iteration-id>/` package——均为默认 gitignored 的本地工件；全局 `{SPECS_DIR}` 在 Phase 3 iteration-close 提升时写入并随 close-delta layer 交付。因此链完成后的 `pm-iteration` Phase 1 delivery-worktree 步骤只**新建并记录** detached delivery checkout，不 push 任何分支），直到：

1. The §1.2.5 prototype checkpoint has passed and formal documents reflect its current baseline.
2. PM has selected any needed **architect** editing round and recorded include/omit rationale in compass `## Decisions`. Consider technical complexity (cross-module/API/state/long-term contract changes), **remaining gaps after prototype contributions**, and what is already settled. PM owns product editing (requirements, priorities, ambiguous acceptance) directly; simple work may omit the architect round; complexity/gaps may require it. Reassess at drafting and before lock whenever new questions or markers expose a missing technical decision.
3. Actual selected rounds have edited the compass, plans and relevant package guides/specs, in order **architect (if selected) → writing-specialist (always, last)**. Shared-document edits are sequential; wait for each selected round to finish before the next. Selection rationale is not an invocation receipt, and prototype contributions do not count as a formal editing round when that role is selected. Do not create fake skip receipts. No role adds to `{KNOWLEDGE_DIR}/` in this chain; Phase 1 specs stay in `<iteration-id>/specs/`.
4. **writing-specialist** has completed final **corpus hygiene** and marker/question closure for the current documents: only this iteration's affected package and directly related knowledge references, correcting misplacement back into the package. Details → `iteration-corpus-hygiene.md`, `iteration-artifact-boundaries.md`.
5. PM has set compass `status: locked` and confirmed each plan's Prepare gate (`specify / clarify / plan`). Role omission never waives a gate or permits unresolved blocking questions/specialist markers.

**Dispatch inputs and evidence**: for each selected role, provide draft/compass paths, the retained prototype baseline (path/revision, feedback and confirmation or autonomous disposition), prior contributors' conclusions, selection rationale, decisions, owned open questions, non-goal reasons and that role's marker list. Apply `mstar-dispatch-gates` to every actual invoke. An empty marker list is truthful; omitting a role is not permission to leave its work unowned.

**Marker clearance (§1.3)**: each invoked role clears its own markers, or explicitly reassigns a genuinely non-blocking user decision to `PM` with rationale; report cleared/reassigned counts in its Completion Report. The mandatory writer checks **all** markers and questions, including any accidentally left for an omitted specialist. If technical work is still needed, return it to PM for re-selection and the relevant editing round; the writer does not silently clear it or substitute for that specialist. Product work needs no re-selection: PM owns it. After any reopened round, writer closes the revised documents again. Lock requires no specialist markers and no blocking questions, with only explicitly disclosed non-blocking `PM` items allowed.

**Ordering rationale**: PM's product scope/priority edits precede an included architecture/contract round; writing, placement and consistency close the resulting corpus. Reuse early exploration and prototype-stage contributions; do not re-scan the repository for each round. Role mention hygiene → active `mstar-host` reference.

**Completion evidence**: retained prototype baseline and its genuine confirmation/disposition; edited compass/plans/package specs/guides; include/omit decisions for optional roles; completion evidence for the actual ordered rounds ending in writer; package hygiene, registered iteration identity/metadata and compass `status: locked`. The edited documents are the review SSOT; no separate per-plan-QC-style iteration report is required.

Before compass lock, review the **local ignored per-edit attribution record** against the edits in the specialist chain: actual ISO time, editor seat, observable model or `unknown`, iteration identity and scope. Correct an omission now with the actual correction time and an explicit note that the earlier edit was unobserved; never backdate or infer a child model. Canonical fields and tracked-example prohibition → `mstar-artifacts/references/plan-files-and-reports.md` § Edit attribution. This is a review obligation, not a machine gate.

**Uncommitted-docs exception (bounded — Phase 1 only)**: prototype preparation and Review & Edit documents (`prototypes/`, compass, plans and the package) remain uncommitted local artifacts in the primary checkout/control root; its branch is not switched and no feature commit is created. This does not bypass host Plan-mode write limits. Global `{SPECS_DIR}` is written only by the Phase 3 promotion/close commit. The delivery-worktree step (`phase-2-worktree-lease.md` §2.3 checklist) creates and records that detached checkout itself and pushes nothing; never carry primary-checkout documents or existing user changes into it.

**Anti-patterns**: authoring formal documents before the prototype checkpoint; treating an old approval as approval of changed design; using autonomous mode without opt-in; omitting a required specialist despite a remaining gap; fabricating skip receipts; PM replacing selected specialist edits/the mandatory writer without invoke; or parallelizing shared-document rounds.

### Phase 1 completion checklist（入口在 delivery-worktree 步骤前打印）

Pre-delivery-worktree gate — every `[x]` before walking §2.3:

- [ ] Direction lock recorded in compass — interactive grill or the host plan-mode feedback loop plus its deferred grill; `autonomous` only with an explicit opt-in
- [ ] Prototype at its approved current revision: package path/revision plus the genuine confirmation (or reasoned autonomous disposition) recorded, with feedback revisions retained and that revision declared as the acceptance baseline
- [ ] Running ACTIVE workflow registered from the ready compass and authored plans, branch anchors present; this session holds the coordinator seat and executed the `direction-lock` host action
- [ ] architect include/skip reasons recorded; every selected role returned, writing-specialist last; no fake skip receipts, omitted-role markers or unresolved blocking questions; no `{KNOWLEDGE_DIR}/` additions
- [ ] PM final lock: compass `status: locked` and each plan's Prepare gate passes (blocked plans documented)
- [ ] Branch policy locked (`iteration_base_branch` / `target_branch`) in the compass and the ACTIVE workflow; never a silent `main`/`master`
- [ ] `pr_merge_policy` locked (`reviewed-auto` | `reviewed-bot` | `owner-gated`) in compass frontmatter — explicitly confirmed with the user (`interactive`) or recommended with recorded rationale (`autonomous`), never defaulted, with `source` logged in `## Decisions` — its absence later stops a layer's merge-ready and returns here

**Then** walk **`phase-2-worktree-lease.md` §2.3** checklist steps 1–6 plus the `phase-1-lock` anchor at its tail, and mark the closing item once the detached delivery checkout is recorded:

- [ ] Detached delivery worktree created at the registered base commit and recorded as `delivery_worktree_path` — Phase 1 writes stay gitignored local artifacts, global `{SPECS_DIR}` is promoted at iteration-close, never in the primary checkout

**Phase 1 完成 anchor（`phase-1-lock`）不在本文件触发**：它只在 detached delivery checkout 已建立（并记录 `delivery_worktree_path`）之后执行 —— 没有 branch push 这一前置（Phase 1 的写入目标均为 gitignored 本地工件，全局 `{SPECS_DIR}` 在 Phase 3 提升时写入）。其 marker 由 **`phase-2-worktree-lease.md` §2.3**「Delivery worktree (Phase 2 entry) + control root」checklist tail 承载（Phase 1 路线经 `pm-iteration` 的 delivery-worktree 步骤走到该 checklist）。
