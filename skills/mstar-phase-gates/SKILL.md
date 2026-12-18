---
name: mstar-phase-gates
description: Spec-Driven 双阶段门禁：Prepare（specify→clarify→plan）、Execute（plan(locked)→tasks→implement，多 task 默认 SDD）；意图门禁、clarify 纪律、hotfix 压缩路径、可验证编辑、Phase Gate 证据。
---

## Load order（必读顺序）

Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load. `{PLAN_DIR}` and plan-file placement → `mstar-conventions`.

## 适用范围：`lead` only

本 skill 的阶段门禁属于 `lead` 生命周期。`direct` 单元不经过 Prepare/Execute 门禁、不写 plan 行、不签 Done；其 Mode / Authority / 退出产物由 **`mstar-harness-core/references/entry-contract.md`** 拥有，本 skill 不复述。

## Spec-Driven 双阶段门禁（非热修强制）

### A. Prepare：`specify → clarify → plan`

正式 `development`（独立 plan 或迭代）在首次准备或实质变更时，由 PM 执行 **`mstar-prepare`**。下列门禁检验同一轮工作的产物，不再做一轮访谈。`verification/report-only` 保持原有门禁；热修先按 § Hotfix 例外分流，仅压缩通道免走完整准备，仍须界定影响范围并验证相关行为没有回归。

- **`specify`** — 问题陈述、用户价值、范围/非目标、DoD 草案。
- **`clarify`** — 关键歧义清单与结论；高影响歧义必须收敛，否则 `Blocked`。
  - **意图核对（Intent gate）**：区分**用户字面表述**与**待解决的真正问题**；手段与目标混淆须在此收敛。
  - **结构化澄清**：宿主提供 `question` 工具时优先使用；否则用结构化正文选项。宿主细节在各自的 `mstar-host` skill。
  - **`clarify` 核心纪律（Prepare）**：对 plan/方案的**每个方面**持续核对，直到与用户达成**共享理解**；沿**设计决策树**下行，**每轮问满当前 frontier**——前置条件已定且彼此无依赖的问题 **本轮**一并提出（逐条编号，每条带推荐答案），答案依赖本轮尚未收敛问题的则顺延到 **下一轮**（即依赖链上仍**一次只收敛一个决策点**及其依赖）；无依赖批量问、有依赖串行问，避免每多一问就多一个往返。
    1. **能查库则查库**：若问题可通过探索代码库（实现、配置、`{SPECS_DIR}`、`{KNOWLEDGE_DIR}`、`{ITERATION_DIR}` 等）得到答案，**先探索、不向用户提问**。
    2. **每问带推荐**：每个仍需用户确认的问题，须给出**推荐答案**（及简短理由），便于快速对齐。
    3. **收口摘要 + ADR 候选**：`clarify` 结束前列出：已决事项、仍 open 的假设、对 `plan` 的约束；对每个已决事项判定是否满足 ADR 准入（`mstar-doc-corpus/references/adr.md` § When a record is required），满足的标 `ADR-candidate: <topic>`（多条逐条列），都不满足写 `ADR: none`。**此处只判定、不落盘**：本轮是否实施要等 `plan` 裁剪范围才确定，`proposed/` 与 `implemented/` 的分野依赖那个结果。
  - **批量边界（风格/惯例分叉）**：**风格或惯例分叉**——现有实践中接近对半的分歧，或核心维度上的语义分叉——**不是** frontier 问题：单独提问并等答复，期间不与其后任何问题合并成批；批量只用于前置条件已定的设计树问题，从不用于裁决惯例冲突。
  - **方案呈现（owner-facing solutions）**：向 owner 提出待实施的方案、或判断某个已定方向是否须重开时，契约唯一权威在 **`mstar-solution-options`**，按其触发条件与「问题实际有意义的一至三档」契约执行；本 skill 只保留这一指针，不保留契约副本。
- **`plan`** — 技术方案、长期目标状态、模块边界/接口契约、风险与回滚点、验证计划。
  - **意图门禁**：锁 plan 前须能书面写清**真实目标 / 成功判据 / 非目标**三项；否则 Prepare 未通过。
  - **Goal Contract（锁 plan 前）**：正文一个 `## Goal Contract` 覆盖 Goal / Target users / Expected behavior change / Non-goals / Success signals / Assumptions 六部分且每部分有可见内容；front matter 写 `goal_contract_revision`、owner 确认的 `goal_contract_confirmed_revision`、`goal_contract_confirmation: owner-confirmed` 与 `goal_contract_confirmed_at`。只有五个部分归 owner 确认——Goal / Target users / Expected behavior change / Non-goals / Success signals：其一变化推进 revision 并须重新取得 owner 确认；Assumptions 是作者推断，仅改它不推进 revision、也不需要重新确认。两个 revision 不等即 stale、锁前拒绝；判据 → **`mstar-artifacts/references/plan-quality-bar.md`** item 1。
  - **Criterion/任务 trace（锁 plan 前）**：正文 `## Acceptance Criteria` 必须是六列表格 `ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition`；每行重复 `goal_contract_revision`、至少关联一个在 Expected behavior change 或 Success signals 中以 `- G<N>: …` 列出的 goal item，并只声明一个 evidence type（`test`、`trace`、`screenshot/video`、`manual checklist`）；每个 task 在 Files 之后写 `Satisfies: <criterion ids>`。未溯源的 criterion、无 criterion 覆盖的 goal item、缺失或非法 evidence type、无 `Satisfies` 的 task 均拒绝锁 plan，报出受影响 id 与修正；判据 → **`mstar-artifacts/references/plan-quality-bar.md`** item 1。
  - **Verification declaration（锁 plan 前）**：front matter 声明正交两轴 `verification_surface`（`visual` | `behavioral` | `none`）与 `verification_cadence`（`final` | `sync-checkpoint` | `async-sidecar`；`external-e2e` 仅由独立授权的 `mstar-e2e` workflow 声明，开发 plan 不得声明）；`visual`/`behavioral` 须 owner-confirmed，只有 `visual` 须带 confirmed `prototype_revision`（`behavioral` 可无原型基线）。`sync-checkpoint` 在正文声明 `## Verification Checkpoints`（仅高风险转折边界）；`async-sidecar` 在正文声明 `## Async Verification`（`base_sha` 指向 `branch.base` / `delivery.base_sha`、`bootstrap`、`probe`、`scenarios`、`redaction`）；`final`/`none` 省略两节。`none` 仅可配 `final`，`external-e2e` 在开发 plan 拒绝，缺章或非法组合拒绝锁 plan。矩阵与边界 → **`references/verification.md`**；契约 → **`mstar-verification/references/shared/evidence-contract.md`** § Verification checkpoints · **`mstar-verification/references/shared/async-sidecar.md`** § Async Verification。
  - **长期方案优先**：默认先设计目标状态，再裁剪本轮可交付切片；不得以“临时方案 / 混合方案 / 以后再说”替代目标设计。
  - **Tracked Follow-up Gate**：若本轮只做部分范围，plan 必须写明 roadmap（批次、依赖、暂缓项、owner/触发条件、最终完成定义）。只有一句“后续再做 / next plan”视为未通过 plan gate。
  - **Recall receipt（锁 plan 前）**：记录相关 knowledge/research 输入——复用与被否决策一并注明；无适用输入时**如实记空**。不做全库扫描、不发明知识；收据缺失不进入 plan lock。语义 → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`。
  - **ADR 落地（锁 plan 前）**：裁决 `clarify` 的每个 `ADR-candidate`——本轮不实施、须跨本轮存活 → 按 `proposed/TEMPLATE.md` 创建 `{ADR_DIR}/proposed/<class>/` 记录（写入承载本次交付的检出，`mstar harness paths --check` 语义），plan 引用路径；本轮实施 → 不在此落盘，`Done` 前经 `## Review Gate Summary` 的 `ADR: <path>` 行指向 `implemented/`（唯一 carrier → `mstar-artifacts/references/plan-files-and-reports.md`）；实施既有 `proposed/` 记录的变更在同一变更内按 lifecycle 提升为 `implemented/` 并让该行改指路径；被裁掉的候选不再记录。判据 → `mstar-doc-corpus/references/adr.md` § Proposed or implemented。
- **开发 AC 审查**：锁 plan 前逐项退回把 live API/provider receipt、具名或已认证 host/account、安装后的 plugin/artifact、真机/已部署环境作为开发任务/验收门禁的条目；同轮改写为隔离 fixtures、单元/组件/集成测试或本地构建 CLI/MCP 的对应证明（前端 plan 的本地 `verification_surface: visual` 取证不属此类）。另行显式授权的独立 operational/E2E workflow 可有自身真实场景，不倒灌开发 plan。此项为语义审查，不用关键词扫描充当机器 gate。
- **Verification confirmation**：声明 `visual` 或 `behavioral` 的 plan 在 front matter 必须带 owner 在 Prepare 确认的 `verification_surface` 与 `verification_confirmation: owner-confirmed`；`visual` 另带确认的 `prototype_revision`，`behavioral` 无需原型基线，无取证也无行为探针义务时写 `none` + `final`。缺失不得锁 plan；只有 `visual` + `final` 欠本地最终取证 task 与 Phase 2 发布；声明与边界 → **`references/verification.md`**。

### B. Execute：`plan(locked) → tasks → implement`

- **`plan(locked)`** — 冻结基线；实现中出现新约束时**先回写 plan 再继续**。若开发目标、设计或判据失效，暂停受影响的工作，按 `mstar-prepare` § Decision Rules 补齐变化部分并重新过门；正常恢复不重跑准备。声明了 `verification_cadence: sync-checkpoint` 的 plan（正文 `## Verification Checkpoints`）：切片集成或被门控 plan 落到 `delivery.head_ref` 时，生产方运行 Verification Checkpoint Probe 并在既有报告记录事实观察，PM 将干净盲包交只读 `verifier` 脉冲并按 `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints 路由——`on-track` 自动继续且零人工中断、观察按 Verification Checkpoint 范围作可复用 L4 证据（仅当后续提交触及该范围时失效）；`impl-drift` 仅停门控依赖方、派所属 implementer 手术式修复并只重跑受影响探针；`goal-or-assumption-break` 暂停受影响下游并按上述重开路径与 `mstar-prepare` 带反例重开（仅五个 owner 确认字段实质变更或 `Blocked` 才升级人工）；`evidence-missing` 停依赖范围并由生产方重跑或修复探针；无关就绪工作保持并行，PM Acceptance 仍是唯一 L4 权威，`verifier` 保持只读。
- **Async shadow sidecar（`verification_cadence: async-sidecar`）** — shadow-verification 编排与派发唯一归 `mgr` 中层 Lead（经 `mgr/references/async-shadow-verification.md` 加载）：派发 bounded `drt` Collector 与全新只读 `drt` Verifier、自持 detached validation worktrees（仅持 coordinator seat 时 `mstar worktree register --purpose validation`，否则 session-held 如 `final-tree` 并记录于 `manifest.json`；不由 Primary PM 登记）、维护 manifest/`diff-index.md`/Owner digest、仅在确认 drift 时发 Steering Memo、在 goal-or-assumption-break 时发 Owner Escalation Card，teardown 后孤儿检查无残留；Primary PM 不承担 shadow 编排、Base/CP 捕获、Collector/Verifier shadow 派发或 sidecar worktree 登记；Steering Memo 须记 PM disposition（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）及明确 recovery，PM Acceptance 在任一 memo 缺 disposition 时拒绝 L4 sign-off；契约 → **`mstar-verification/references/shared/async-sidecar.md`** § Steering and PM disposition gate。
- **`tasks`** — 含依赖顺序、并行标记、完成判据；每任务可追踪到 plan、批次与验收标准。每任务还须满足单轮容量判据（声明 Effort band、单轮闭合其 Files 与验证门、写明 split point）→ **`mstar-artifacts/references/plan-quality-bar.md`** item 7（Task shape / session fit）。
  - **并行标签**：≥2 条实现轨同时分派 → Assignment front matter 的 `worktree_path` / `working_branch` 写 flat string list（每轨一项；`working_branch` 也可单值共用于所有轨）——≥2 条 `worktree_path` 就是 gate 读取的并行声明，没有 marker key。同仓可写并发在此声明之上还须 worktree 隔离，清单与 L2 自检 → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**。
- **`implement`** — 按 tasks 顺序执行；多 task plan **默认** `Execution mode: sdd`（`mstar-sdd`）；hotfix 可 `inline`。完成进入 `InReview`；实现方（`fullstack-dev*` / `frontend-dev` / `ops-engineer`）遵循 **`mstar-coding-behavior`**。

### 可验证编辑与上下文纪律

- **读后再改**：修改文件前以磁盘内容为准重读（`Read`/等价工具）。
- **小步应用**：Patch 失败**禁止**在同一过时锚点连试；重读、缩小变更单元或拆步。
- **多文件改动**：逐项核对路径与引用，避免未验证的批量替换。

### Hotfix 例外

Playbook 与 Hotfix 完整对照 → **`references/playbook-vs-hotfix.md`**。

## Phase Gate Playbook

执行动作与最小产物的 Playbook 专有补充 → **`references/playbook-vs-hotfix.md`** § Phase Gate Playbook。上文 § Spec-Driven 仍是非热修强制骨架。

## 角色职责

- `@project-manager`
  - 负责门禁判定与 Assignment front matter 中的 `phase_gate_checklist`。
  - 在 `Status Update` 汇报当前 gate 状态。
- 开发角色（`@frontend-dev` / `@fullstack-dev` / `@fullstack-dev-2`）
  - 仅在 Execute gate 放行后开始实现。
  - 发现新约束时先回报并请求回写 plan。
- `project-manager` owns L4 PM Acceptance for every route → `mstar-roles/references/project-manager/acceptance.md`; independent QC remains unchanged.

## 迭代级活动

迭代启动提供共享准备输入；各 plan 仍分别过门。以下活动只由 PM 在**迭代层面**管理：

- **迭代启动**（`mstar-iteration` § Phase 1）：锁定迭代范围、**显式 branch policy**（`iteration_base_branch` / `target_branch`）、产出 compass。
- **迭代驱动**（`mstar-iteration` § Phase 2 Autonomous Execute）：per-plan 派发循环（分支→实现→QC→**PM Acceptance**→Done→合并），跨 plan 进度追踪，更新 compass 中各 plan 状态。
- **迭代收口**（`mstar-iteration` § Phase 3 iteration-close）：迭代内所有 plan Done 后，执行 specs/ADR 语料提升（**`mstar-doc-corpus`** 契约），标记迭代完成。

per-plan Done 是 per-plan 的闭环终点；compound 是每个 **development plan** `Done` 后的交付尾义务（迭代行与独立 plan 相同），不影响该判定。迭代收口只做 specs/ADR 提升；语义权威 → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`。

> **Engine check:** run `mstar iteration next --workflow <id> --compass <delivery-compass.md>` (engine `evaluatePhaseGate`) to evaluate the iteration phase-transition gate (the execute-to-close transition) against the ACTIVE execution authority when iteration-level activities above are reached — per-plan Prepare/Execute gate judgment stays prompt. On `fail` (gate-blocking violations), do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Plan 目录与审查证据（启用 `{PLAN_DIR}` 时）

- 进入 `InReview` 后，QC/PM Acceptance 原始过程报告默认落入 `{SDD_DIR}/review/`（**SDD 默认单席** `qc1` + 必需的 `qc-consolidated`；具名 risk 追加 lens 席位，tri 为显式 override；**inline** 单席 `qc.md`）。**fix 后默认 targeted re-review**。SDD per-task review 仅在选中时于 implement 波次内完成（`mstar-sdd` task reviewer）。PM 将 durable gate summary 回写主 plan / store.db-backed plan 行（经 `mstar plan progress` 等公共动词），而不是把 raw reports 作为默认 git 产物。
- 非阻断项与后续技术债：PM 汇总后经 `mstar plan issue-add`（计划内）/ `mstar issue add` 捕获到仓库 collaboration issue store；关闭用 `mstar plan issue-close` / `mstar issue close | waive | duplicate | supersede`。project register 仅迁移历史，不是写入目标。捕获契约 → **`mstar-collaboration`「Issue capture」**；severity 词表 → **`mstar-artifacts/references/status-and-residuals.md`**「Residual findings：severity」。

## 快速判定（PM）

1. `specify` 是否完成？
2. `clarify` 是否完成（高影响歧义是否收敛）？
3. 意图门禁是否满足（真实目标 / 成功判据 / 非目标已写明）？
4. `plan` 是否完成并可引用？
5. 若 plan 涉及 UI 工作：`DESIGN.md` 是否存在且满足声明的 completeness level（见 `mstar-design-md`）？
6. 若分批/暂缓/临时绕行，Tracked Follow-up Gate 是否落在可追踪载体——plan、CreatePlan mirror、store issue、PM Task Board 或含关联证据的 milestone——而不是只在对话里？
7. `tasks` 是否完成？
8. Assignment front matter 是否含 **`task_category`**（实现类任务）并与 Owner 一致？
9. 若中途出现 plan drift，是否先回写再继续？
10. 实现说明中是否体现"最小耐久切片 + 手术式改动 + 可验证检查"？
11. 每个任务是否满足容量判据：声明 Effort band、单轮闭合其 Files 与验证门、写明 split point（Task shape / session fit → `mstar-artifacts/references/plan-quality-bar.md` item 7）？
12. 声明 `visual` / `behavioral` 的 plan 是否带 owner 确认的 `verification_surface` 与一致的 `verification_confirmation`（`visual` 另带确认的 `prototype_revision`；无取证也无行为探针义务时写 `none` + `final`）？
13. plan 是否带完整、owner 已确认且两个 revision 一致的 `## Goal Contract`？
14. 每条 criterion 是否带 contract revision、至少一个 goal item 与单一 evidence type，且每个 task 都写 `Satisfies`？
15. 正式开发（压缩热修除外）是否能从本 plan 找到适用的原型或行为示例、决策依据，并说明每个目标的判据能排除哪种错误结果？若不能，PM 按 `mstar-prepare` 回到缺口处，修订示例或判据再锁定。此项是语义判断，不以字段齐全替代。若 `verification_cadence: sync-checkpoint`，确认 `## Verification Checkpoints` 只声明高风险转折边界（首次检验承重 Assumption、跨 plan 契约交接、不可逆或高代价回退的集成点），且每个 Verification Checkpoint 写明切片边界、首次检验的 `G<N>` 与 Assumptions、一个判别性开发层探针与反证观察、门控依赖、In-slice 声明和 Deferred-to-later-CP 排除（未选 `sync-checkpoint` 时缺该节 = 原连续流程不变，1–2 task plan、热修与纯底层原子重构不欠此节）；契约 → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints。
16. 开发 plan 是否完整声明 `verification_surface` × `verification_cadence`：`async-sidecar` 须在正文声明 `## Async Verification`（`base_sha`、`bootstrap`、`probe`、`scenarios`、`redaction`），`sync-checkpoint` 须声明 `## Verification Checkpoints`，`none` 只配 `final`，开发 plan 不得声明 `external-e2e`（缺章、缺字段或非法组合拒绝锁 plan）；契约 → **`references/verification.md`**。

**任一项为「否」时，`Gate decision` 必须是 `blocked`**。

> 迭代级活动（specs/ADR promotion / iteration-close）见 `mstar-iteration`；per-plan compound 见 `mstar-knowledge`。

## Hotfix 例外

**热修通道（hotfix lane）**：既有分支上的几行修复走既有压缩路径 —— 先做一次最小的 workflow/plan 注册，再落修复与 PR；预 PR 的完整仪式（任务分解、plan QC）不欠。owner 确认的 `verification_surface: visual` + `verification_cadence: final` 前端修复**不进入**此压缩路径（立即开 draft 仅属压缩路径）：standalone 修复按普通 standalone 发布顺序执行（accepted source head 取证 → 验收 → `Done` → compound → publisher head reconciliation → 自己的 target PR，创建后在其上发布证据并读回校验）；iteration 修复**不另开 target PR**，并入该迭代 layer ref 随层交付，本地取证须在该 layer 发布前就绪，证据发布与读回校验须在其进入 merge-ready 前完成。gets / skips / owed 与证据要求 → **`references/playbook-vs-hotfix.md`** § Hotfix 例外（full）；模式契约 → **`references/verification.md`** § Phase 1 / Hotfix。

## 最小证据要求

- Prepare：问题定义、歧义结论、plan 链接；开发的设计与反例见 `mstar-prepare` § Evidence。Execute：tasks 清单、实现自检、审查与验证证据。每个结论须有可复核的命令、输出、截图或复现步骤。
- **证据与变更同层。** 单测/集成测试是 plan task 的默认证据；**开发 plan** 中，真机、部署 E2E、live provider、具名/已认证账号、安装产物 **不写成 task，也不构成任何 gate 的证据义务**——各层自行测试，缺环境如实记为未验证。这类验证的**唯一**落点是用户显式请求的独立 `mstar-e2e` workflow（`verification_cadence: external-e2e`）：该 workflow 自身以 plan 注册并承载命名场景，是此边界的合法例外（授权来源见 `mstar-harness-core` § 定向执行与验证边界）。issue/需求/验收文本中出现的端到端场景**不构成**在开发 plan 中加 task 的授权；前端 plan 的 `verification_surface: visual` 本地取证 task 由该 plan 的声明授权，**不是**这类验证 → **`references/verification.md`**。

## Workflow

Prepare（specify→clarify→plan，意图/clarify/Roadmap/Recall）→ lock → Execute（plan(locked)→tasks→implement；多 task 默认 SDD）→ 非热修 Playbook / 热修例外见 **`references/playbook-vs-hotfix.md`** → 证据同层（§ 最小证据）并用 § 快速判定防越级。

## References

- plan 文件落盘与路径符号 → **`mstar-conventions`**
- 方案呈现（owner-facing solutions）→ **`mstar-solution-options`**：向 owner 提方案、或判断某个已定方向是否须重开时打开
- Verification 模型（正交声明、最终 visual 取证 task、本地/外部边界）→ **`references/verification.md`**：写 plan 声明、编排前端最终取证或判定外部环境归属时打开
- 多 task 的 implement 波次 → **`mstar-sdd`**；QC / PM Acceptance 与 residual 登记 → **`mstar-review-qc`**
- Playbook vs Hotfix → **`references/playbook-vs-hotfix.md`**：选 Spec-Driven playbook 还是 Hotfix 例外路径、或读 Execute 阶段补充时打开
