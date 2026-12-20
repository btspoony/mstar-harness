# Phase 1: start（启动迭代）— prepare detail

> Loaded by `mstar-iteration` SKILL.md on the **start** route. **Read `mstar-harness-core` first.** Per-plan gates → `mstar-phase-gates`; dispatch → `mstar-dispatch-gates`; Phase 1 completes at PM lock (§1.6).

## Load Order

Read `mstar-collaboration` after `mstar-harness-core` for milestone/issue rules. Run `mstar-prepare` once for the shared outcome: §1.1 gathers context, §1.2 settles direction, §1.2.5 checkpoints the prototype, and §1.3–§1.6 author, register, and lock; each plan inherits shared decisions and runs its own Prepare gate.

## 1.1 收集上下文

1. 历史迭代：从 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md` frontmatter 读取（无需登记表；目录缺失记录 absence）。
2. 战略方向：读 `STRATEGY.md`（若存在；维护 → `mstar-knowledge/references/strategy-document.md`）。
3. Research 候选：在 `{KNOWLEDGE_DIR}` 按路径与 frontmatter 取 `active` 项（不需全量通读或索引）。
4. 仓库级候选来源（无 project 层级）：
   - **Milestone 目标**：`mstar milestone list`（缺失记 absence；返回 `unverified` 时按 `storeCode` 区分 `collaboration.*`/`store.*` 本机未作答与 `issue.scope-refused` id 形态不符）。
   - **本地指针板**：先 `mstar iteration planboard` 取漂移报告，再读 `{HARNESS_DIR}/planboard.md` 正文判断顺序（报告只列问题；控制 harness 不可解析时以 `planboard.harness-unresolved` 拒绝）。起点时删除 `stale`/`missing` 行；每个 `overdue` 须先 `mstar issue add` 捕获或删除，再更新 `review_after`。候选转捕获时删除原 `- ? …` 行，在 `## Captured` 新增 `- <id> — <ordering reason>`（`local`/`mirror` 用 `I-xxxxxx`，`remote` 用 `mstar:issue:<uuid>`）。
   - **上一迭代投影**：读上一迭代 compass 的 `## Roadmap Position`（缺失记 absence，不从 milestone/notes/README 回退推断）。
5. ADR proposals：用 `mstar harness paths` 解析 `{ADR_DIR}`，读取 `{ADR_DIR}/proposed/*/*.md`（跳过 `TEMPLATE.md`）的 `Problem` / `Proposal` / `Acceptance criteria`；无记录记 absence。方向锁定后，入选但不本轮实施的大改动写回 `{ADR_DIR}/proposed/<class>/`（复用既有记录）。
6. Open issues：`mstar issue tech-debt` + `mstar issue list --disposition open`（默认分页 50/上限 200，需翻页或过滤；lane 未激活时报 `collaboration.not-initialized`/`collaboration.not-active`，不读作无 issue）。契约 → `mstar-collaboration`「Issue capture」。

Direct skill entry defaults to `interactive` direction lock; explicit caller opt-in may select `autonomous`.

## 1.2 定义迭代范围

确认以下字段后进入初稿：

| 字段 | 说明 |
|------|------|
| **Iteration ID** | 唯一标识，推荐 `v<major>.<minor>` 或 `iter-<YYYY-QN>` |
| **范围 / Plans / 里程碑 / 验收标准 / 非目标** | 锁定的 spec 点、预期 plan 列表、交付节点、迭代级 Done 与排除项 |
| **Roadmap 上下文** | 来自 store envelope Direction 与仓库 `milestones`（引用 ID 与 issue 证据；区别于 compass `## Milestones`） |
| **Delivery branch policy** | `iteration_base_branch`（delivery 起点 / 注册 `branch.base`）、`target_branch`（PR 目标） |
| **PR merge policy** | 三选一写入 compass frontmatter `pr_merge_policy` 与 `## Decisions`（含 `source`）：`reviewed-auto`（`mstar-pr-loop`）/ `reviewed-bot`（挂载外部 review bot）/ `owner-gated`（人类 owner 批准当前 head）。`interactive` 与用户确认；`autonomous` 按 `references/autonomous-direction-lock.md` 推荐并记录 rationale。不静默默认；谓词 → `mstar-roles/references/project-manager/pr-delivery.md`「Merge authorization」 |
| **Scale budget**（可选） | 仅显式 `autonomous` 适用（只计业务 plan：`S`=1 / `M`=2–3 / `L`=3–4 / `XL`>4）；详见 `references/autonomous-direction-lock.md` |

### Direction lock modes

初稿前锁定单一方向、成功标准、非目标与 branch policy：已决项进 `## Decisions`（`decision` + `rationale` + `source`），未决项进 `## Open Questions`（`owner` + `Blocking?`；无则写 `None`）。模板 → `references/iteration-compass-template.md`。

| Mode | 何时选用 | 行为 |
|------|----------|------|
| `interactive` | 默认 | 逐问收敛方向与 branch policy；不静默默认 `main`/`master` |
| `autonomous` | 仅显式声明 `Direction lock mode: autonomous` 或书面 opt-in | 代码调研 → 排序 → 锁定推荐方向并落盘 rationale（细则 → `references/autonomous-direction-lock.md`） |

- **宿主 Plan UX（interactive）**：在同一个 session plan 中维护大纲、推荐 branch policy 与 rationale（不调宿主 Todo 工具、不另开第二份 plan）；反馈结束后仅对剩余阻塞缺口追问。§1.2.5 前不写正式 compass/plans/specs。
- **Branch policy gate（interactive）**：未明示 `iteration_base_branch`/`target_branch` 时核查当前分支并确认（不因默认分支存在而自动采用；门禁 → `mstar-branch-worktree/references/branch-authorization-and-policy.md`）。`autonomous` 解析顺序与缺失 STOP → `references/autonomous-direction-lock.md`。
- 不在未显式 opt-in 时自行切换到 `autonomous`。

### 1.2.5 Prototype checkpoint — before formal authoring

在 `{ITERATION_DIR}/<iteration-id>/prototypes/` 执行 `mstar-prepare` § Workflow 3–5 与 § Decision Rules。PM 呈现并记录结果；`prototyper` 与只读 `verifier` 不代为批准、不触发 §1.5、不进入 §1.6 编辑链。

- **Interactive**：保留可读 HTML 原型（非 UI 也展示流程/状态/前后对比），按反馈修订至用户显式确认**当前 revision**；记录路径、revision、反馈史与确认。
- **Autonomous（仅显式 opt-in）**：保留 HTML/Markdown/JSON 及格式 rationale 与独立 autonomous disposition；不代替 `owner-confirmed`。缺必需 owner 决策时记为阻塞并在锁 plan 前补齐。
- **Plan mode**：文档可写后即在同一 session plan 链接临时 HTML，确认前反馈结束不算批准；受限 invoke 或交付准备列在同载体待 Build/exit 处理（`mstar-host/references/plan-mode-bridge.md`）。

**出口**：保留当前设计 + 真实确认或 autonomous disposition + 无阻塞设计疑问，方可编写 compass/plans/specs。设计实质变更返回本步重确认；方向变更先重开 §1.2。

- **语义重锁不等于新宿主启动**：同一 iteration/workflow 内保留已执行的 `direction-lock` 动作与绑定，不因方向反馈重复一次性的 start/arm；换新 iteration/workflow 时走宿主文档化恢复路径，不手改状态。
- **验收基线**：已确认 prototype revision 作为所有 visual 判据（`screenshot/video`）的验收基线并写入 `prototype_revision`/`prototype_confirmation`；nonvisual 判据（`test`/`trace`/`manual checklist`）填 `N/A`，`behavioral`/`none` plan 无需原型基线。`report lint` 仅在传入 `--plan` 时核对 revision。

## 1.3 Author the iteration package + compass

在 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md` 编写 compass（完整结构 → `references/iteration-compass-template.md`；`end_date` 仅在 iteration-close 填写；需要时建 `guides/`、`specs/` 与按 `references/iteration-workspace-readme-template.md` 编写的散文 `README.md`）。在 compass 与受影响 plan 中链接 prototype 基线，并用既有 `metadata.iteration_refs` 关联。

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
- Disposition: <confirmation or autonomous rationale; evidence link>
- Acceptance baseline: <confirmed revision for visual criteria; `N/A` for nonvisual>

## Plans
| plan_id | Name | Status | Notes |
|---------|------|--------|-------|
| <id> | <name> | Todo | |

## Milestones
## Acceptance Criteria
## Non-Goals
## Roadmap Position
## Delivery Branch Policy
<以上各节按 `references/iteration-compass-template.md` 补齐；Roadmap Position 写 Current/Next iteration，Delivery Branch Policy 写 iteration_base_branch/target_branch>
```

> **Engine check:** engine `validateCompassFrontmatter` to validate the compass frontmatter above (no CLI form yet). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Draft contract（PM 初稿的深度契约）

被派发角色只从磁盘读上下文，初稿须交付「骨架 + 完整上下文」：

- **(i) Draft inputs**：锁定方向、prototype 路径/revision/确认、已决 `## Decisions`、未决 `## Open Questions`、非目标 rationale、约束来源、验收种子、branch policy、§1.6 选人 rationale 及前期架构贡献。
- **(ii) Coarse detail**：模块/接口/task 拆解可留给实际选中的 owner 补齐；不为未选中角色造标记。
- **(iii) 标记语法**（本节唯一定义）：`<!-- TODO(owner: <role-id>): <missing decision> -->`，允许 owner：`architect` / `writing-specialist` / `PM`；禁止无主 `TBD` / `...` / `etc.`。
- **(iv) Clearance deadline**：`status: locked` 前清空全部 specialist 标记。非阻塞用户决策可附 rationale 显式转给 `PM` 并告知用户，不静默删除。
- **(v) Open Questions disposition**：lock 前每行须转入 `## Decisions`、化为合法标记或显式转 `PM`（仅非阻塞）；任一 `Blocking? Yes` 未决时 `Gate decision: blocked`。

## 1.4 迭代身份载体（execution + collaboration）

迭代 identity、compass 指针与归属存放在 `{HARNESS_DIR}/store.db`（本地默认 gitignored，长期事实保留在 compass 与 collaboration 记录）。`{ITERATION_DIR}/README.md` 仅为散文导览；文档根即权威，不维护注册表。唯一登记入口是 §1.5 `mstar iteration run`。

## 1.5 登记执行状态（formal iteration 必填）

正式 iteration 经 `mstar iteration run` 注册（各 plan 文档须就绪）。注册后先取得 coordinator 席位（非 `## Host hooks` 锚点）：托管宿主 omp 用 `mstar_coordinator {operation:"bind", workflowId}`（→ `mstar-host/references/host-quirks.md` § `omp`），dsh 用原生 `mstar_plan_bind`（→ `mstar-host/references/host-quirks.md` § `dsh`），其余本地操作者用 `mstar workflow resume --workflow <id>`（→ `mstar-use-cli/references/plan-and-workflow.md`）；席位取得后执行下方 `direction-lock` host action，再进入 §1.6。

<!-- host-hook: direction-lock -->
> Execute the active host reference's `## Host hooks` declaration for `direction-lock`; this file defines no host action.

- **ACTIVE 注册**：`mstar iteration run --operation <id>` 原子写入 workflow / Todo plan 行 / `execution_registry` 并发布 receipt（契约 → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md` §4a；flags → `mstar iteration run --help`）。注册不授权实现。
- **锚点与路径解析**：workflow `branch` 锚定 `base`（=`iteration_base_branch`）与 `target`（=PR 目标），须与 compass 一致。各 plan 行 `file` 仅接受规范绝对路径 `{PLAN_DIR}/<plan-id>.md` 或规范化 harness 相对路径（拒绝 `.mstar/plans/<id>.md` 仓库相对拼写）。`metadata.iteration_refs` 由 producer 派生；退役字段 `spec_integration_branch` / `merge_target` 会被拒绝。
- **重试与 phase 写入**：相同意图与 fingerprint 的 `mstar iteration run` 重试返回原 receipt；意图冲突报 `execution.operation-conflict`。Prepare 省略 `--operation` 只读 receipt；phase 迁移缺 `--operation` 报 `iteration.run.operation-required`。
- **中途修订与席位恢复**：不手改受保护状态。取得 coordinator 席位后，用 `mstar plan status` 读行、用 `mstar plan prepare` 修订配置（source worktree/branch、PM Acceptance gate、findings cleanup），用 `mstar worktree register` / `mstar workflow config` 分别改 delivery checkout 与 execution policy；席位丢失用 `mstar workflow resume --recover`（权威 → `mstar-artifacts/references/status-and-residuals.md`）。
- **行集核对追加**：以 coordinator 身份对注册 compass 重跑 `mstar iteration run --compass <注册 compass> --operation <id>`，可在评估 phase gate 前一次性原子追加 `plans[]` 中尚未注册的 plan 为 `Todo`（不改既有行；仍需经 `plan prepare` → `progress` → `done` 完成）。常见拒绝与恢复：
  - `coordination.scope-mismatch`：改传注册 compass，或用 `mstar workflow config` 修指针。
  - `plan-path.*` / `coordination.invalid-input`：修复被点名 plan 文档或去除 `plans[]` 重复 id。
  - `execution.plan-target-conflict`：收束占用该 plan 的 ACTIVE `plan` workflow 或移出本行集。
  - `execution.operation-conflict`：意图已变，换用新 `--operation`。

## 1.5.5 产物边界（specs · iterations · knowledge）

遵守 `references/iteration-artifact-boundaries.md` 与 `mstar-doc-corpus`：Phase 1 规格落 `<iteration-id>/specs/`；全局 `{SPECS_DIR}/` 在 Phase 3 提升时写入；`{KNOWLEDGE_DIR}/` 由 `mstar-knowledge` 在每个 plan `Done` 后写入。

## 1.6 Review & Edit chain（delivery worktree 前强制）

**Phase 1 在 PM lock 前不算完成**；创建 delivery worktree 前须满足以下全部条件（Phase 1 产物均为默认 gitignored 本地工件；主 checkout 不切分支/建 feature commit/带入 delivery worktree）：

- **Assignment preflight**：派发前执行 `references/command-shared-invariants.md` preflight（`enforcement: hard` 失败阻断）。
- **派发顺序**（`mstar-dispatch-gates`）：
  1. §1.2.5 原型 checkpoint 已通过并反映在正式文档中。
  2. 记录 `architect` include/omit 理由（复杂跨模块/API/状态变更或原型后仍有技术缺口时选中；PM 直接负责产品编辑）。
  3. 选中角色按序编辑：**`architect`（若选）→ `writing-specialist`（必选，最后）**；串行编辑共享文档，不造假 skip receipt，不写 `{KNOWLEDGE_DIR}/`。
  4. `writing-specialist` 完成 corpus hygiene（`iteration-corpus-hygiene.md`、`iteration-artifact-boundaries.md`）并核查标记/未决项（遗漏技术标记退回 PM 重选，不静默替代）。
  5. PM 设 compass `status: locked` 并确认各 plan Prepare gate。
- **派发输入与标记清除**：提供草稿/compass、prototype 基线、前期结论、选人理由、decisions、owned open questions、non-goals 与标记清单。被调用角色清除自身标记或附理由转 `PM`（非阻塞），并在 Completion Report 报出计数。
- **编辑归因**：lock 前对照本地 gitignored per-edit attribution record 核对实际 ISO 时间、席位、可观测模型（或 `unknown`）与范围；漏记补记实际修正时间并标注此前未观测，不倒填时间或把真实出处贴进受追踪文档（`mstar-artifacts/references/plan-files-and-reports.md` § Edit attribution）。
- **常见反模式**：原型通过前写正式文档、复用旧确认、未 opt-in 切 autonomous、省略有缺口角色、伪造 skip receipt、并行编辑共享文档。

### Phase 1 completion checklist（delivery-worktree 前打印）

- [ ] Direction lock 已写入 compass（`interactive`/显式 `autonomous`）
- [ ] 当前 revision 原型已保留并确认（或 autonomous disposition），作验收基线
- [ ] ACTIVE workflow 已注册，持 coordinator 席位并执行 `direction-lock`
- [ ] `architect` 选/省理由已记、`writing-specialist` 收尾、无遗留标记/阻塞、无新增 `{KNOWLEDGE_DIR}/`
- [ ] compass `status: locked`，各 plan Prepare gate 通过
- [ ] `iteration_base_branch`/`target_branch` 已在 compass 与 ACTIVE workflow 锁定
- [ ] `pr_merge_policy` 写入 frontmatter 及 `## Decisions`（含 `source`）
- [ ] 各 plan 声明 `verification_surface`/`verification_cadence`（`mstar-phase-gates/references/verification.md`：docs/unit→`final`、1-2 UI/契约→`sync-checkpoint`+`verifier`、iteration/多轨/≥3 UI→`async-sidecar`+`mgr`、无通道→`sync-checkpoint`）

随后走 **`phase-2-worktree-lease.md` §2.3** 步骤 1–6 及 `phase-1-lock` anchor（本文件不触发；无 branch push 前置），完成后勾选：

- [ ] Detached delivery worktree 已在注册 base 建立并记为 `delivery_worktree_path`
