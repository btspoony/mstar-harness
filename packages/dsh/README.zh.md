# @mstar-harness/dsh

[English](README.md) | 中文

[Morning Star](https://github.com/btspoony/mstar-harness) 的一等公民 dsh（DeepSeek Harness）宿主插件——一个 cordis 函数插件，在进程内挂载 mstar engine，实现 engine `HostAdapter`（`host: 'dsh'`），守护运行时自有数据库与已退役协调文档的写入，在 `Enforcement: hard` 时阻止被禁止的 subagent 派发，对挂载技能根下的 `SKILL.md` 写入执行 lint，通过 dsh skill-filesystem 提供者挂载 mstar `skills/` 镜像（单一规范挂载），并向每个组合后的 agent 步骤追加一条持久化 `mstar-engine` catalog 行。

本插件的运行时要求来自 dsh 宿主：宿主提供的运行时必须暴露原生 `node:sqlite` 模块供协作库使用（宿主闸门依赖该能力）。Bun 托管的宿主不做版本门禁——工作区清单中的 `engines.bun` 声明的是开发工具链；`packages/dsh/package.json#engines` 声明的 Node 版本下限只约束 Node 入口。

## 使用

### 安装路径

本包作为工作区包发布（`workspaces: ["packages/*"]`），构建时把 engine 打包进 `dist/`（`bun run build`；dist 已 gitignore）。安装路径是**profile bundle**：通过 `dsh.bundle.patch` 清单挂载到随发行提供的 `web` profile（`dsh --profile web`、`dsh web`）。默认安装暴露 0 个 MCP tools：patch 不挂载 MCP server 行。需要时用 `mstar init --target dsh --with-mcp`（可选 `--mcp-profile runtime|full`）显式 opt-in，写入 profile 层的 `mstar-mcp` 行。

**一条命令（推荐）**——`npx @mstar-harness/cli init --target dsh` 依次执行下面两条 `dsh plugin --profile web add`（先 mstar bundle，再 `dsh-llm-fallbacks`），随后 `npx @mstar-harness/cli doctor --target dsh` 将每个插件行报告为 `uninstalled` / `disabled` / `mounted` / `drifted`。`--no-fallbacks` 跳过第二行。

**(a) 注册表安装（发布形态）**

```sh
dsh plugin --profile web add @mstar-harness/dsh
```

**(b) 本地检出安装（开发）**

```sh
cd <repo>/packages/dsh
bun run build
dsh plugin --profile web add .
```

**(c) 可选能力：`dsh-llm-fallbacks`**——基于角色的 subagent 配置能力，是独立的插件行：

```sh
dsh plugin --profile web add dsh-llm-fallbacks
```

两命令安装是契约；把 `dsh-llm-fallbacks` 行折叠进本 bundle 的 patch 会被拒绝，因为 loader 没有 insert-if-absent 语义。

### Headless profile（一次性运行）

插件同样挂载到 dsh 的 **headless** profile（`dsh --profile headless "<task>"`）：

```sh
dsh plugin --profile headless add @mstar-harness/dsh
```

所有插件能力都走 `dsh-base` 提供的 seam（status/dispatch/lease/worktree 闸门、技能挂载、engine-status catalog、harness 规则 system-prompt 注入），因此一次性运行中 harness 完整可用。请从仓库工作目录启动。Headless 注意：一次性 turn 不会等待 `run_in_background` 子代理（前台派发或在结束 turn 前收回后台结果）；没有应答方时 `ask_user_question` 与审批提示会 fail-closed，请显式指定权限预设；浏览器客户端半边只在 web profile 加载。

### 配置

| Key | 类型 | 默认 | 含义 |
| --- | --- | --- | --- |
| `harnessDir` | `string` | 固定 engine 根，`<git main worktree root>/.mstar` | 仅做匹配断言：不同根会被拒绝。`harness_dir` 与 `MSTAR_HARNESS_DIR` 已退役；不会采用旧 `.agents/` / `.plans/` / `plans/` 候选。 |
| `enforcement` | `'hard' \| 'soft'` | compass，否则 warn-only | 部署级覆盖。优先级：Config 优先；其次 Assignment 的 `enforcement: hard` front matter（仅派发闸门）；其次 `.mstarc` `[config] enforcement`；其次 iteration compass frontmatter；否则 warn-only。 |
| `dispatchTools` | `string[]` | `['subagent', 'subagent_fork']` | 派发闸门匹配的委派工具名。 |
| `dispatchBinding` | `string` | 未设置——从调用会话推导 | 发起派发的 agent 自身 harness 角色（反递归调用方）。root 会话在 `MSTAR_SESSION_IDENTITY` 为 Layer 0 或 dispatch-caller 身份（`orche`/`mgr`/`pm`/`drt`/`pm+orche`）时读取它，否则取协调席位 `pm`。 |
| `roleMap` | `Record<string, string>` | 未设置 | mstar 角色 id → dsh-llm-fallbacks 角色 id（仅日志分类桥接）。 |
| `rolePresets` | `Record<string, string>` | 未设置 | mstar 角色 id → 部署好的 agent preset id，在 `startActivation` 时选择。 |
| `roleGate` | `'off' \| 'warn' \| 'hard'` | `'hard'` | subagent 启动 seam 上的派发角色规范化。 |
| `skillRoots` | `string[]` | 未设置 | 额外注册到 dsh skill-filesystem 提供者的技能根。 |
| `bundledSkillDir` | `string` | 包内 `harness-skills/` 镜像 | 注册到 dsh skill-filesystem 提供者的内置技能根（包相对，最后扫描）。 |
| `catalogTtlMs` | `number` | `60000` | pre-step catalog 缓存刷新间隔（ms）：按工作区缓存的统一 `mstar-engine` catalog 行多久重读一次文件原生运行账本、协作库、compass 与知识索引。 |
| `workflowGate` | `'off' \| 'warn' \| 'ask' \| 'hard'` | `'warn'` | workflow/ralph 闸门模式（见 Gates → Workflow / ralph gate）。 |
| `workflowNames` | `string[]` | 未设置 | workflow 名称白名单（视为已知的 `meta.name`）。推荐值：`['mstar-audit-fanout', 'mstar-pr-seats', 'mstar-review-single']`。 |

### 挂载后插件做什么

- **状态 / 权限闸门**——`fs/write-intent` + `fs/edit-intent` 监听器运行 engine 共享的 `evaluateHostWriteGate`，在已退役文档校验之前无条件执行四项检查：落盘路径符号链接解析（`write.symlink-resolution-refused`）、tamper-lock（`write.tamper-lock` / `write.tamper-lock.manifest-invalid`，含清单自保护；恢复命令 `mstar verify unlock-tests --paths <path> --reason "<why>"`）、运行时自有数据库（`store.direct-write-refused`：任意位置的 `collaboration.db` 及其 sidecar；harness 根下的 `store.db` 及其 sidecar）与受保护验证状态（`write.verification-state-protected`，仅匹配 harness 根下的默认布局：`runs/<id>/ledger.json`、`evidence/<run>[/<plan>]/manifest.json` 与 `evidence/<run>[/<plan>]/steering/*.md`；位于 harness 根之外的自定义 `runs_dir` 不在覆盖范围内）。写入已退役协调文档（`status.json`、run `snapshot.json`）会校验内容，hard 模式下阻止、soft 模式下仅告警。
- **派发闸门**——委派工具上的 `tools/pre-execute` 监听器通过 engine 单一的 `composeDispatchGate` 组合（字段闸门、反递归预检、默认分支闸门）校验 subagent Assignment 文本，并叠加 dsh lease 闸门与 worktree L1/L2 检查。
- **技能撰写 lint**——配置技能根下的 `SKILL.md` 写入运行 engine 技能撰写 lint（`lintFrontmatter` + `lintFiveQuestion`）。
- **Seam lint**——harness 下的 `DESIGN.md` / review 报告（`{REVIEW_DIR}` = `{HARNESS_DIR}/reviews/`）/ 知识文档 / roles 目录写入执行对应的 engine lint。
- **无原生模型工具**——插件不注册 `ctx.tools` 工具。运行时能力走显式 opt-in 的 MCP 路线，每个已发布命令族对应一个折叠工具（带 `action` 参数）；默认 `runtime` profile 发布六个控制平面族工具（`mstar_status`、`mstar_run`、`mstar_planboard`、`mstar_verify`、`mstar_view`、`mstar_schema`）。其他命令族只有在该行加上 `--profile full` 后才发布。CLI 专属命令（`store.*`、`view.decide`、`skill-draft.*`）从不经 MCP 执行。
- **内置命令**——`ctx.commands` 注册来自打包 `harness-commands/` 镜像的 mstar 命令；每条声明 frontmatter `input` 提示，web 客户端据此认领 `/name ` 并等待后续参数。
- **pre-step catalog 行**——咨询式 `agent/pre-step` 监听器追加一条统一的 `mstar-engine` catalog 消息，携带一条 delta 行，汇总信息只进 payload（见 § Engine-status catalog）。
- **侧栏面板**——挂载 `mstar view serve --embed=sidebar` 的薄 iframe 壳（见 § Web 客户端插件）。

### 强制语义

默认 warn-only：闸门违规记录日志并发出咨询事件（`mstar/status-gate`、`mstar/dispatch-gate`、`mstar/skill-lint`、seam 咨询），动作继续。`Enforcement: hard`——来自 iteration compass frontmatter、Assignment header、`.mstarc` `[config] enforcement` 或插件 Config——把违规升级为真实否决/拒绝。权限拒绝（`store.direct-write-refused`、`write.symlink-resolution-refused`、`write.tamper-lock`、`write.tamper-lock.manifest-invalid`、`write.verification-state-protected`）在两种模式下都拒绝。

## 闸门

### 状态 / 权限闸门

`fs/write-intent` + `fs/edit-intent` 监听器（以 `prepend` 注册，先于 dsh-fs-policy 执行）在解析出的 harness 根上调用 `evaluateHostWriteGate`。被阻止的决策以类型化 `StatusVetoError` 抛出，携带拒绝码与违规列表；非权限类内容违规在 hard 模式下当磁盘文档已非法时以 `mstar/status-gate` 咨询事件放行（`hard: true, repair: true` 修复逃生：内容盲的 intent seam 无法判断写入字节）。意外内部错误以 `degraded: true` 降级放行。

### 派发闸门

委派工具上的 `tools/pre-execute` 监听器解析 payload 的 Assignment 文本，在 header 区域运行 engine 单一派发闸门组合（`composeDispatchGate`——结构守卫、`validateAssignmentFields`、`antiRecursionPrecheck`、默认分支闸门、header-region enforcement），并叠加 dsh 侧 worktree L1/L2 检查与 lease 闸门。拒绝通道是 `PreToolDecision { kind: 'deny', reason }`（不调用 `next()` 直接返回）；warn 模式记录日志、发出 `mstar/dispatch-gate` 并委托。所有委派载体都受门禁：配置的 `dispatchTools`（默认 `subagent` / `subagent_fork`）与 Agent Teams 载体（`team_task_create`、`team_task_update`、`send_message`）。

### Lease 闸门

带已解析 plan id 的可写 Assignment 派发把 Assignment 的 worktree 路径与工作分支与已记录的行元数据比对；运行中缺失的 sdd 派发以 `lease.dispatch.plan-not-found` 拒绝，权威缺失或不可读产生 `lease.dispatch.unverifiable`（warn 下咨询，hard 下拒绝），不匹配拒绝 `lease.dispatch.worktree-mismatch` / `lease.dispatch.branch-mismatch`。非 sdd 派发跳过状态不是 `InProgress` 的行；只读派发跳过。

### 技能 lint 闸门

配置技能根下限定 `SKILL.md` 的 `fs/write-intent` 监听器对写入前磁盘文档运行 `lintFrontmatter` + `lintFiveQuestion`；违规在 warn 模式下咨询，在 hard 模式下为修复逃生咨询。

### Workflow / ralph 闸门

`tools/pre-execute` 分支对 `workflow` 与 `ralph` 工具调用执行门禁：`workflowGate`（`off` | `warn` | `ask` | `hard`）依次检查已记录可写范围（P-b）、`workflowNames` 白名单（P-a）与首次出现审批（P-c）。判定行（`ok` / `advisory` / `denied` / `ask`）记入文件原生 agent-flow 账本；畸形参数在所有模式下放行并告警一次。

## LLM fallbacks 集成

可选的 `dsh-llm-fallbacks` 插件提供基于角色的 subagent 配置（角色种子与采纳咨询）；角色身份投递本身走原生 subagent preset 通道。mstar 插件对 fallbacks 包零运行时、零类型引用；消费的服务面由 `src/gates/fallbacks-structural.ts` 的本地结构化类型镜像。

- **能力探测**——`fallbacksService(ctx)` 读取具名服务；`fallbacksMounted(ctx)` 是服务优先、loader 条目兜底的视图。状态：mounted、unmounted、disabled、HMR 窗口。
- **角色身份投递**——插件通过 cordis `internal/get` 瀑布拦截 `ctx.subagents` 服务读取，并在子会话组合前按 `rolePresets` 合并 `spec.request.agentPreset`。Assignment header 中的显式角色声明在合并前被规范化为标准 `execute_as: <role>` front matter 字段（`roleGate`）。
- **角色种子 + 采纳咨询**——fallbacks 已挂载时，插件声明 `mode: subagent` 的 mstar 角色种子（persona 来自 `harness-agents/` 镜像描述加必读指引行），并运行只告警的咨询扫描：缺失角色、persona 覆盖、空 persona、旧键与声明跳过。

## 服务、Host adapter 与技能挂载

`apply` 构造 `ctx.dshMstar`（组合/测试门面）与 `ctx.dshHostAdapter`（`host: 'dsh'`）。适配器与插件内闸门共用同一校验核心：`beforeStatusWrite(path, doc)`、`beforeDispatch(assignment)`、`beforeMerge(lease)`。

mstar 技能通过 dsh skill-filesystem 提供者以单一规范挂载（`providerName: 'mstar'`，`includeDefaultRoots: false`）。`bundledSkillDir` 默认指向包内 `harness-skills/` 镜像——完整仓库根 `skills/` 树，没有 `harness-skills-full/` 拆分；默认暴露全部内置技能（`full` 层级），`core` 层级为显式 opt-in。dsh 挂载不做 `--level` 过滤：`init --target dsh --level core` 只在 `init` 备注中记录选择。

## 命令

插件在 `ctx.commands` 上注册来自打包 `harness-commands/` 镜像的 mstar 命令（全集见 [`docs/commands.md`](../../docs/commands.md)）。每条注册读取命令的 `name`/`description`/`input` frontmatter；声明的 `input` 提示作为 `input.hint` 暴露，因此菜单选择会把 `/name ` 插入输入框并等待后续参数。

## Workflow 脚本

模型交给 dsh `workflow` 工具的三个代表只读扇出脚本位于 `workflows/`，是包相对的普通 JavaScript——不是 TypeScript，也没有 `export const meta` 语句。`scripts/dsh-workflow-files-contract.test.ts` 校验交付面：每个已发布正文可解析、`package.json` 会发布 `workflows` 目录、且 [`workflows/README.md`](workflows/README.md) 的 `meta` 身份与 `**File**` 锚点正好指向磁盘上的文件。

| 文件 | 用途 | 必需 `args` |
| --- | --- | --- |
| `workflows/mstar-audit-fanout.js` | 代码库审计：每个类别一个只读席位，按 8 席 subagent 池分批 | `repo`, `auditRef`, `recon`（可选 `categories`，缺省为全部九类） |
| `workflows/mstar-pr-seats.js` | PR 审查席位：2-3 个域席位加可选的跨域安全席位，只出 findings | `worktree`, `target`, `diffBase`, `auditRef`, `budgetLine`, `domains`（2–3 个标签）（另有 `security`, `diffFile`） |
| `workflows/mstar-review-single.js` | 单席 SDD task 审查者；审查者不占自己的席位 | `planId`, `taskId`, `reviewCwd`, `branch`, `briefPath`, `implementerReport`, `diffFile`, `diffBase`, `diffHead`, `globalConstraints` |

## 共享 MCP 连接（声明的 control root）

显式 opt-in 后，一条 profile 层 `mstar-mcp` 行即整个宿主的 MCP 通道（随发行 bundle patch 不含任何行）：插件不注册自己的 MCP 客户端，subagent 共享父会话已有的连接。

**工具配置：默认 `runtime` 与 `--profile full`。** opt-in 的 `mstar-mcp` 行以 `--trust-caller-session-id` 启动 `mcp` 且不传 `--profile`，因此服务 `runtime` 配置：六个家族工具（`mcp__mstar__mstar_status`、`mcp__mstar__mstar_run`、`mcp__mstar__mstar_planboard`、`mcp__mstar__mstar_verify`、`mcp__mstar__mstar_view`、`mcp__mstar__mstar_schema`）。维护类与非运行时家族（`issue`、`issue-sync`、`milestone`、`review`、`audit`、`artifact`、`pr`、`worktree`、`roles`、`host`、`harness`、`design-md`，以及 `lint` 与 `doctor`）仅在 `full` 配置发布；在该行的 `config.args` 加入 `--profile full` 即可发布。

**control root 必须声明，绝不推断。** 它从调用声明的 `harness` 字段解析；空根只适用于无根命令（`schema`、`harness.paths`、`host.*`、`doctor` 与只读校验器）；否则调用以 `mcp.control-root-unresolved` 拒绝，恢复路径是传入 control harness 目录。命令声明的根选择器在根未固定时都是必填。

**连接身份。** 共享连接自身不带身份；按调用的 `sessionId` 选择器只在以 `mstar mcp --trust-caller-session-id` 启动的连接上发布。未 opt-in 的连接对传入 id 以 `mcp.caller-identity-unavailable` 拒绝。

**叶席位守卫。** `packages/commands/src/coordinator-seat.ts` 是唯一席位规则，本宿主 `tools/pre-execute` 守卫镜像它。`SEAT_ACTIONS` 声明 `verify.resolve-memo`、`verify.unlock-tests`、`run.archive` 与 `view.decide`（`SEAT_FAMILIES` 为空），因此叶席位在执行这些动作时会被拒绝：CLI 以 `verify.leaf-seat-forbidden`、`run.leaf-seat-forbidden`、`view.leaf-seat-forbidden`，MCP `--seat leaf` 守卫以 `<command>.leaf-seat`，本宿主守卫以 `leaf-seat.coordinator-action`；未来声明在此的协调器专属命令也会自动跟随。

## Engine seam 映射

| Engine 模块 | dsh seam | 状态 |
|---|---|---|
| core（applyEnforcement、GateResult/Severity） | 横切否决/拒绝 | 已交付 |
| path（resolveHarnessDir） | harness 目录探测 + 运行时数据库 / 已退役文档目标匹配 | 已交付 |
| status（validateStatusWriteDoc、evaluateHostWriteGate） | `fs/write-intent` + `fs/edit-intent` 作用于已退役协调文档、tamper-lock 路径、权限数据库与受保护验证状态 | 已交付 |
| dispatch（composeDispatchGate、parseAssignmentFields） | 委派工具上的 `tools/pre-execute`；lease 与 worktree L1/L2 检查 | 已交付 |
| host（resolveSkillRoot、HostAdapter） | engine host 检测行 + 插件适配器（`host: 'dsh'`） | 已交付 |
| skill-authoring（lintFrontmatter、lintFiveQuestion） | skill-filesystem 根 + `SKILL.md` 上的 `fs/write-intent` | 已交付 |
| run/verify | `{RUNS_DIR}` 下的文件原生运行账本与 `{HARNESS_DIR}/evidence/` 下的验证证据 | 已交付 |
| design-md / audit / knowledge / roles | `fs/write-intent` seam | 已交付 |

## Engine-status catalog

咨询式 `agent/pre-step` 瀑布监听器在发射行时追加一条 `mstar-engine` catalog MessageSource——生产者自有 kind，恰好 `{ kind: 'mstar-engine', form: 'catalog' }`：模型可见的 `<mstar_engine_status>` 块是 payload 的投影，只渲染一条 delta 行，汇总信息（未结项、分支策略、计划行范围、知识摘要、compass 方向、agent-flow 账本）只留在 payload。发射按会话+工作区变更驱动：首次发射之后，仅当渲染行或面板相关 payload 变化时追加。未解析到 `{HARNESS_DIR}` 的工作区不发射行。

## Agent-flow 账本

宿主状态是文件原生的：会话绑定与状态发射位于 `{HARNESS_DIR}/evidence/dsh-state.json`；agent-flow 事件、已接受源身份、扫描边界与 workflow 行按运行存放在 `{RUNS_DIR}/<run-id>/agent-flow.jsonl` 与 `{RUNS_DIR}/<run-id>/dsh-scan-bounds.json`。写入是原子 tmp+rename 并带锁文件；读取 fail-soft，损坏文件降级而不会破坏闸门。派发与结算证据是咨询式的、try/catch 包裹：账本不可用从不阻断派发或结算。

- **记录点**——`DshHostAdapter.dispatchGate` 记录每个到达闸门的 Assignment 形态派发（`ok` / `advisory` / `denied`）；非 Assignment 文本保持静默。
- **记录身份**——已验证的原生 workflow 事件保留 `{sessionId, streamId, seq}` 与 `wfe1:<kind>:<sessionId>:<streamId>:<seq>`；实时工具调用行可携带 `wfc1:<sessionId>:<callId>:<kind>`。
- **派发 / 结算**——每个 Assignment 形态派发一行；结算在前台于 `tools/post-execute` 配对，后台按 `jobId` 经 jobs 注册表配对；`subagent-link` 行只记录观测到的子会话身份，不伪造完成。
- **Workflow 行**——`workflow-run`、`workflow-agent`、`workflow-run-end` 与 `workflow-verdict` 行来自已验证的 `tool-workflow/*` 事件与 workflow 闸门；面板窗口是有界读取投影。

## Web 客户端插件（workflow 面板）

本包为 dsh **web** profile 附带浏览器客户端半边，随 `mstar` bundle 行自动发现（`package.json` `dsh.client` + `exports["./client"]` → `dist/client.js`）。客户端注册右侧边栏 page tab 类型（`ctx.sidebarRightTabs.register`），其主体是围绕 `mstar view serve --embed=sidebar` 的薄 iframe 壳：壳通过宿主 `/api` 网关的 `mstar/viewMount` 请求挂载 URL（`{ sessionId, cwd, origin, theme, lang }`），宿主 `MstarViewMountGateway` 在服务端解析会话工作区、校验 `cwd` 与 `origin`，并启动或复用 loopback `startView` 监听器。就绪态渲染带宿主 theme 与 lang 查询参数的 `<iframe data-ms-embed="sidebar">`，并附一键整页链接（`?full=1`）；被拒绝时渲染显式恢复卡片，给出手动 `mstar view serve --embed=sidebar --frame-ancestors <dsh-origin> --lang <host-lang>` 提示。客户端 bundle 不含图库依赖，也不含 `import.meta`。

## 开发

在 `packages/dsh` 下：

```sh
bun test --coverage
bunx tsc --noEmit
bun run build
```

构建把 `src/` 打包进 `dist/`（engine 内联；`@deepseek-ai/*` 运行时 seam 外置），通过 `packages/dsh/scripts/build-client-bundle.ts` 构建 `dist/client.js`，并产出声明文件。`harness-skills/` 与 `harness-commands/` 由 `bundle-assets` 在构建时同步（已 gitignore）。

## 已知限制与延后项

- **开发期 seam 从 npm 注册表解析**——`@deepseek-ai/dsh-*` 是可选 peer；运行时 seam 导入在构建时外置。
- **反递归绑定是 root 会话身份**——`dispatchBinding` 声明发起派发的 root 会话角色；未授权的 `pm` → `mgr` 派发以 `dispatch.target.mgr-unauthorized` 拒绝。
- **Lease 闸门有意与 opencode 不同**——dsh lease 闸门是叠加项（`lease.dispatch.*` 码），对带已解析 plan id 的可写派发（sdd 或 `InProgress` 行）生效。
- **Engine 单版本固定**——`@mstar-harness/engine` 是精确 devDependency 并打进 `dist/`；`readHarnessVersion()` 读取 bundle 旁的 dsh 包清单。
- **状态闸门因 seam 设计而内容盲**——`fs/write-intent`/`fs/edit-intent` 瀑布只携带 `(target, actor)`，因此首次写坏合法受护文档的写入在两种模式下都通过；hard 模式对已非法文档按修复逃生放行（`hard: true, repair: true`）。权限数据库写入、tamper-lock 路径（含清单自保护与非法清单）以及受保护验证状态（仅 harness 根下的默认布局：`runs/<id>/ledger.json`、证据 manifest 与 `steering/*.md`；位于 harness 根之外的自定义 `runs_dir` 不在覆盖范围内）通过共享 `evaluateHostWriteGate` 无条件否决；tamper-lock 的恢复命令是 `mstar verify unlock-tests --paths <path> --reason "<why>"`。
- **闸门匹配跟随 `displayPath`**——报告工作区相对路径或远程/URI 目标的后端不会匹配，闸门对其不生效。
- **design-md seam 范围是全局 basename 匹配**——任何 `DESIGN.md` / `DESIGN.dark.md` 写入都会在 harness 外产生咨询；写入从不被阻止。
- **audit seam 需要已解析的 `{HARNESS_DIR}` 才能收紧范围**——无法解析 harness 目录时退回匹配 `reviews` 路径段。
- **内容盲技能 lint 盲区**——首次创建的内容不被 lint，合法→非法覆盖在监听路径上不被发现。
- **内置镜像在构建时同步**——未运行 `bundle-assets` 的检出不会挂载内置技能，也不会注册命令。
