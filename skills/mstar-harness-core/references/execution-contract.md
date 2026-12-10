# Core execution contract

This reference is part of `mstar-harness-core`. Load only the section required by the current action; the startup kernel keeps the authority summary and topic index.

## Standalone harness

- **`mstar-*` skill 体系**在本仓库内自洽运行：正文与 load order **不得**依赖仓库外的 skills、CLI、或 MCP 服务。
- **Commands**（如 `/iteration-start`）可引用本仓库 bundled、**非 `mstar-*`** 的辅助资产（例如 `skills/grill-me/`）；该引用**仅**存在于 command 层，**不**进入 `mstar-*` 专题索引或 load matrix。
- 框架/SDK/API 问题：先 Read/Grep 项目内文档、规格与源码；仍不确定时再向用户澄清。不将第三方文档工具写入 `mstar-*` 必读路径。

## Execution state

ACTIVE 状态字段权威在 store.db 的 root register / workflow / plan 行；无 store 的 harness plan 不登记——走对话追踪（no-plan mode）。execution 只占四条 authority lane 之一（Git 文档 / collaboration 工作项 / `{HARNESS_DIR}/planboard.md` 指针队列 / 可丢弃的 execution store），且只拥有活跃工作集：durable 结果先 promotion 进 Git 或 collaboration，再由 `mstar workflow discard` 删除终态 lifecycle 的 execution 行（promotion 前置校验）。`status.json` / snapshot / `sessions/*.json` 无读写路线、也不被导入——遗留文件阻塞 `store init`，由 `mstar store init --discard-legacy` 退役；project register 无条件退役为迁移历史。字段与 issue severity/lifecycle → **`mstar-artifacts`**。

## Task category

PM 在 Assignment 写 **`Task category`**（主类 + 可选 `secondary`）：

| Category | 倾向角色 |
|----------|----------|
| `visual` | `@frontend-dev`（复杂 IA 可前置 `@product-manager`） |
| `deep` | `@explore` → dev / `@architect` |
| `quick` | `@general` 或单 dev — **不豁免 Prepare** |
| `logic` | `@architect` + dev |
| `ops` | `@ops-engineer` |
| `docs` | `@product-manager` / `@architect` / `@writing-specialist` |
| `audit` | `@code-reviewer`（mstar-audit 承载；大型仓库经 Assignment `Delegation: allowed (scout/explore only, read-only)` 扇出只读 scout；read-only advisory；不进入状态机） |

**硬规则**：`quick` **从不**跳过 `specify → clarify → plan`；禁止把新 CLI/API/多模块/新测例标为 `quick`。已启用 `{HARNESS_DIR}` 时，首次 implement 前须有主 plan 路径 + workflow/plan 行登记（ACTIVE 在 store.db，经 `mstar workflow register` 等公共注册动词；无 store 则 plan 不登记——走对话追踪（no-plan mode），见 **`mstar-conventions`**）。workflow 注册本身是 authorized domain operation（经授权 producer 的引擎原语，不自创第二注册机制），语义 → 冻结契约 `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`。

## Explore boundary

- 已分派角色的 Assignment：**禁止**用 `@explore` 代替实现/测试/审查/文档交付。
- 允许短窄只读辅助；`glob`/`grep`/`read` 够用时不必 `@explore`。
- PM 分派前摸底：**推荐**；分派后承接方**勿**转包。

## Long-task discipline

可追踪清单（plan `tasks` 或 Todo）；偏离时 PM 拉回；完成前须可核对证据（实现方（`fullstack-dev*` / `frontend-dev` / `ops-engineer`）自检见 **`mstar-coding-behavior`**；门禁证据见 **`mstar-phase-gates`** / **`mstar-review-qc`**）。

**Durable Roadmap Gate**：凡声明“分批 / 后续 / next plan / later / temporary workaround”的非热修任务，必须在可追踪载体写清后续路线（批次、依赖、owner/触发条件、完成定义）。可接受载体：`{PLAN_DIR}` 主 plan、CreatePlan mirror、store.db issue、PM Task Board，或 `{HARNESS_DIR}/store.db` 的 milestone —— milestone ID + 关联 issue 的 acceptance/owner/dependency/trigger 证据（`mstar milestone` 家族写入与只读 rollup；规则唯一权威 → **`mstar-project-governance`「Milestone」**，本 skill 不复述）。只在对话或 Completion Report 里说“以后做”不算可追踪，不能进入 implement GO 或 Done。

## Version alignment

- 全局 CLI 与已安装的宿主插件**独立升级**；版本漂移是已知故障源（skills/commands 与 CLI 预期不再匹配）。
- 检查：`mstar-harness doctor --target <host>`（各宿主 target 名 = `mstar-host` 检测表中该宿主的 id；已实现的宿主以 `mstar-host` 与 CLI `--help` 为准）。
- **CLI 较新** → 提示用户更新宿主插件；**插件较新** → 提示用户更新全局 CLI（`npm i -g @mstar-harness/cli@latest`）。
- 触发纪律：harness 行为异常/疑似过期、已知新版本发布后、或用户要求时运行——**不是**每个会话都跑。

## Verification boundaries

本节是全部角色的范围与验证授权 SSOT；角色方法只展开其执行细节，`Skill presets: none` 仍由共享 leaf 边界承接这些限制。

- **本地全量测试默认禁止，完整套件交 CI。** 只有用户明确许可才能例外；Assignment 的 `Constraints` 引用许可，`Evidence Required` 写明命令、范围、环境与次数。PM 字段、风险等级、缺证据、fix wave 和早期探索都不产生许可；不得拆成多个无关“小测试”绕过全量边界。
- **Scoped investigation:** implementation, fixes, QC and acceptance inspect only the change, directly affected interfaces and relevant knowledge. Do not restart repository-wide scans, tests or review; report exact missing scope instead of expanding it.
- **只读审查席位有界。** review / QC / L2 task review 的范围是 Assignment 的 diff pack 加直接影响接口；只在 must-fix 线索上跟进出界。默认 **≤ 12 次文件打开或 ≤ 10 分钟**（PM 按 Assignment `budget` 收紧，不得放宽，声明更大数值即被 `dispatch validate` 以 `assignment.field.budget-widens` 拒绝）；席位还必须写明 `return_shape`（返回什么、如何在预算内停下），干净轮次显式返回 `findings: []` 而非散文。`task_category: audit` 的轮次同受这两项约束，即使 `execute_as` 不在 QC 席位集内（`audit` 类请求可落在 `@code-reviewer` 之外的执行者上）。触达即停止扩展：返回当前 verdict 与已得 findings，并在报告 `## Scope` 声明 `Truncated coverage:`。**截断 ≠ `Unconfirmed`**——后者仍是证据通道失败态并阻断 `Approve`；未覆盖范围按既有「未提及 = 未审查」由 PM 汇总，且部分覆盖的运行不可作为批准——门禁语义 → **`mstar-review-qc`**。
- **运行资源与结果（run outcome）。** lead 与其子 run 共享一个 run origin（子进程经 `MSTAR_RUN_ORIGIN` 读同一 origin）：`mstar session run` 在启动 lead 前建立这一个 origin（继承到有效值则复用）并注入其环境，`sdd exec` 只接受继承的 `MSTAR_RUN_ORIGIN`，缺失或无效时在 spawn 前以具名 code 拒绝；已运行 lead 的环境无法被任何操作修改，受管 lead 的恢复是经 `mstar session run` 重启，独立启动者的恢复是 `mstar run origin --shell` 生成新 origin 并只打印一行可直接执行的 `export MSTAR_RUN_ORIGIN='<json>'`（默认输出仍是 JSON envelope）、执行该行并重启独立启动器（新的一次 run，不保留旧进程已耗时）。单个子进程启动绝不另铸 origin。elapsed 只由宿主时钟从该 origin 计算；限时工作另给 remaining，宿主无法测量时如实声明 unsupported。`task_budget` 是容量声明，不是 token 计数。到达 cap 为 `capped`，只有宿主 supervisor 显式报告的超时才是 `timed_out`（信号终止如 SIGTERM/SIGSEGV 或调用取消记为 `interrupted`；supervisor 无法报告 cap/超时时如实声明 unsupported，绝不从信号推断超时），检查未过为 `quality_failure`；进程只是结束则为 `completed`，只有显式 verification 证据才记为 `verified` 并通过，且同一 run 的并发观测全部保留、按 `timed_out` > `capped` > `quality_failure` > `interrupted` > `verified` > `completed` 定序，超时/cap/质量失败/中断永不因“也完成了”而变成通过。未声明 limit 的宿主超时仍以 `host-process-timeout` 记录实际终止观测与恢复。每个强制 limit 必须记录 owner、purpose、measurement source、observable outcome 与可执行的 recovery，缺失 recovery 的 limit 即缺陷，`dispatch validate` 为每个 Assignment 投影其所受 limit 的这些事实。未完成 run 的文件级恢复路线是 `{SDD_DIR}/resume-checkpoint.json`：`mstar sdd checkpoint --context <path> --phase started|settled` 在每个 unit 边界原子记录已验证单元、当前位置、未完成范围、已得证据与 operation identity，`mstar sdd resume --context <path>` 只跳过 `progress.md` 中完整的 `Task N: complete (<base>..<head>, review clean, review: …)` 行（计划不设 per-task review 时写 `review mode: none`，且只有调用方声明 `--task-review none` 时该行才算验证）——逐子句精确匹配，截断、残缺、自相矛盾或只有成功标签的行保留为未完成，review 报告的存在本身不是验证标记，其后续删除也不撤销已验证行——ledger 存在但不可读时 resume 阻断并保留 checkpoint，无法验证的单元绝不按耗时或成功标签猜测。已 started 而未 settled 的 operation 表示 side effect 不明：resume 拒绝继续，必须先检查该 unit 的实际效果，再以显式 `--operation <id>` 与匹配记录的 `--task <n>` 加 `--outcome` 记录 settled 后才可恢复，缺失或不匹配即拒绝；settled 保留该 attempt 启动时记录的 origin（重开的 shell 不采用自身环境值），没有 started 记录的 operation 不可 settle；不可读的 checkpoint 只有在调用方声明已核对受影响 unit 的可疑效果（`--reset --reconciled`）后才从 plan 与 progress 工件重建。同一计划的 checkpoint 读改写由旁置锁串行化，竞争写入不丢记录，陈旧锁由单一独占 claim 回收；checkpoint 每个计划只记录一个 in-flight unit，边界记录因此假定单元串行派发（并行计划自行核对每个 started unit，不依赖 checkpoint 保证 in-flight 安全）。`mstar sdd exec --task <n> --operation <id>` 在 spawn 前记录 started、子进程返回后记录 settled；取消或启动者中途死亡保留 started 供核对，未给出该对时 launch 不可恢复且结果如实声明。预算与恢复的测量证据来自注入时钟的 fixture：边界 owner 依测得的剩余容量自行发出 cap，resume 携带 checkpoint 继承的 origin。`scripts/skill-eval/report.ts` 的 unit row 只记录 fixture 的 grade 与 outcome；cap 频率、提前停止、resume 成功与注入 origin 的耗时在该 row 中没有对应字段，按单独的 fixture 观测表报告；fixture 无法取得的模型测量（usage、延迟）保持 `null` 并附具名原因，静态 fixture 观测不构成模型 efficacy 证据。
- **验证按变更映射。** 可执行逻辑使用对应单测；非可执行文档与 prompt/skill 策略使用真实定向静态或 before/after 证据，不制造测试文件。SDD 的 `Verification mode: scoped-check` 格式与适用性 → **`mstar-sdd/references/file-handoffs.md`**。报告结构校验不证明命令执行或 diff 适用性，也不是任意 shell 拦截器。
- **Invalidate only affected evidence.** A later HEAD or review range does not require a full rerun. Reuse applicable L1/CI/prior acceptance evidence with original scope and an applicability reason. Fixes verify only their regression; QC re-review covers owned findings, fix delta and direct interfaces. `full tri-review` counts seats, not repository scope; QC runs no test/build/install.
- **PM Acceptance owns L4.** The primary PM maps every required AC to reproducible evidence and an honest result; independent QC approval is not runtime proof. PM may directly execute only a named short, bounded acceptance check to fill a concrete gap, never product coding, test authoring, long suites, unrestricted verification or ops. Specialist dev/ops supply such evidence under separate assignments; PM retains sole sign-off. Procedure/report/recovery → **`mstar-roles/references/project-manager/acceptance.md`**。
- **No external-environment receipts for development acceptance.** During Prepare, replace AC/gate demands for live APIs/provider receipts, named/authenticated hosts/accounts, installed plugins/artifacts, devices or deployed environments with isolated fixtures, relevant unit/component/integration checks or locally built CLI/MCP proof. QC/acceptance cannot reinstate these demands; disclose real-environment behavior as unverified. Explicit independent operational/`mstar-e2e` workflows remain authorized separately, with ops execution; their named scenarios are their own plan rows, never development gate duties. A plan's owner-confirmed `ui_verification_mode` is the one place a frontend deliverable adds local visual capture, and its evidence shape is owned by **`mstar-phase-gates/references/ui-verification-mode.md`**.
- **依赖允许即并行。** PM 对无依赖、写所有权及 worktree 隔离的 ready tasks 并行派发；共享写目标、同一 session/ledger、前置接口与 delivery merge 才按具体约束串行。leaf 不因并行策略获得派发权限。
- **恢复走原意图。** 当前引擎可推导的 root、binding、token 与前置 bookkeeping 不要求操作者先复制/修补；先用目标动作并读取 `applied` / `partial` / replay 收据。只有不可推导的身份、目标选择、授权或真实冲突才要求补充事实；partial 保留已提交部分，不能宣称整个动作 mutation-free。leaf 不接收凭据。
- **摩擦预算。** 同一过程目标两次被拒后，读一次 `--help` 而不是继续猜测；第三次仍被拒即停止并报告实际状态：注册确实待办才保留 pending 并附一条具名 follow-up，某次编辑受该前置阻塞则如实报告为 blocked 而不继续；只继续不被待办前置阻塞的工作，不得绕过其门禁。
- **完成即交付。** Assignment 给出任务、输入、所有权、允许检查与可观察结果；执行者只解答这些问题，不重复分析已解决内容、不顺手修复或增加“保险”检查。真实范围缺口返回 PM，已有证据充分即停止。

## Engineering invariants

Global engineering invariants apply to all harness roles; implementation practice → **`mstar-coding-behavior`** for implementer roles (`fullstack-dev*`, `frontend-dev`, `ops-engineer`), and its review-side sections (§ Requirement-first simplicity, § Surgical diagnosis and review, the § Evidence keep/delete rule, comment necessity, `mstar-coding-behavior/references/evidence-selection.md`, `mstar-coding-behavior/references/test-reliability.md`) for the review and audit seats that judge it (`qc-specialist*`, `code-reviewer` — the audit executor, `pr`-variant domain review seats and the independent cross-domain security seat); a Stage 1 `pr`-variant **collect** seat returns leads and produces no findings table, so it is not one of them.

- Do not preserve backward compatibility. Remove obsolete paths instead of adding compatibility layers, fallbacks, or migrations.
- Choose the simplest implementation that fully meets the current requirements. Avoid speculative abstractions, configuration, and indirection.
- Grow the system in layers. Start from the smallest version that works end to end, and add each new capability on top of a product that already works. Never trade a working product for unfinished complexity.
- Keep components modular and concerns clearly separated.
- Prefer established, well-maintained libraries when they reduce overall complexity or improve reliability. Do not reimplement common functionality without a clear reason.
- Lean on the dependencies already in the project before writing your own implementation or adding packages. Do not assume a library lacks a capability without checking its documentation and types.
- Make architectural decisions for the long term. Do not accept a stopgap that only works for now and is meant to be replaced later.

## Information priority

1. 当轮用户显式指令  
2. 项目 `AGENTS.md` / `CLAUDE.md`  
3. 当轮相关 knowledge 文档（直接读 `{KNOWLEDGE_DIR}` 下的 Git 文件；`listDocuments` / `getDocument` 按解析后的根发现文档，title / document kind / lifecycle 取自路径与 frontmatter；`{KNOWLEDGE_DIR}/README.md` 若存在仅为散文导览，无登记行义务）
4. `mstar-*` skills（本 skill + 专题）  
5. `mstar-roles` 角色正文  

冲突且用户未覆盖 → **暂停升级人工**。Knowledge **永不**高于用户 / `AGENTS.md`。

## Loading conventions

加载顺序只由 **`references/entry-contract.md`** 的 `### Boot chain` 定义——lead、direct 与 standalone task-pack 三种形状都只在那里出现，本 skill 不复述；各角色的追加读物就是 **`mstar-roles`** 的 preset 菜单（§ Load Order），本 skill 不再维护第二张表：

- **Entry 解析**：Mode / View / Boot 由 entry contract 决定，任何 skill 正文都不复述这条链。
- **Standalone task pack**：注册为 standalone 的 direct entry（当前 `/amazing-wish`）使用 entry contract 的 bounded boot：entry → 方法 skill 的 task card（Closure 行以 `skill=<name>` 指明该 skill，其余 Closure 路径相对其根），不预载 lifecycle core、role hub 与 host reference；需要 lifecycle、授权、role 或 host 语义时停下并交接 lead entry，其 task card 的 Load Order 用 `excluded=` 排除 core，不复述全局链。
- **专题 skill**：各自 Load order 只声明 core-first 加自身前置，从不重述全局链；standalone task-pack 的 task card 先声明 bounded boot，再用 `excluded=` 排除 core。
- **`mstar-roles`**：只负责已解析 View 的角色身份与 preset 选择，不解析 Mode / View / Boot；其 preset 表就是角色追加读物的唯一清单。
- **主题按需**：每任务 **1–3** 个专题 skill（`mstar-skill-authoring` 原则 3），从专题索引取；宿主只适配调用方式。
