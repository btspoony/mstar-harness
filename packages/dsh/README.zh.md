# @mstar-harness/dsh

[English](README.md) | 中文

![dsh](https://img.shields.io/badge/dsh-0.4.0--rc.1-4B32C3.svg)

让 [Morning Star](https://github.com/btspoony/mstar-harness) 成为一等公民的 dsh（DeepSeek Harness）宿主——一个 cordis 函数插件，将 mstar engine 进程内挂载，实现 engine `HostAdapter`（`host: 'dsh'`），守护已退役的协调文档写入及直接 `{HARNESS_DIR}/store.db` 写入，在 `Enforcement: hard` 开启时阻止被禁止的 subagent 派发，对挂载技能根下的 `SKILL.md` 写入执行技能撰写 lint，通过 dsh skill-filesystem 提供者挂载 mstar `skills/` 镜像（单一规范挂载），并向每个组合后的 agent 步骤追加一条持久化的 `mstar-engine` catalog 行（持久化日志的读取方也接受旧标识 `mstar-engine-status`）。随 dsh Loader 应用启动；一切均通过 seam 的拒绝/咨询通道行使职责，从不改动工具本身。

本插件的运行时要求来自 dsh 宿主：宿主提供的运行时必须提供 mstar store 所需的原生 `node:sqlite` 模块（store 闸门强制的是这项能力）。Bun 宿主不做版本闸门 —— workspace 各 manifest 里的 `engines.bun` 只是开发工具链声明 —— store 的 Node 版本下限只作用于 Node 入口。本包不额外要求 Node。

## Usage

dsh 应用如何使用本插件——安装路径、配置、挂载时发生什么、强制执行语义。

### Install paths

本包以 workspace 包形式发布（`workspaces: ["packages/*"]`），构建时把 engine 打进 `dist/`（`bun run build`；dist 已被 gitignore）。安装途径是 **profile bundle**，装进现成的 `web` profile（`dsh --profile web`——开箱即用的 web 应用 profile，即 `dsh web`），经 `dsh.bundle.patch` 清单——一个叠在 dsh-base 默认层之上的补丁层。默认安装暴露 0 个 MCP tools：该补丁不挂载 MCP 服务器行。用 `mstar init --target dsh --with-mcp`（可选 `--mcp-profile runtime|full`）显式 opt-in，会在 profile 层写入**一行**宿主中立的 `mstar-mcp` 连接；服务端不接受根目录启动参数（`mstar mcp --harness` 已退役）：需要 harness 根的调用通过工具的 `harness` 选择器字段传入绝对路径 `<main worktree>/.mstar`（`sdd.workspace` 用 `controlRoot`）。除非在行的 `args` 中加入 `--profile full`，该行沿用默认的 `runtime` MCP 工具配置（挂载契约见 [`bundle/README.md`](bundle/README.md)）。

**一条命令的 CLI 入口（推荐）**——`npx @mstar-harness/cli init --target dsh` 一次性装齐全量能力：它按序运行下面两条 `dsh plugin --profile web add` 安装（先 mstar bundle，再 `dsh-llm-fallbacks`），并可用 `npx @mstar-harness/cli doctor --target dsh` 逐行报告 `uninstalled` / `disabled` / `mounted` / `drifted`（`drifted` = fallbacks 行的安装版本不等于 pin；`init --target dsh` 会按 pin 重新 add，在此之前 `doctor` 以非零退出）。它编排的仍是同一条双命令安装；`--no-fallbacks` 跳过第二行（连带跳过 seeded 角色——见下文「零配置获得什么」）。

**（a）registry 安装（发布形态）**——npm 包自带构建好的 `dist/`（安装时无需构建）：

```sh
dsh plugin --profile web add @mstar-harness/dsh
```

**（b）local checkout 安装（开发）**——包检出本身，用于迭代插件：

```sh
cd <repo>/packages/dsh
dsh plugin --profile web add .
```

`dsh plugin --profile <name> add <spec>` 首次使用时初始化 profile（`web` 从出厂模板起步：`@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-web-app`），把 `<spec>` 转发给 profile 目录中的 pnpm，并按已安装状态对账 `dsh.profile.bundles` 层列表：任何 package.json 声明 `dsh.bundle` 的依赖都会加入层栈。相对 spec（`.`、`file:`/`link:`）锚定调用目录，因此 `add .` 须在包检出目录内执行；pnpm 须在 PATH 上。local checkout 需要先执行过 `bun run build`（本包**不使用** `prepare` 脚本——monorepo 与 cli/opencode 一致，显式构建各包）。细节、层位置与出厂默认见 [`bundle/README.md`](bundle/README.md)——registry 与 local checkout 形态均走同一 pnpm + reconcile 机制。`cordis` 与 `@deepseek-ai/dsh-*` 各 seam 均为 peerDependencies——由组合后的 dsh 应用提供。

**（c）可选能力：`dsh-llm-fallbacks`（第二条命令）**——基于角色的 subagent 配置能力（见 LLM fallbacks integration）是**独立的插件行**，须以单独命令安装：

```sh
dsh plugin --profile web add dsh-llm-fallbacks
```

**双命令安装即契约**——把 `dsh-llm-fallbacks` 行折叠进本 bundle 的补丁**明确否决**（roadmap §8.3 F4）：loader 没有 insert-if-absent 语义，因此同 `id` 插入是 `duplicate loader entry id` 启动失败（整个 dsh 会话无法启动）；异 `id` 插入则插件被挂载两次——对同时直接安装该包的人，会出现两次 `apply()` 与分裂的 fallback 状态（各自独立的 state store、双份监听器、配置覆盖抽签）。层序为 reconcile 追加序：`dsh-llm-fallbacks` 落在 **`dsh-base`/`llm-retry` 之后**（其硬性排序要求）并位于 mstar 行之后。单命令多激活是上游功能缺口（reconcile 去重或 insert-if-absent 补丁语义），本仓库无法实施。

**零配置获得什么**——两条行都装上后（经 CLI 入口或上面两条命令），mstar 插件在 boot 时把 `mode: subagent` 的 mstar 角色种子（从打包的 `harness-agents/` 镜像的 12 个叶子子代理 shell 派生）声明进 fallbacks taxonomy：每个 seeded 角色的 persona 默认取其镜像 `description` 外加一行强制角色加载引导；seeded 状态保持可 revert（`fallbacks/revert-seed` 网关 / settings 回滚按钮）；运行时 advisory 报告缺失 id 与 persona 覆盖。该 seeds 机制即 B4——installed-deployment e2e（`tests/install-e2e.spec.ts`）本轮把验证闭环：真实 `init --target dsh` 安装进临时 `DSH_HOME`、从安装产物 boot，断言每个派生 id 都出现在 effective taxonomy 且 persona 非空。不含模型路由、不含 automatch 派发、不含 dsh-tui。

**被派发子代理的角色身份需要部署方的一处声明。** dsh 通过**选择** agent preset 交付子代理身份，因此角色匹配的派发会选择 `rolePresets` 为该角色映射的 preset。请为每个角色声明一份完整 preset（`@deepseek-ai/dsh-agent-preset` 行，其 plugins 挂载 `@deepseek-ai/dsh-persona` 并携带该角色的 persona 文本——persona、工具与技能都在该组合内），并把其 id 列进插件的 `rolePresets`。未映射的角色保持委派方的组合——不会有任何故障，只是子代理不携带角色身份。详见下文《角色身份交付》。

> **fresh publish 年龄窗口提示**：pnpm 的 `minimumReleaseAge` 门禁可能让 `dsh plugin add <spec>` 的 range 解析在全新发布后约 24h 内选中旧版本（不含 seeds surface）——窗口过后重跑 `npx @mstar-harness/cli init --target dsh`（或显式 pin 版本）即可收敛到最新 surface。

### Headless profile（一次性运行）

本插件并非 web 专属：它同样可以挂载进 dsh **headless** profile（`dsh --profile headless "<task>"`——一次性、无 GUI/无端口模式）。安装路径完全一致，一条命令：

```sh
dsh plugin --profile headless add @mstar-harness/dsh
```

出厂 headless 模板在首次使用时自动初始化（`@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-headless`），reconcile 步骤把 mstar 行追加进 bundle 层栈（`dsh-base → dsh-headless → @mstar-harness/dsh`）。插件的所有能力都落在 headless 继承的 `dsh-base` seam 上——status/dispatch/lease/worktree 闸门、技能挂载、engine-status catalog、harness-rules system-prompt 注入、两个原生工具——因此在一次性运行中 harness 完整生效。**必须从仓库工作目录启动**（runner 写入 `meta.cwd = process.cwd()`，按工作区的 harness 目录探测从这里开始）。浏览器客户端半体仅属于 web profile，headless 下自然不加载。

**Headless 使用注意事项**（已在已发布的 dsh 版本上验证）：

- **一次性 turn 模型**——runner 把任务作为一条 user message 提交，agent 转入 idle（`whenIdle()`）后即退出；它**不会**等待 `run_in_background` 子任务。前台 subagent 派发可用（创建子会话、结果回到父会话）；后台扇出并行在进程内不会完成——要么前台派发席位（串行墙钟时间），要么让 agent 在结束 turn **之前**用 `tool-subagent-control` 收集完后台结果。
- **无交互通道**——没有可用应答者时，`ask_user_question` 与审批提示会 fail-closed。无人值守运行应保留受限权限预设（`workspace-write` 搭配 approval `ask`，或使用 `read-only` 进行只读检查），并在开始工作前核实会话实际生效的权限。仅执行该边界内已允许的操作；若某项操作需要审批，停止该操作并通过 web profile 获取审批。不要通过解除沙箱限制来绕过缺失的审批通道。交互式 Prepare 流程（grill-me）属于 web profile。
- **默认模型解析**——headless 不组合 fallbacks 行，因此 settings 里 `agent-default-model` 钉在 `FallbacksChain` 会以 `NO_ADAPTER` 失败（web profile 的产物）。把默认模型指向真实 provider，或同样把 `dsh-llm-fallbacks` 装进 headless profile（注意：该已发布 dsh 版本上，fallbacks 的 settings 集成早于 `SettingsProvider.installSection` API，虚拟适配器不会注册——随更新的 dsh 版本解决）。

### Configuration

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `harnessDir` | `string` | 固定的 engine 根 `<git main worktree root>/.mstar` | 仅作匹配断言：不同值即拒绝。`harness_dir` 与 `MSTAR_HARNESS_DIR` 已退役；legacy `.agents/` / `.plans/` / `plans/` 候选永不被采纳，仓库只有这些目录时按 scaffold/init 恢复拒绝。 |
| `enforcement` | `'hard' \| 'soft'` | compass，否则仅告警 | 按部署覆盖。优先级：Config 优先；否则取 Assignment 自身的 `enforcement: hard` frontmatter 标记（仅派发闸门）；否则取仓库 `.mstarc` `[config] enforcement`；否则取迭代 compass frontmatter；否则仅告警。Config / `.mstarc` `soft` 是仅有的本地回滚——Assignment 级 `soft` 不能覆盖 hard compass。 |
| `dispatchTools` | `string[]` | `['subagent', 'subagent_fork']` | 派发闸门匹配的委派工具名——dsh preset 的**两个**委派工具：`subagent` 及其 fork 兄弟 `subagent_fork`（两者都携带 Assignment 形态的 `{ description, prompt }` 参数；`toolName` 配置可重命名实例）。 |
| `dispatchBinding` | `string` | 未设置——caller 从**调用方会话**推导 | 派发方 agent 自身的 harness 角色（反递归 caller）——**根会话身份**（含下面一处窄 `mgr` 子会话例外）。Assignment 的 `Execute as` 等于该 caller 即自我递归（`dispatch.anti-recursion.self-type`）。在**根会话**（`session.header.parentSession` 不存在——本 harness 中的协调 agent）上，显式值（profile patch 或配置页）原样生效，显式置空（`''`）fail-closed，未设置则读取 `MSTAR_SESSION_IDENTITY`（当其为 Layer 0 或派发 caller 身份 `orche`/`mgr`/`pm`/`drt`/`pm+orche` 时；`pm+orche` 仅作派发身份，**非** wire actor——wire actor 仍为 `pm\|mgr\|orche`），否则读作协调者席位 `pm`（身份读取，绝不凭空编造）。未授权的 `pm` → `mgr` 派发以 `dispatch.target.mgr-unauthorized` 拒绝，并提供两个恢复出口：在无独立 `orche` 会话时声明 `pm+orche`，或从 `orche` 启动 `mgr`。在经授权的直属 `mgr` 子会话（`origin: 'subagent'`、`delegationDepth: 1`、宿主盖章的 `agentPreset` 匹配 `config.rolePresets.mgr`，未配置时匹配 `'mgr'`）上，caller 解析为 `MGR_CHILD_DISPATCH_BINDING`（`'mgr'`），忽略 `dispatchBinding`，使 `mgr` 无法递归派发 `mgr`。leaf/`drt` caller 与其余所有**子会话**——或闸门读不到会话的路径（无 exec 的宿主 `beforeDispatch` 钩子）——**永不继承**它，并在**所有 enforcement 模式**下于 Assignment shape 校验**之前终局拒绝**（`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`）。可在 dsh 插件配置页实时编辑（与 `roleGate` 同一条 volatile 通道）。 |
| `roleMap` | `Record<string, string>` | 未设置 | mstar 角色 id（`Execute as`）→ dsh-llm-fallbacks 角色 id。**仅**作日志与未来规则驱动互操作的分类桥——角色-preset 通道按设计不使用（见 LLM fallbacks 集成）。 |
| `rolePresets` | `Record<string, string>` | 未设置 | mstar 角色 id（`Execute as`）→ **部署方声明的 agent preset id**；角色-preset 通道的唯一载荷来源。角色匹配的 start 会在激活请求上选择该 preset（`SubagentStartRequest.agentPreset`），由 dsh 把它作为子代理的整份组合挂载（persona 经 `@deepseek-ai/dsh-persona`、工具与技能），并在 resume 时重放该选择。部署方需为每个角色声明一份**完整** preset——preset 是整份组合，绝不是只改 persona 的补丁。合并次序：请求自身已携带 `agentPreset`（委派工具配置的默认值，或模型自己的 `agent_preset` 选择）时**原样生效**；否则从 Assignment 头部读取角色，未映射的角色静默跳过。空/纯空白 id 会在插件挂载时被 Config 校验拒绝。当提供者不支持独立选择（`capabilities.agentPreset` 为 false，或该提供者继承父会话）或组合未挂载 `agentPresets` registry（web 与 headless bundle 挂载 `@deepseek-ai/dsh-agent-preset-registry`；base 与 SDK bundle 不挂载）时，通道跳过选择（恰一条 contained debug 日志，start 不受影响）。配置的 id 每次 apply 校验一次——未声明的 id 会得到一条 warning，而不是等到子代理启动失败才暴露。 |
| `roleGate` | `'off' \| 'warn' \| 'hard'` | `'hard'` | 子代理启动缝隙处的派发角色归一化（见《角色身份交付》）。显式声明——`Execute as:` / `Act as:` / `Role:` 字段行，或反引号/加粗的已声明角色 id，两者都只在 **Assignment 头部**内读取——会在 preset 合并前被改写为规范的 `Execute as: <role>` 头，使两个角色消费方都能绑定。`hard` 拒绝**完全没有**可靠角色声明的启动，也拒绝点名两个及以上**不同**角色的启动（消息点名真实原因与这些 id、确切修复以及逃生口）；同时拒绝字段存在但值不可用（为空或不是小写角色 id——消息点名原始值与合法形状）以及只存在于围栏代码块中的规范声明（头部读取不识别围栏，缝隙仍会绑定该引用）；`warn` 每次 apply 只记一条咨询并照常启动；`off` **只**跳过拒绝——单一显式声明仍会被归一化。豁免按子代理**实际**启动目录判定（绝对 `cwd` 原样；相对 `cwd` 相对父目录**当前**目录解析；缺省 `cwd` 继承该目录——父目录取运行时自身解析所用的 working-directory 投影，而非不可变的 `header.cwd`）：解析不到 `{HARNESS_DIR}` 的目录静默直通；已声明可用角色、携带 `agentPreset` 的请求以及未知提供者同样直通。这是插件**两个**可实时编辑的设置字段之一（`roleGate` 与 `dispatchBinding`）：在 dsh 插件配置页保存不同模式会写入 profile patch，并在**下一次**子代理启动时生效（无需重载）；表中其他字段都在 apply 时读一次，需要重载。 |
| `skillRoots` | `string[]` | 未设置（不注册自定义根） | 向 dsh skill-filesystem 提供者注册的额外技能根（`customSkillDirs` 语义——先于用户根扫描）。开发期：镜像 `<repo-root>/skills` 的绝对路径。 |
| `bundledSkillDir` | `string` | 打包的 `harness-skills/` 镜像（包相对路径） | 向 dsh skill-filesystem 提供者注册的打包技能根（`bundledSkillDir` 语义——最后扫描、受信任）。默认取包内自带的 `harness-skills/` 镜像（`bundle-assets` 同步；gitignore）——包相对路径，**非** cwd 锚定。显式值优先。 |
| `catalogTtlMs` | `number` | `60000` | pre-step catalog 缓存刷新间隔（毫秒）：按工作区缓存的统一 `mstar-engine` 行（迭代闸门 + 工作区摘要）多久重读一次 store.db 执行权威 / compass / 知识索引。刷新间隔之间热路径只是时间戳比较 + Map 命中；会话中 plan/compass/residual 的变化会在一个间隔内落地。 |
| `workflowGate` | `'off' \| 'warn' \| 'ask' \| 'hard'` | `'warn'` | workflow/ralph 闸门模式（见 Gates → Workflow / ralph gate）。`off` = 直通且不产生 verdict 行；`warn` = 仅咨询；`ask` = 首见名字走审批瀑布（P-c）；`hard` = 策略违规在任何子进程启动前否决。默认 `warn` 不改任何 hard 行为——除非部署显式选入 `ask`/`hard`，闸门仅咨询。 |
| `workflowNames` | `string[]` | 未设置 | workflow 名字白名单（P-a）：被闸门视为 KNOWN 的 `meta.name` 值。为空或缺省 ⇒ **每个**名字都 unknown（有文档——闸门**绝不**因缺省而"全放行"）。ralph 调用不携带 `meta.name`——P-a 对其永不适用。mstar 只读扇出路径推荐值：`['mstar-audit-fanout', 'mstar-pr-seats', 'mstar-review-single']`。 |

**推荐的 operator 覆盖层。** 上表三个推荐 `workflowNames` 覆盖 mstar 只读扇出路径（大型仓库 `/amazing-audit`、`/amazing-pr-review deep`、单席 SDD task review）；写入它们是 profile 层的操作者覆盖，绝非 mstar 默认。出厂空列表下每个名字都是 *unknown*，在默认 `workflowGate: 'warn'` 下这只是运行会存活的一条 `workflow.name.unknown` 咨询。生产部署若还要否决 unknown 名字，可设置 `workflowGate: 'hard'`；出厂默认仍为 `'warn'`。

`bundledSkillDir` 默认取包内自带的 `harness-skills/` 镜像（见 Skills mount）——显式 Config 值仍然优先。相对覆盖仍是 **cwd 锚定**（skill-filesystem 以 `join()` 语义相对 dsh **进程 cwd** 解析），因此覆盖默认的部署应在 **profile 层传绝对路径**（见 `bundle/README.md`）。

### 组合后的行集合

profile bundle 组合出以下行——注册表行来自 `@deepseek-ai/dsh-base` 层，本 bundle 的补丁在其上插入 `mstar` 行并携带中性默认（即全应用 e2e fixture 启动的行集合）：

```yaml
- name: '@deepseek-ai/dsh-skill'   # skill 注册表（ctx.skills）——dsh-base 行
- name: '@deepseek-ai/dsh-tools'   # tool 注册表（ctx.tools）——dsh-base 行
- name: '@deepseek-ai/dsh-commands' # command 注册表（ctx.commands）——dsh-base 行
- name: '@mstar-harness/dsh'       # 本 bundle 补丁插入（config: {}——插件默认生效）
```

注册表行先于插件挂载，使 mstar 各闸门、seam 工具与 bundled 命令注册时 `ctx.skills` / `ctx.tools` / `ctx.commands` 已存在。

### What the plugin does when mounted

- **状态闸门**——`fs/write-intent` + `fs/edit-intent` 监听器针对实时 `store.db` 执行权威，守护已退役的文件时代协调文档路径与直接 `{HARNESS_DIR}/store.db`（`-wal`/`-shm`）写入（无实时文件时代回退）。
- **派发闸门**——`tools/pre-execute` 监听器作用于委派工具，通过 engine 的单一 `composeDispatchGate` 组合（字段闸门、反递归预检、默认分支闸门——与 opencode/omp/CLI 对齐，违规码按构造即相同）校验 subagent Assignment 文本，外加 dsh 租约闸门与 worktree L1/L2 检查。
- **技能撰写 lint**——已配置技能根下的 `SKILL.md` 写入运行 engine 技能撰写 lint（`lintFrontmatter` + `lintFiveQuestion`）。
- **seam lint**——harness 下 `DESIGN.md` / 评审报告（`{REVIEW_DIR}` = `{HARNESS_DIR}/reviews/`）/ 知识文档 / roles 目录的写入运行各自的 artifact 级 engine lint。
- **模型可见工具**——`ctx.tools` 上恰好注册**两个**工具，且只覆盖 MCP 面做不到的事：**`mstar_plan_bind`**（持久槽生产者——dsh 本地 `executionBinding` 槽及其采纳收据的唯一写入者）与 **`mstar_execution_clear`**（不存在共享的 `execution.clear` 命令）。其余运行时能力走 MCP 路线：每个已发布的命令家族对应一个折叠工具，带 `action` 参数。随发行的 `mstar-mcp` 行使用默认 `runtime` MCP 配置，只发布五个家族工具（`mstar_status`、`mstar_plan`、`mstar_verify`、`mstar_view`、`mstar_schema`）。其他家族（例如 `mstar_sdd` 或 `mstar_workflow`）只有在该行的 `args` 加入 `--profile full` 后才发布（见 § Native command surface）。CLI 专属命令（`store.*`、`view.decide`、`skill-draft.*`）从不经 MCP 执行（两种配置均不发布 mstar_store 工具，已发布家族工具上的 CLI 专属 action 会以自身 shell 命令具名拒绝）。成员规则与各工具的独有贡献见 § Native command surface。
- **bundled 命令**——向 `ctx.commands` 注册出厂 mstar 命令，例如 `/amazing-audit`、`/amazing-wish`、`/codebase-comment-cleanup`、`/codebase-skills-improve`（完整列表见 [`docs/commands.md`](../../docs/commands.md)；来自打包的 `harness-commands/` 镜像；每条声明 frontmatter `input` hint，使 web 客户端 claim `/name ` 并等待用户后续输入而非立即执行；handler 把命令正文 + 用户输入 steer 进接收 agent）。
- **原生执行绑定路径**——持久执行绑定由成功的原生 `mstar_plan_bind`（两个 bind 臂，均在引擎只读 C1 session resume 成功之后）自动采纳，并按需用 `mstar_execution_clear` 工具清除：身份来自 `exec.agent.id`（无参数、无模型可选面），清除会保留本会话自己的用户选择与排除下限，未绑定会话或不可读的 binding 记录会得到命名拒绝及其恢复路径，而不是静默写入。这条路径上没有任何斜杠命令——操作者绑定或清除执行会话，用的就是这两个原生工具。
- **pre-step catalog 行**——一个咨询式 `agent/pre-step` 监听器追加**一条**统一的 `mstar-engine` catalog 消息，只携带**一条 delta 行**（`workflow` / 非 Done `plans` / `branch` 锚点 / 解析到 steering compass 时的相位 `gate` 判定），选中项带警告时再附 `workflow warning` 披露行。residuals 汇总、branch policy、spec 集成锚点、row scope、知识摘要、compass 方向与 agent-flow ledger 均为 payload-only（面板 + engine 权威）——见 § Engine-status catalog。发射按会话+工作区变更驱动——首次发射之后，仅当渲染出的行或面板相关 payload 变化时才追加；turn 开始本身从不触发，未解析到 `{HARNESS_DIR}` 的工作区不会组合该行。其背后的构建共享同一份内存 TTL 缓存（`catalogTtlMs`，默认 60 秒）；每会话最新发射持久化到 control 根的 `store.db`（`dsh_status_emissions`），而非文件缓存。

### Enforcement semantics

默认仅告警：闸门违规记录日志并发出咨询事件（`mstar/status-gate`、`mstar/dispatch-gate`、`mstar/skill-lint` 及各 seam 咨询），动作照常继续。`Enforcement: hard`——来自迭代 compass frontmatter、Assignment 头字段、仓库 `.mstarc` `[config] enforcement` 或插件 Config（`enforcement: hard`）——把违规升级为经 cordis 拒绝通道的**真实否决/拒绝**：subagent 派发在**不调用** `next()` 的情况下返回 `PreToolDecision { kind: 'deny', reason }`；状态/技能 lint 写入因 intent 瀑布链内容盲而从不硬否决——对**已非法**的文档按**修复逃生**放行（`hard: true, repair: true` 咨询），让修复性写入能落地。Config / `.mstarc` `soft` 是本地回滚；hard 闸门绝非全局默认。

## Gates

### Status gate

`fs/write-intent` + `fs/edit-intent` 监听器（以 `prepend` 注册，确保先于 dsh-fs-policy 执行）针对实时 `store.db` 执行权威，守护已退役的文件时代协调文档路径与直接 `{HARNESS_DIR}/store.db`（`-wal`/`-shm`）写入。闸门**从不抛出**：每次决策都以 `mstar/status-gate` 咨询事件呈现，并通过 `next()` 委托 intent 瀑布链。告警模式（默认）在有违规时记录日志并发出事件。hard 模式对**已非法**的文档按**修复逃生（repair escape）**放行（error 级日志 + `hard: true, repair: true` 咨询）——intent 瀑布链不携带写入内容，若对非法文档硬否决，反而会卡死修复性写入本身。意外内部错误在两种模式下都降级为放行并发出 `degraded: true` 咨询（错误隔离包络）；首次破坏文档的写入本身无法在此 seam 上被否决（见 Known Limitations）。

有一类拒绝**不是**修复逃生：当 findings-cleanup 判定因 issue 权威缺失（`store.not-initialized`）、staged（`store.not-active`）、损坏、低于 floor 或忙而读不到时，hard 模式下写入被否决（`status.veto` / `findings.cleanup-authority-unavailable`）——该否决基于权威不可读而非文档内容，故任何内容都修复不了它，恢复手段是 store 命令（`mstar store init|upgrade`）。文件时代项目注册表为已退役历史，永不作为实时查询面。

### Dispatch gate

`tools/pre-execute` 监听器作用于委派工具：解析载荷中的 Assignment 文本，在头区域上运行 engine 的**单一**派发闸门组合（`composeDispatchGate`——形状守卫、`validateAssignmentFields`、`antiRecursionPrecheck`、默认分支闸门、头区域强制执行；opencode/omp/CLI 绑定使用同一组合，违规码按构造即相同），外加 dsh 侧 worktree L1/L2 检查与租约闸门。拒绝通道为**不调用** `next()` 而返回 `PreToolDecision { kind: 'deny', reason }`；告警模式记录日志、发出 `mstar/dispatch-gate` 并委托。非 Assignment 提示与非委派工具保持惰性。两种模式下 engine 故障都降级为放行，且降级**可观测**：catch 路径发出 `degraded: true` 的插件自有咨询 + error 日志，使 hard 部署能察觉控制失效而非静默放行。以 `prepend` 注册，防止更早挂载的决策监听器把本闸门短路在不可达处。

**每个委派载体都被把关**：已配置的 `dispatchTools`（默认 `subagent` / `subagent_fork`）**以及** Agent Teams 载体——`team_task_create`、`team_task_update`、`send_message`。持久 teammate 由 `subagent` / `subagent_fork` 本身创建（经 subagent catalog 命名的可续接子代理），因此创建调用按普通 subagent 派发把关。

### Lease gate

在 opencode 字段之上：声明 Execution mode: sdd 或行处于 InProgress 的可写 Assignment 派发，将 Worktree path/Working branch 与权威行 metadata.worktree_path/metadata.working_branch 比对，不读取 holder 或逐行 lease。缺少登记 scope 产生 lease.dispatch.unverifiable（可写派发前 STOP）。权威/status/snapshot/row 缺失或不可读仍产生 lease.dispatch.unverifiable 或 lease.dispatch.unreadable；warn 咨询，hard 拒绝。Worktree/branch 不匹配保留 lease.dispatch.worktree-mismatch/branch-mismatch；holder-mismatch 已删除。只读角色跳过；其他非 SDD/非 InProgress 派发保持降级放行。读取限定 assignmentHeaderRegion。

### Skill lint gate

作用于已配置技能根下 `SKILL.md` 文件的 `fs/write-intent` 监听器，对写入前的磁盘文档运行 engine 技能撰写 lint（`lintFrontmatter` + `lintFiveQuestion`——与 CLI `mstar lint --type skill` 组合一致）。该槽位**内容盲**（intent 瀑布链只携带 `(target, actor)`）：文件缺失 = 首次创建 = 放行；磁盘文档干净 = 静默放行；告警模式下有违规 = 咨询 + 委托；hard 模式下有违规 = **修复逃生**——文档**已经**非法，本次写入可能就是修复本身（error 级日志 + `hard: true, repair: true` 咨询，携带强制执行后的 `hardBlocked` 判定）。强制执行解析方式与其他闸门相同（Config 覆盖优先，否则取迭代 compass，否则仅告警）。闸门从不抛出；读取失败与意外错误降级为放行并发出 `degraded: true` 咨询。类型化 hard 否决（`SkillLintVetoError`，码 `skill-lint.veto`）位于传入文档分支（`lintSkillWrite`）——当前接线见 Known Limitations。

### Workflow / ralph gate

`tools/pre-execute` 的一个分支（位于 subagent prompt 分支**之前**）把关 **`workflow`** 与 **`ralph`** 工具调用——这是剩余的不携带 Assignment 文本、模型可达的扇出路径。它匹配**固定**工具名（`workflow` / `ralph`）；重命名后的 `workflow` 实例不在范围（名字守卫是固定默认）。非 workflow 工具不受影响——subagent 分支照旧拥有它们，语义不变。

WorkflowGate 的 off/warn/ask/hard 四级模式仍独立于 Enforcement。P-b 先检查登记的可写 scope，再检查 P-a 名字与 P-c 首见审批；不再逐行 holder 准入。

| 策略 | `off` | `warn`（默认） | `ask` | `hard` |
| --- | --- | --- | --- | --- |
| **P-b**：InProgress 行缺少 metadata.worktree_path/metadata.working_branch | allow（off） | warn/咨询，workflow.lease.uncovered | warn/咨询；ask 仅服务名字 | 子进程前 deny，workflow.lease.uncovered，点名该行 |
| **P-a**：workflow 名字 ∈ `workflowNames`（非空列表） | allow（短路） | allow——无咨询（P-a 在任何模式下都放行） | allow——无 ask | allow |
| **P-a**：workflow 名字 unknown（空/缺省列表 ⇒ **每个**名字都 unknown） | allow（短路） | **warn**——放行 + 咨询（`workflow.name.unknown`）+ 一条 warn | **ask**（首见）→ `{kind:'ask'}`；之后复用缓存决策（allow/deny）——已解析名字**绝不**再 ask | **deny**——在任何子进程启动前否决（`workflow.name.unknown`），reason 点名该名字 |
| **ralph**（无 `meta.name`——无白名单身份） | allow（短路） | allow——P-a/P-c 永不适用 | allow——P-a/P-c 永不适用 | allow——P-a/P-c 永不适用；P-b 仍适用（uncovered 时 deny） |

**默认 `warn` 的理由。** 默认 `warn` 使闸门**绝不**让部署意外吃硬阻断：除非操作者显式选入 `ask`（人工 ask 通道）或 `hard`（否决），闸门仅咨询。`workflowNames` 空/缺省使每个名字都 unknown——闸门**绝不**因缺省而"全放行"，但默认模式把这一点变成咨询而非阻断。

**与 `Enforcement: hard` 的交互。** workflow 闸门的模式是它**自己**的 Config 旋钮——跨切面的 `Enforcement: hard` 解析（compass / Assignment 头字段 / Config `enforcement`）**不会**升级 `workflowGate`。hard-enforcement 部署仍按已配置模式运行 workflow 闸门（默认 `warn` = 仅咨询），除非同时设置 `workflowGate: 'ask'` 或 `'hard'`；反之 `workflowGate: 'hard'` 与跨切面解析无关地否决。二者不可混淆：workflow 闸门**只在部署把模式选入**时才关闭 "Enforcement: hard 下的未把关扇出" 缺口。

**Fail-open 边缘（有文档，绝不崩溃合规调用）。**（1）畸形参数——`workflow` 调用缺少非空字符串 `meta.name`（控制字符归一化之后），或 `ralph` 调用缺少字符串 `objective` → 在**每个**模式下（hard 亦然）直通 + 一条 warn，且**无** verdict 行（未产生策略判定）。只含控制字符的名字归一化为空 → 视为畸形。（2）执行权威不可读——经含容解析器路径的 P-b store 读取抛出 → 仅本次调用的 P-b 降级 + 一条 warn；P-a/P-c（基于名字，无 store 依赖）照常运行。闸门**从不抛出**：每次读取都是结构化的。

**Verdict 账本行。** 每个被把关的调用都在 agent-flow 账本记录**一条**持久化 `workflow-verdict` 行（P2 账本 plan 的记录路径，完全含容——账本写入失败绝不波及闸门）：`tool`（`workflow` \| `ralph`）、`workflow`（归一化后的 `meta.name`）或 `objective`、`mode`（绝不为 `off`——off 在策略前短路）、判定词汇 **`ok` / `advisory` / `denied` / `ask`**（`ask` 判定是本次扩展：首见 ask 本身也是被把关的调用，其行携带 `ask` 直到审批瀑布解析——"每次被把关的调用一行"）。违规码来自判定、绝不猜测：`workflow.name.unknown`（P-a）vs `workflow.lease.uncovered`（P-b）。fail-open 路径（畸形参数 / 状态不可读）不记录；未解析出 harness 目录的调用跳过该行（与派发记录路径相同的静默 no-op）。

**P-c 答案观测 seam。** 闸门无法观测 ask 结果——工具注册表的 `serviceAsk` 在内部消费审批结果。**run-start 观测就是答案 seam**：被 ALLOW 的 ask 执行调用 → 持久化 `tool-workflow/run-start` 会话事件落入父会话日志 → workflow-ledger 消费者记录 W-B2 `workflow-run` 行**并**把 `allow` 按运行名缓存进 apply 作用域的 `WorkflowAskCache`。被 DENY 的答案不产生运行 → 无观测 → `ask` 模式下下一次同名调用**重新 ask**（fail-closed——无授权证据，绝不发明 allow）。缓存键在两个 seam 都是**归一化**（剥离 ASCII 控制字符）**不截断**的名字——闸门合成 `meta.name` 与观测记录 `runName` 都走同一个 `normalizeWorkflowName`，因此含控制字符的名字（`au\u0000dit`）永远无法卡死缓存（ask 一次、同一键观测），>1024 字符的名字仍以完整名字为键（账本行的展示名字单独截断；身份轴从不截断）。缓存是 apply 作用域的——新 apply（HMR 重载）从空开始，因此未解析的首见名字每次调用都会重新 ask，直到一次观测（或显式 `record()`）落地。缓存记录抛错时观测降级为一条 warn——账本行已追加，运行不受影响。

**P-b 抢占：** InProgress 行缺少登记 source scope 优先于名字策略，对 ralph 同样适用。在可写派发前通过普通 prepare 配置实际 source 事实，不逐行恢复或 claim lease。Warn/ask 仍仅咨询，hard 否决。

### Execution read route

engine 自己的路线（`resolveExecutionReadRoute`）决定由哪个权威作答，没有任何工具参数或配置键能选中一个。control harness 的执行权威为 ACTIVE 时，各闸门以显式身份从 **DB 权威**取它们所针对的生命周期——绝不做 newest/only 猜测，绝不回退到退役的 `status.json` / snapshot 字节——对退役协调文档的写入被**无条件**拒绝（`execution.direct-write-refused`），规范路径与符号链接别名一视同仁。缺失（`store.not-initialized`）或 staged（`store.not-active`）的 store 不是执行路线：那里的协调文档没有文件回退（`execution.not-active`）。

**同时存在多个 ACTIVE 生命周期是常态**，不是错误：每个 plan、worktree 与 PR 各自推进自己的生命周期，宿主不限制并发数量。会话只需回答某次操作属于哪个生命周期，解析器按以下顺序从操作本身作答：

1. 某个 plan 行登记的 worktree 包含会话 cwd；
2. 某个生命周期的集成 worktree 包含会话 cwd；
3. 会话的显式选择（面板选择或原生 `mstar_plan_bind` 工具）；
4. 操作点名的 plan 行——Assignment 的 `Plan Path` / `SDD dir`、`--plan` 参数（plan 行只属于一个生命周期，因此即使 cwd 命中多个，点名也足以确定归属）；
5. 唯一活跃条目。

每条自动梯级（1、2、4）都需要**恰好一个**不同生命周期：零个或多个命中则落到下一梯级，绝不按注册顺序、最近使用或最长前缀猜测。显式选择刻意压过梯级 4——点名了生命周期却没有所请求 plan 行的选择是调用方必须看到的矛盾（`lease.dispatch.plan-not-found`），绝不是静默切换生命周期——而点名已不再活跃的生命周期意味着该选择已过期，可落到梯级 4。五条都不适用时，写入才报 `workflow.selection.unbound-multi-active`，且该拒绝只作用于那一次操作：它列出活跃 id 与点名方式。

## LLM fallbacks integration

可选的 `dsh-llm-fallbacks` 插件（以第二条命令安装——见 Install paths）驱动**基于角色的 subagent 配置**——角色种子与采纳建议；角色身份交付本身走 dsh 原生 subagent preset 通道（与 fallbacks 无关，见下文）。mstar 插件对该包携带**零运行时与零类型引用**——`src/` 无任何导入（运行时或类型）；被消费的服务面由 `src/gates/fallbacks-structural.ts` 的本地结构类型镜像，该包仅是 mstar 插件的**开发期依赖**（类型镜像 + 真实包测试 harness）。`dist/` 仅在 1 处字符串字面量中命名该包——探测的 loader 条目匹配——绝非导入或类型引用；互操作是决策点**能力探测**，绝不读取其他插件的模块内部。

### 能力探测

挂载状态的两个视图（决策点即时读取，无缓存——loader 并发挂载条目）：

- `fallbacksService(ctx)`——插件被 apply 期间命名的 cordis 服务（`ctx.get('llm-fallbacks')`）；HMR/纤程切换窗口内即使 loader 条目仍在，服务也为 `undefined`（条目是声明式的，比纤程活得久）。
- `fallbacksMounted(ctx)`——能力视图，**服务优先 + loader 条目回退**：名为 `dsh-llm-fallbacks` 的 loader 条目存在、启用（尊重 `entry.disabled` 与 group 行）且纤程存活。

状态区分：**mounted**（服务已 apply——完整能力）、**unmounted**（无条目：未安装 fallbacks 插件——mstar 能力降级，绝不中断）、**disabled**（条目存在但禁用/分组——能力关闭），以及 HMR 窗口（条目在、服务缺——loader 回退覆盖）。

### 角色身份交付（原生 subagent preset 通道）

角色身份通过**选择一个已部署的 agent preset** 交付：插件经 cordis `internal/get` waterfall——框架文档化的服务读取拦截钩子——拦截 `ctx.subagents` 的服务读取并包装运行时值，使角色匹配的 `startActivation(spec)` 在子会话组装之前合入 `spec.request.agentPreset`。dsh 中 `startActivation` 是**唯一**的启动面（一次性与 continuable 子代理一致），而 preset 拥有子代理的整份组合（persona、工具、技能）；dsh 会把该选择记入子会话日志并在 resume 时重放。底层 `SubagentRuntime` 对象绝不被改动（无 monkey-patching），包装监听器归 apply fiber 所有（HMR 重挂载会先卸载再恢复，并重新绑定新 Config）。persona 交付走 dsh 的设计而非私有段：上游已移除 `SubagentStartRequest.persona` 与 `start`/`startContinuable` 对，且 `tool-subagent` 对 `persona` 配置直接报错「configure persona and tool plugins in an Agent Preset and select it with agentPreset (spawn only)」。

**能力闸门**：独立选择要求提供者 `SubagentCapabilities.agentPreset` 为 true 且 `inheritsParentContext` 为 false——正是上游 `tool-subagent` 断言的同一组合（「provider does not support independent agent preset selection」）。同时必须挂载 `agentPresets` registry：没有它 dsh 会 fail loud `PRESET_UNAVAILABLE`，因此通道跳过选择并记录恰一条 debug 日志（每次 apply 只记一次），start 照常继续。闸门未通过绝不使派发失败。

**组合归部署方所有**：mstar 只负责角色 → preset 的**选择**。每个角色指向的 preset 都由部署方声明（`@deepseek-ai/dsh-agent-preset` 行，通常挂载 `@deepseek-ai/dsh-persona` 并携带该角色的 persona 文本，与上游自带的 `standard`/`minimal` preset 同构）；mstar 不生成 preset，因为 preset 是完整组合——由 mstar 并不拥有的行构成。

**先归一、后拒绝（`roleGate`）**：同一个包装器在 preset 合并**之前**先归一化显式角色声明——`Role: \`fullstack-dev\`` 行、`Act as:` 值（去掉一个前导 `@`、引号或反引号后），或反引号/加粗且属于**已声明**角色 id（`rolePresets` 键 ∪ 打包的 `harness-agents/` shell 文件名）的 token——以上都在 Assignment 头部内读取，都会被改写为规范的 front matter 字段 `execute_as: <role>`（没有 front matter 时前置一个块），改写后的 prompt 才是内层消费方与运行时收到的内容。两类候选都限定在头部并读取围栏掩码后的文本：正文句子或围栏示例里引用的角色 id 永远不是候选（粘贴的散文或模板无法武装角色）；而头部解析器**只在围栏内**读到的规范声明在 `hard` 下会被拒绝而不是静默放行——头部读取不识别围栏，缝隙会绑定该引用。头部里的**每一条** `Execute as` 字段行都会被修复并把标签归一化，因为解析器区分大小写且绑定**最后一条**字段行；两个及以上**不同**候选视为歧义，绝不去猜——该拒绝消息点名这些 id 并说明只能有一个声明（自由散文如「You are an architect doing…」永不挖掘）。只有完全没有可靠角色声明（或有歧义、围栏内、字段存在但不可用——为空或不是小写角色 id）的启动才会被拒绝（默认 `hard`），消息点名真实原因与原始值、确切修复以及**与模式匹配**的恢复路径：`hard` 拒绝提供 `roleGate: warn|off`，而 `warn` 咨询只建议 `roleGate: off`（它已经放行）。非 harness 项目按子代理**实际**启动目录判定（绝对 `cwd` 原样；相对 `cwd` 相对父目录**当前**目录解析；缺省 `cwd` 继承该目录，与运行时自身 `resolveDirectory` 的选择完全一致；父目录取 working-directory 投影而非不可变的 `header.cwd`）并豁免；已携带可用 `Execute as` 的 prompt、携带 `agentPreset` 的请求以及未知提供者同样直通（后者的失败由服务按自身语义抛出）。`off` 只跳过拒绝；单一显式声明仍会被归一化。

**Fallbacks 派发角色桥接**：`dsh-llm-fallbacks` 只从 prompt 前导头部的正文标签行 `**Execute as**: <id>` 解析角色，而该头部区域在第一个 `---` 处结束——仅有 front matter 的文档会让它的角色（回退链、persona、通知行）无法绑定。当 fallbacks 能力已挂载**且**本门禁确认或归一化了该角色时，通道在派发前把这一行头部插到 Assignment 开围栏之前：规范声明只在被 policing 的启动上桥接（harness 项目、已知 provider、`roleGate` 非 `off`），而修复后的散文声明总是跟随门禁已经完成的重写——因此非 harness 项目、调用方 `agentPreset`、未知提供者或 `off` 下的规范启动都让调用方 prompt 逐字不变。磁盘文档、角色通道与派发门禁仍只读 front matter，但**投递的运行时消息**以桥接行开头，因此下游读取方不得把它再当作文档解析。该桥接只存在于运行时 prompt，待 fallbacks 阅读器支持 `execute_as` 后移除。

**`roleGate` 与 `dispatchBinding` 可在插件配置页编辑** —— 两者都是 `volatile` schema 节点，经 Loader 的实时引用读取，因此配置页的一次保存写入 profile patch 并在无需重挂载的情况下生效。

**反递归绑定（`dispatchBinding`）是根会话身份（含一处窄 `mgr` 子会话例外）**——caller 从**调用方会话**推导。**根会话**（`session.header.parentSession` 不存在）**就是**本 harness 的协调 agent：显式绑定（profile patch 或配置页）原样生效，显式置空仍然 fail-closed，没有显式值时读取 `MSTAR_SESSION_IDENTITY`（当其为 Layer 0 或派发 caller 身份 `orche`/`mgr`/`pm`/`drt`/`pm+orche` 时；`pm+orche` 仅作派发身份，**非** wire actor——wire actor 仍为 `pm|mgr|orche`），否则读作协调者席位 `pm`——身份读取，绝不凭空编造。宿主启动器启动根 `orche`/`mgr`/`drt`/`pm+orche` 会话时必须设置 `MSTAR_SESSION_IDENTITY` 或显式 `dispatchBinding`，否则根 caller 默认为 `pm`；未授权的 `pm` → `mgr` 派发以 `dispatch.target.mgr-unauthorized` 拒绝，并提供两个恢复出口：在无独立 `orche` 会话时声明 `pm+orche`，或从 `orche` 启动 `mgr`。经授权的直属 `mgr` 子会话（`origin: 'subagent'`、`delegationDepth: 1`、宿主盖章的 `agentPreset` 匹配 `config.rolePresets.mgr`，未配置时匹配 `'mgr'`）解析为 `MGR_CHILD_DISPATCH_BINDING`（`'mgr'`），忽略 `dispatchBinding`，使子会话永不借用根身份，且 `mgr` 无法递归派发 `mgr`（`dispatch.anti-recursion.self-type`）。leaf/`drt` caller 与其余所有**子会话**（任意子会话、孙会话、非 subagent 来源）无论字段写什么，都在**所有 enforcement 模式**下于 Assignment shape 校验**之前终局拒绝**（`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`）。闸门读不到会话的路径（无 exec 的宿主 `beforeDispatch` 钩子）同样回落到**空**，绝不回落到协调者，也绝不回落到已配置的值。声明或推导出的 caller 仍是真实比较：`Execute as` 等于它仍按自我递归拒绝（`dispatch.anti-recursion.self-type`）；显式置空状态还会在 apply 时记录一条 warn，指向插件配置页。

**Seam 探针（fail-loud）**：通道每次 apply 对 cordis `internal/get` seam 探测一次（临时 canary 监听器 + 一次受控代理式 `ctx.subagents` 读取——绝不 `ctx.get`）；seam 缺失或未被识别时记录恰一条 warn——`role persona channel not installed — cordis 'internal/get' seam missing or unrecognized (role presets will not be selected for subagent starts)` + ` (reason: seam-absent | wrap-skipped)`——而非静默失败。健康 boot 不产生任何 warn（锁定的判定表）：在今天的组合形态下 apply ctx 不解析 `subagents`，因此每次 apply 发出一条无 warn 的 `service-absent` debug——cordis 在 dispatch 作用域解析该服务，读取在那时逐次被拦截；探针内部错误按 fail-open 降级（一条 debug）。`wrap-skipped` 已被钉死但无法从当前发布的 apply 布线触达——它只在 apply 时即可解析 `subagents` 的场景触发，该路径由 harness pins 覆盖。seam 名由专用探针家族 `tests/persona-seam-probe.spec.ts` 钉死（经导出的 `PERSONA_SEAM_EVENT` 常量）；安装产物断言在携带探针的版本发布后自动启用（`tests/install-e2e.spec.ts` 的 surface-vintage guard）。

### 角色 seeds 与采纳建议（Adoption advisory）

当可选的 `dsh-llm-fallbacks` 能力**已挂载**（第二条安装命令——见 Install paths）时，mstar 插件会向 fallbacks seed registry **零配置声明 `mode: subagent` 的 mstar 角色 seed**：persona = `harness-agents/` 镜像 `description`（原样）+ 一行强制加载引导（`Load mstar-roles (references/<role-id>.md) first — identity comes before skills; load topic skills only when the Assignment activates them via its Skill presets field.`）；含 `{{...}}` 插值风险的 persona 跳过并告警，绝不声明。声明会**合并保留 readback 中当前已 seeded 的非 mstar id**——例如上游包在其自身 apply 时自声明的 5 个上游 preset 角色：上游 `declare` **全量替换** registry，若不保留，mstar-only 批会摘掉 preset id 的 seeded 注记（行仍在，仅失去 seeded）。声明在每次 fallbacks（重新）apply（HMR/纤程切换）时幂等重放——绝不用一次性 latch——因此两种 boot 顺序（presets 先或 mstar 先）都收敛到同一全 seeded registry。boot 时收敛经 bounded retry（有界重试）：上游的 seed 写通道在其 apply 之后一个 macrotask 才绑定，因此 apply 窗口内首次尝试被 `seeds: settings service is unavailable` 拒绝时会重试（跨上游 apply 窗口的 3 次尝试），暂时性拒绝自行收敛；仅当所有尝试最终失败时，声明才记录恰好一条终态错误，同时 advisory 的决策点 re-declare 仍可用作 retry 路径。**无需手动编辑 `roles.list`。**

一条只告警的采纳建议通道（日志器 `mstar/fallbacks-advisory`）**每次 apply 只跑一遍**——apply 时先尝试一次；当 fallbacks 行在 `dsh` 之后挂载（loader 并发挂载条目）时，改在首个 `subagent/start` 决策点只跑一遍。服务存在时，通道**先 await 幂等 re-declare**（闭合 boot 竞争窗口）再读取**有效状态**（`getEffectiveRoles`），并按**每类至多一条告警**有界报告：

- **缺失 mstar 角色**——无有效行的 mstar id（一条告警列出全部；id 集合派生自 `harness-agents/` 镜像——绝不硬编码；无镜像 → 检查跳过并记一条 debug）；
- **persona 覆盖**——行 persona 与 seed 默认值不同的 mstar 角色（一条告警点名 + revert 入口：`fallbacks/revert-seed` gateway / fallbacks 设置卡片回滚按钮——操作者覆盖在 revert 前保留）；
- **空 persona**——`persona` 缺失/空白的行，仅限非 seeded 或 overridden-empty（一条告警点名）；
- **遗留键**——上游已退役的 v1 配置键（`rootChain`、顶层 `timeSlots`、`enabled`、`roles.default`、`roles.rules`、`roles.list[].label`/`.description`/`.fallback`/数组形式 `chain`、`alwaysModeRetryCap`、`roleAutoMatch`），经已应用服务自带的 `detectLegacyKeys`（一条告警引用其语义；v1 配置在读取时内存升级）；
- **declare 跳过/冲突**——本地跳过（`interpolation` / `no-persona`）+ 上游跳过/冲突（码 `persona-source`——操作者覆盖保留）合并为**一条**告警；默认已 seeded 静默（一条 debug 点名）。

loader 回退路径（无服务）保留结构化 `roles.list` 读取（缺失 id / 空 persona；无 revert 入口——无 seeds 面；遗留键检查跳过——绝不重新实现）。行配置缺失或非对象、或 `roles.list` 不可读 → 跳过并记一条 debug。该建议**绝不写入** fallbacks 配置——唯一写路径是经已发布 seeds 面的幂等 seeds re-declare（无差异 → 上游零设置写入）——绝不抛出，且 **fallbacks 未挂载时不调用**：它是信号，不是闸门。

### 配置面

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `roleMap` | `Record<string, string>` | 未设置 | mstar 角色 id → fallbacks 角色 id。**仅**作日志与未来规则驱动互操作的分类桥——角色-preset 通道按设计不使用。 |
| `rolePresets` | `Record<string, string>` | 未设置 | mstar 角色 id → 已部署的 agent preset id；通道的唯一载荷来源（选中的 preset 拥有子代理的 persona、工具与技能）。 |

## Service

`apply` 构造 `ctx.dshMstar`（engine 支撑：`validateStatus`、`validateResidual`、`findingsCleanupGate`、`resolveCompassEnforcement`、`resolveHarnessDir`、`readHarnessVersion`、`applyEnforcement`）。分层：P1 各闸门是本包内与 engine 同置的包装器，直接导入 engine（同一插件，构建时打包 engine）；`ctx.dshMstar` 是供 inject 消费者使用的组合/测试外观；宿主适配器（下节）是面向宿主的门面。两条路径共用 engine 这唯一语法源。伴随入口 `@mstar-harness/dsh/invariant` 以文档化的空安装器保留包所有权。

## Host adapter

插件以 `DshHostAdapter` 实现 engine `HostAdapter` 契约（`host: 'dsh'`），并以 `ctx.dshHostAdapter` 服务暴露。检测：engine `detectHost` 将 dsh 委派工具名——`ToolSignal` **`subagent`**（模型可见的 dsh subagent 工具）——映射为 `'dsh'`，在 omp 之后、kimi/zcode/codex 之前求值；混合会话按固定顺序让位于更早的行。适配器与插件内闸门共用同一套校验核心（单一代码路径）：`beforeStatusWrite(path, doc)` 在宿主提供文档时校验传入文档，否则走磁盘文档回退（文件缺失 = 首次创建 = 放行）；`beforeDispatch(assignment)` 运行字段 + 分支 + 反递归闸门并携带强制执行后的 `hardBlocked` 判定（租约闸门留在监听器侧——它绑定该钩子不携带的 ToolExecution 会话上下文）；`beforeMerge(lease)` 是 engine `validateIntegrationMergeLease` 的薄包装（向 store 支撑的执行权威写入预留是独立接缝，不由该包装器执行）。`log` 默认路由到 dsh ctx 日志器 `mstar/host-adapter`。

dsh 的冻结技能根形态（engine `resolveSkillRoot('dsh', …)`）为 **`$DSH_BUNDLED_SKILL_DIR/<name>[/<rel>]`**——解析器只定义技能相对路径解析器（`resolveAssetPath`）所用的规范形态；它**不**挂载目录。挂载由插件负责（下一节）。

## Skills mount

mstar 技能通过 dsh skill-filesystem 提供者以**单一规范挂载**接入：插件把配置的根注册为**一个**提供者（`providerName: 'mstar'`、`includeDefaultRoots: false`——隔离，绝不看到宿主应用自身的项目/用户技能），上文的 engine 形态是共享的技能根契约。两条 Config 路径填充它：

| 路径 | 机制 | 时机 |
| --- | --- | --- |
| Bundled 默认 | `bundledSkillDir` 默认取包内自带的 `harness-skills/` 镜像——完整的仓库根 `skills/` 树（全部随包技能目录，无 `harness-skills-full/` 拆分；默认 `core` 仅暴露四个方法核技能（`mstar-prepare`、`mstar-coding-behavior`、`mstar-verification`、`drt`）加 9 个精选辅助技能）由 `bundle-assets` 在构建时同步（gitignore），按**包相对路径**解析（非 cwd 锚定，任意启动 cwd 都可用） | 发布包 / 无覆盖的任何部署 |
| 自定义根 | `skillRoots` / 显式 `bundledSkillDir` → skill-filesystem `customSkillDirs` / `bundledSkillDir` 条目（显式值优先） | 本地开发 / 测试 / 使用不同镜像的部署 |

打包镜像是**单一规范挂载**：技能内容只在仓库根 `skills/` 镜像中存一份并同步进包（与 opencode 的 `harness-skills/` 相同），mstar 技能在任何地方都保持可独立使用。不重复加载：opencode 插件在自己的包里携带同一批技能，因此 dsh 只能通过这条 skill-filesystem 路径挂载它们。

dsh 上的技能层级：`harness-skills/` 携带完整的 `skills/` 语料，插件挂载其中全部技能。dsh 没有 `harness-skills-full/` 目录，也不按 `--level` 过滤挂载：`init --target dsh --level full` 只在 `init` 说明中记录所选层级，而 `resolveSkillRoot('dsh', …)` 始终把每个技能解析到这一挂载下的 `$DSH_BUNDLED_SKILL_DIR/<name>`（`harness-skills-full/` 属于 OpenCode 宿主路径）。`skillRoots` 与显式 `bundledSkillDir` 仍是部署方的覆盖入口。

开发期现实：`@deepseek-ai/dsh-skill-filesystem` 运行时是 peer stub（契约镜像的注册，无文件 watcher），因此挂载通过真实组合（stub + 实际镜像 `skills/` 的 frontmatter，用 engine `lintSkillFrontmatter` 校验）验证；真实运行时组合（真实 seam 包、watcher、`$DSH_BUNDLED_SKILL_DIR` 环境变量流）是部署目标，不在本包测试套件覆盖内。

## Commands

插件把 bundled 的 mstar 命令（omp/opencode 对齐面）注册到 `ctx.commands`：`harness-commands/*.md`——仓库根 `commands/` 镜像（如 `amazing-audit`、`amazing-wish`、`codebase-comment-cleanup` 等，完整列表见 [`docs/commands.md`](../../docs/commands.md)）由 `bundle-assets` 在构建时同步（gitignore）。每条注册读取命令的 `name`/`description`/`input` frontmatter；声明了 `input` hint 的注册会将其作为 `input.hint` 公布，使 dsh web 客户端的决策表从「脱离式裸执行」翻转为 leadingInput **claim**——菜单点选后把 `/name ` 插入输入框（命令色 token + ghost hint），按 Enter 才提交，用户可以键入后续参数（与 `/plan`、`/goal`、`/advisor` 相同的交互）。handler 把**命令正文以 USER source 消息 steer 进接收 agent**（dsh-plan-mode 命令先例——`source: { kind: 'user' }`，模型把正文当作要执行的任务而非注入上下文；即 dsh-commands 的「经接收 Agent 显式调度模型可见工作」路径），用户键入的参数以 `## User input` 小节追加在正文后，返回成功结果。注册以 `ctx.inject(['commands'], …)` 延迟进行——与工具注册相同的可选单元模式——插件在无 commands 服务时也能启动；镜像缺失（未跑 `bundle-assets`）则不注册任何命令。

## Workflow scripts

模型交给 dsh **`workflow`** 工具的三个代表只读扇出脚本以包相对的普通 JavaScript 放在 `workflows/`——不是 TypeScript，也没有 `export const meta` 语句——因此脚本可被原样读取、diff 与回传。`scripts/dsh-workflow-files-contract.test.ts`（仓库根）校验的是交付面而非摘要：每个已发布正文可解析、`package.json` 会发布 `workflows` 目录、且 [`workflows/README.md`](workflows/README.md) 的 `meta` 身份与 `**File**` 锚点正好指向磁盘上的这些文件——重命名、新增脚本或目录未发布都会失败，而一次刻意的改写不会。何时使用、其 `meta` 身份、参数规则、席位数守卫与失败面见 [`workflows/README.md`](workflows/README.md)（以及 skill `mstar-host` → `references/hosts/dsh.md`）；本表是文件清单。

| 文件 | 用途 | 必需 `args` |
| --- | --- | --- |
| `workflows/mstar-audit-fanout.js` | 代码库审计：每个类别一个只读席位，按 8 席 subagent 池分批 | `repo`, `auditRef`, `recon`（可选 `categories`，缺省为全部九类） |
| `workflows/mstar-pr-seats.js` | PR 审查席位：2-3 个域席位加可选的跨域安全席位，只出 findings | `worktree`, `target`, `diffBase`, `auditRef`, `budgetLine`, `domains`（2–3 个标签）（另有 `security`, `diffFile`） |
| `workflows/mstar-review-single.js` | 单席 SDD task 审查者；审查者不占自己的席位——没有 roster，持久 teammate 是可续接的 subagent 子代理 | `planId`, `taskId`, `reviewCwd`, `branch`, `briefPath`, `implementerReport`, `diffFile`, `diffBase`, `diffHead`, `globalConstraints` |

## Native command surface

本宿主的可写 mstar 命令面是 **opt-in MCP 路线**：默认 bundle 不挂载 `mstar-mcp` 行（0 个 MCP tools）。用 `mstar init --target dsh --with-mcp`（可选 `--mcp-profile runtime|full`）显式 opt-in 后，会在 profile 层写入整个宿主**共享一条** `mstar-mcp` 连接（见 § Shared MCP connection）。它按连接的工具配置为每个已启用的命令家族发布一个折叠工具（`mcp__mstar__mstar_<family>` + `action` 参数）：默认 `runtime` 配置发布五个家族工具、覆盖 23 个命令 id，`--mcp-profile full`（或在行的 `args` 中给 `mcp` 加上 `--profile full`）后扩展为 23 个家族工具。该连接**自身不携带任何身份**，但 opt-in 行以 `--trust-caller-session-id` 启动，因此需要会话身份的操作在这条连接上传 `sessionId`（未 opt-in 的连接不发布选择器并拒绝传入的 id）。下列两个 dsh 原生工具只留给本 MCP 面做不到的事——写不了的插件本地状态，或没有发布的能力；那里身份来自 `exec.agent.id`。

**成员规则**——记住它而不是记清单：一个命令只有在满足下列之一时才是 dsh 原生工具

1. **产出 MCP 路线写不了的 dsh 本地持久记录**，或
2. **提供 MCP 面根本没有发布的能力**。

目前恰好有**两个**工具满足该规则：

- **`mstar_plan_bind`** —— 规则 1。它既绑定引擎 coordinator 行，*也*持久化本插件自己的持久状态：control 根 `store.db` 中本会话的 `executionBinding` 槽，以及 workflow ledger 归因解析器与 `mstar_execution_clear` 读取的进程内采纳收据。形态：共享 `workflow.resume` 参数按已发布 schema 机械镜像（身份来自 `exec.agent.id`），引擎拒绝原样返回，已知叶席位在准入前 fail-closed 拒绝；成功要求引擎行与 dsh 本地槽加收据同时就位（准入前被拒的 bind 不改写任一方；提交后采纳被拒时，已提交的引擎 coordinator 行保持绑定，且拒绝信封点名已绑定的持有者），绝不写入其他持久状态，并返回单个有界命令信封，以 `mstar plan status --workflow <id> --plan <plan-id>` 作为状态句柄。MCP `action: "resume"` 路线（`workflow.resume`，仅在 MCP `full` 配置发布）只绑定引擎行、到此为止——两条路线**并不**等价。
- **`mstar_execution_clear`** —— 规则 2。它清除同一个 dsh 本地 `executionBinding` 槽，而 MCP 路线没有可承载的共享 `execution.clear` 命令。它完全不带参数：身份来自 `exec.agent.id`，因此只能触达调用者自己的绑定，并保留用户的工作流选择与排除下限；已知叶席位在读取 store 之前 fail-closed 拒绝。成功是单个 `execution.clear.ok` 信封（`data: null`）；拒绝为 `execution.clear.no-harness` / `no-binding` / `store-refused`（工作区不匹配时带 `data.recordedCwd`），点名原因与恢复路径。它只写该槽（并清除其采纳收据），返回单个无分页句柄的有界信封。

其余运行时命令只有在存在 opt-in 连接且其工具配置发布时才走 MCP：默认 `runtime` 配置下只有五个控制平面家族工具；已发布家族工具上被隐藏的 action（如 `mstar_plan` 中的 `plan.findings-cleanup`）以 `<id>.profile-hidden` 拒绝；整族被隐藏的家族在该行加入 `--profile full` 之前没有对应工具。CLI 专属命令（`store.*`、`view.decide`、`skill-draft.*`）从不经 MCP 执行。旧的 `mstar_<family>_<action>` 工具名不会以别名复活：用已发布的家族工具加 `action` 调用，并用 `mcp__mstar__mstar_schema`（`family: <name>`，或单个叶子契约的 `command: <command-id>`）读取家族已发布的真实 action 与字段（该工具在两种配置下均已发布）。未知或缺失的 `action` 会以该家族真实的 action 列表拒绝，缺失必填字段则以上下文共享的聚合消息点名每个缺失字段——校验、拒绝聚合与 payload 组合仍归共享命令层，未变。这个表面上的身份、准入与 fail-closed 叶席位拒绝遵循 ADR `docs/adr/implemented/architecture/2026-10-19-dsh-native-identity-channels.md`。

**叶席位拒绝的是「类」，不是命令清单。** 只有当调用会建立或替换 coordinator 席位（绑定或完成 plan、recover 会话、在调用方已验证的实时绑定下拉起子会话），或写入 workflow 作用域的交付 / 生命周期 / 采纳 / 协调者账本状态时，叶席位才会被拒绝——也就是 CLI `mstar mcp --seat` 帮助文本点名的那两类。该集合只在 `packages/commands/src/coordinator-seat.ts`（CLI 的 `--seat leaf` 过滤）中派生一次，并由 `packages/dsh/src/gates/coordinator-seat.ts` 镜像给本宿主的 `tools/pre-execute` 闸门，因此它跟随命令层、不会逐命令漂移：新增的 workflow 家族 action 一经发布即对叶席位拒绝，而其它新增席位命令在 `coordinator-seat.ts` 中只登记一次，并由 `packages/dsh/src/gates/coordinator-seat.ts` 镜像、由 `packages/dsh/tests/leaf-seat.spec.ts` 固定。这两类之外的都不受该席位检查拒绝。叶席位可执行的**读取**工作：`plan.status`、`workflow.status`、`sdd.workspace`、`issue.list` / `issue.show`。它**仍被允许的写入**（经既有绑定或非 workflow 家族行事）：`plan.prepare` / `plan.progress`、`issue.add` / `issue.close`、`sdd.task-brief`、`sdd.review-package`、`sdd.checkpoint` / `sdd.resume`。在 MCP 连接上，这些 id 还受上述工具配置约束（`issue.*`、`workflow.status` 和 `sdd.*` 需要 `--profile full`）。两处列表都只是举例；以上派生才是权威。

### Shared MCP connection（显式声明的 control 根）

opt-in 后，profile 层的**一行** `mstar-mcp` 就是整个宿主的全部 MCP 通道（随发行的 bundle 补丁不含该行）：插件不自行注册任何 MCP client，不存在按 agent 挂载，subagent 共用父级已有的那一条连接。按 agent 的实例本来也拿不到按调用参数（`PreToolDecision` 没有改写参数的通道），因此它换不来任何能力——只会每个 agent 多一个 Node 进程。

**工具配置：默认 `runtime` 与 `--profile full`。** opt-in 的 `mstar-mcp` 行以 `--trust-caller-session-id` 启动 `mcp` 且不传 `--profile`，因此服务 `runtime` 配置：五个家族工具（`mcp__mstar__mstar_status`、`mcp__mstar__mstar_plan`、`mcp__mstar__mstar_verify`、`mcp__mstar__mstar_view`、`mcp__mstar__mstar_schema`），覆盖 23 个命令 id。维护类与非运行时家族（`issue`、`issue-sync`、`milestone`、`workflow`、`iteration`、`session`、`sdd`、`review`、`audit`、`artifact`、`pr`、`worktree`、`roles`、`host`、`harness`、`persist`，以及 `lint`、`doctor` 和 `plan.findings-cleanup`）仅在 `full` 配置发布。要发布全部 23 个家族工具，在 profile 层补丁中修改 `mstar-mcp` 行的 `config.args`，加入 `--profile` 与 `full`，并重述所有保留的其它参数（`-y`、钉定版本的 `@mstar-harness/cli@<version>`、`mcp` 和 `--trust-caller-session-id`），因为补丁会替换该行的整份 `config`。修改后重新加载或重启 dsh。两种配置下 CLI 命令面不变（mstar_store 永不发布）。

**control 根是「声明」出来的，绝不推断。** 它按一条有序规则解析，启动 cwd 从不是候选——那个目录属于**宿主**，它说不出调用方属于哪个工作区，采用它会把写入落到不相干的项目上：

1. 被准入的调用通过工具的 `harness` 字段指名根——绝对 `<main worktree>/.mstar`；没有启动 pin 或环境变量来选择根；
2. 契约不读取任何根的**无根命令类**以空根运行——`harness.init`（建立根本身就是它的操作），以及 `schema`、`harness.paths`、`host.*`、`doctor` 与 `lint` / `roles.validate` 之类的只读校验器：它们只按显式输入作答，因此从不解析隐式 harness 路径；
3. 否则该调用以 `[mcp.control-root-unresolved]` 被拒绝，并点名原因与恢复——把 `mstar harness paths` 的 `controlHarnessDir` 作为该次调用的 `harness`。

这次调用实际使用的那个根会把调用工作区锚定在其父目录，因此由 cwd 派生的路径落在那份 harness 下，而不是启动 cwd。凡是根不另有来源的工具，其**声明**的根选择器都是**必填**——用 `harness` 指明根的命令就是该字段，`sdd.workspace` 则是 `controlRoot`——模型无法漏掉解析所需的这唯一事实，`tools/list` 也绝不会把解析器拒绝省去的字段公布为可选。只读校验器（`lint`、`roles.validate`、`roles.dispatch`）的相对路径参数按**已声明的工作区**解析，因此 `--workspace /caller` 读的是 `/caller` 下的文件，而不是宿主检出的；未声明工作区时相对路径一律被拒绝。

**连接自身不携带身份；profile 层的行信任调用方声明的 `sessionId`。** 共享连接自身无身份，且仅属 MCP 的身份接线已移除：没有 `--identity-env`、没有已声明身份锁、没有选择器剥离，也没有连接级默认 session id。按调用的 `sessionId` 选择器只在启动方显式 opt-in（`mstar mcp --trust-caller-session-id`）的连接上发布；profile 层的行会传这个开关，未 opt-in 的连接仍以 `mcp.caller-identity-unavailable` 拒绝传入的 id。在 opt-in 连接上该值是 bearer 身份：`executionContextFor` 把它变成 `context.caller`，引擎据此解析调用方**自己**的 coordinator 绑定，因此知道一个活跃会话的 id 就足以以它行事——授权仍是那条绑定行加上可选的 `--expect` CAS 令牌。需要会话身份的**操作**在**本条连接**上传 `sessionId` 运行。默认 `runtime` 配置下，`plan progress`、`plan done` 和 `plan run` 在 `mcp__mstar__mstar_plan` 上可用；`iteration run`、`workflow evidence`、`workflow resume`、`session run` 和 `workflow.note` 需要 `--profile full`（或改用 CLI）。上文列出的两个 dsh 原生工具只留给本 MCP 面做不到的事，那里身份是 `exec.agent.id`——宿主事实，绝不是模型提供的字段。未 opt-in 的连接没有调用方声明通道，那里才走原生工具或 CLI。

## Engine seam mapping

每个 engine 模块都挂到一条 dsh 表面——除 lint 模块的 plan/tdd fs 闸门外均已交付（延后项；见 Known Limitations）：

| Engine 模块 | dsh seam | 状态 |
|---|---|---|
| core（applyEnforcement、GateResult/Severity） | 跨切面否决/拒绝 | 已交付（P1） |
| path（resolveHarnessDir） | harness 目录探测 + `{HARNESS_DIR}/store.db` / 已退役协调文档目标匹配 | 已交付（P1） |
| status（validateStatus、validateResidual、findingsCleanupGate） | 已退役协调文档路径与 `store.db` 的 `fs/write-intent` + `fs/edit-intent` | 已交付（P1） |
| lease（verifyPlanExecutionLease、validateIntegrationMergeLease） | exec 租约：`tools/pre-execute`（派发闸门内）；merge 租约：`HostAdapter.beforeMerge` | 已交付（P1 exec / P3 merge） |
| dispatch（composeDispatchGate、isReadOnlyAssignmentRole、parseAssignmentFields） | 作用于 subagent 工具的 `tools/pre-execute`（`PreToolDecision.deny` 阻断）；`agent/pre-step` 咨询 | 已交付（P1） |
| host（resolveSkillRoot、HostAdapter） | engine host.ts 检测行 + 插件适配器（`host: 'dsh'`） | 已交付（P2） |
| skill-authoring（lintFrontmatter、lintFiveQuestion） | skill-filesystem 根 + 对 SKILL.md 的 `fs/write-intent` | 已交付（P2） |
| lint（lintSkillFrontmatter、planQualityBar、assertSddTddTriple） | 未接线——plan/tdd 的 fs 闸门为延后项；`lintSkillFrontmatter` 仅运行于 skills-mount 测试套件 | 延后 |
| agent catalog | 生产者自有的 `mstar-engine` catalog source（锚点）+ `dsh_status_emissions`（面板读 store，而非发射） | 已交付（P2） |
| sdd（sddWorkspace、taskBrief） | MCP 家族 `mstar_sdd`（`workspace` / `task-brief` action，仅在 MCP `full` 配置发布）——无 dsh 原生包装 | 已交付（P3） |
| iteration（evaluatePhaseGate、parseCompassFrontmatter） | `agent/pre-step` + iteration 闸门 | 已交付（P3） |
| worktree（l1PreDispatchCheck、l2PreDispatchCheck） | `tools/pre-execute` L1/L2（派发闸门内） | 已交付（P3） |
| design-md / audit / compound / roles | `fs/write-intent` seam（audit 使用共享 `mstar audit validate` 凭据扫描）；其余为 MCP 家族 | 已交付（P3） |

## Engine-status catalog

一个咨询式 `agent/pre-step` 瀑布监听器向**发射时的**组合步骤追加**一条** **`mstar-engine`** catalog MessageSource——生产者自有的 `mstar-engine` kind，即恰好 `{ kind: 'mstar-engine', form: 'catalog' }`、**不含任何其它成员**（dsh 生产者自有 source 契约）：模型可见的 `<mstar_engine_status>` 块渲染为 payload 的**投影**（`renderEngineStatusCatalog`）：渲染为**一条 delta 行**——`workflow: <id> (<kind>) | plans: <非 Done 行> | branch: <base> → <target> | gate: <判定> (<transition>)`——只携带选中的生命周期、其非 Done plan 行、解析到的分支锚点，以及 steering compass 校验迭代时的相位闸门判定（`FAIL` 带违规码；裸判定不指出原因）。`plans:` 字段区分空注册表（`plans: none registered`）与所有 plan 行均已 Done 的工作流（`plans: all done`），其余情况列出非 Done 行。payload 里的其余事实**刻意不进**该行：**residuals** 汇总与其明细行、**branch policy**、**spec 集成**锚点、各 plan 行的 **row scope**（记录范围，绝不是所有权声明或租约）、**knowledge** 摘要、compass **direction**、**agent-flow** ledger、原先的 iteration/transition 历史以及水印三行。这些事实留在 `MstarEngineStatusPayload`（面板读 store，而非发射）与其背后的 engine 权威中——`mstar workflow status`、`mstar plan status`、compass 文档、`{KNOWLEDGE_DIR}` 与 `dsh_status_emissions`——该行只是变更提示，绝不是权威。**水印仅存在于 payload**：**mstar 版本**（插件自身清单；单一版本不变量把打包的 engine 钉在同一版本）、**harness 目录**（解析后的 `{HARNESS_DIR}`，缺失为 `none`）与 **enforcement**（compass 模式，`soft` / `hard (compass)`）留在 `MstarEngineStatusPayload`，并在常驻 system prompt（`mstar:engine-status` 摘要 + `mstar:harness-rules`）中**仅当工作区解析出 ACTIVE workflow 时**模型可见一次；无工作流上下文时两个 prompt 表面都不注入任何内容（空文本会被 dsh 丢弃，不会渲染成空行），故该行绝不重复它们。**回退组合：**只要 prompt 注册未被确认生效——宿主未提供 `system-prompt` 服务、异步注册失败（返回 `true` 仅表示 inject 子已排期）、或既有注册被释放——监听器逐步骤求值的 `showWatermark` 判定即让该行自行重渲染水印三行，版本 / harness 目录 / enforcement 事实因此不会丢失（随后才生效的注册会自动结束回退）。监听器先调用 `next()` 并基于委托后的决策追加——从不否决步骤、从不替换已组合的消息。该行**仅为 ACTIVE 工作流上下文追加**：当无法解析出工作流——无活动生命周期、多活动未绑定、`status.missing`、`store.not-initialized` 或终态历史——步骤消息中不追加任何内容，该判定仅面板与 CLI 可见（持久化的 `dsh_status_emissions` 快照仍携带它；CLI 拒绝文本指出原因与真实恢复命令：plan 用 `mstar plan run`、迭代用 `mstar iteration run`，而为本会话挑选已注册的生命周期是另一条出路）。模型可见 ⟺ 已记录：持久化的 source 不携带任何事实——该行是持久化的**锚点**，其**实际发出**的 payload 在同一次发射时按会话持久化为 control 根 `store.db` 表 `dsh_status_emissions` 的最新一行，因此「会话日志 + 该存储」无需重新解析该块即可重建该行（dsh 自身的 AGENTS.md）。dsh session-format V4 在消息准入处拒绝已退役的 `{ kind: 'plugin', plugin }` 包装，故 `source` 上永远只写生产者自有的 kind。**锚点 kind（更名，带读兼容）**：发出的 kind 为 `mstar-engine`（更名前为 `mstar-engine-status`）；已发布构建发出的行在其 V3 会话日志中持久化旧的 `plugin` 包装，dsh V3→V4 迁移会把它提升为 `plugin:mstar-engine`（更名前标识则为 `plugin:mstar-engine-status`），该持久行是模型可见的锚点，而工作台不读取该 catalog 发射：其面板半体经宿主共享的 `/api` typert 网关调用 `mstar/viewMount`（`src/panel/view-mount-endpoint.ts` 的 `viewMount`，见 § Web 客户端插件）获取嵌入式工作台 URL，picker 的 `mstar/selectWorkflow` 写入仍是该网关上的唯一其它端点。**信任边界，如实说明：**这些端点自身不做任何鉴权——传输层围栏（host/origin + 浏览器鉴权）只证明调用方是本宿主自己服务的页面，因此*持有 `(sessionId, cwd)` 组合 + 能访问本机 `/api` 网关即为能力*。挂载应答按**请求**限定：会话在 SERVER-side 解析，断言的 `cwd` 必须等于解析后的会话 cwd，断言的 `origin` 必须是裸 http(s) origin，因此一个会话的请求绝不会挂载或返回另一个会话的工作区；返回的 URL 携带该监听器的会话 token。网关按工作区、origin 与语言复用同一个监听器，fiber 销毁即关闭全部监听器（HMR 安全）。

发射是**变更驱动、而非 turn 驱动**：按会话+工作区，首次发射时追加，之后仅当渲染文本或面板相关 payload 投影变化时才追加（该投影会把 store revision 归一化，因为发射自身的 store 写入会推进它——直接比较原始 payload 会把这个副作用读成变化，从而每步都重发）——20 步的 turn 只显示一次 catalog，而不是 20 次，20 个不变 turn 的会话也不再每 turn 堆积一份相同副本。turn 开始本身从不触发，因此**未解析到 `{HARNESS_DIR}` 就完全没有该行**（否则该块会是空包裹），模型步骤消息也不携带该状态块（嵌入式工作台直接读取 store，不读取该 catalog 行）。两个后果值得明说：发出的块是 payload 的**投影**（不渲染水印三行，见上），且持久化 payload 就在同一闸门写入——因此已存发射是**模型最后看到的 payload**（面板读 store，而非该行），其 `turn` / `at` 携带发射自身的 turn 与时间、绝不是读取时间戳；只要没有发射，已存行仍记录当前状态。仍保留一条显式重锚路径：picker 提交会驱逐该会话的 digest，故下一步即使文本未变也会重发。**已知限制：**该行不做周期性重锚，因此宿主侧上下文压缩之后它可能在下一次变化之前缺席——常驻 system prompt 摘要仅在解析出 ACTIVE workflow 时仍携带版本、活跃工作流与其未 Done 的 plans。source 共享**同一**按工作区缓存条目：显式 `harnessDir` 时在 boot 构建（否则在工作区首次 pre-step 构建），并按 TTL 刷新（`catalogTtlMs`，默认 60 秒）——刷新间隔之间热路径只是时间戳比较 + Map 命中，会话中 plan/compass/residual 的变化在一个间隔内落地。

## Agent-flow ledger

agent-flow 账本位于现有 control-root `store.db` 的 host 域，不再使用 workflow JSONL 文件。catalog 和面板窗口只是有界读取投影，不裁剪存储的事件。ACTIVE 权威建立之前，dsh 原生会话日志继续记录，authority 持久化如实报告 unavailable/degraded，并提供 `store init` 恢复路径；绝不伪造成功或回退到旧文件。真实派发与结算证据仍为咨询式、try/catch 包裹：账本不可用不阻断派发或结算。

- **记录点（单一核心）**——`DshHostAdapter.dispatchGate` 是两条派发面背后**唯一**的记录路径：`tools/pre-execute` 监听器（exec 绑定；租约闸门在此汇入）与宿主 `beforeDispatch` 钩子（无 exec）。凡是到达闸门的 Assignment 形态派发都会记录，包括 hard 拒绝（判定 `ok` / `advisory` / `denied`）；形状守卫在共享核心，故非 Assignment 文本在**两面**都保持静默。记录为 try/catch 包裹的咨询行为。已知取舍：同一次派发若同时经过两面（宿主 `beforeDispatch` 之后又以相同文本走 in-loop subagent 工具调用）会记录两条事件——两面按设计互斥，双记录如实记录、不去重。
- **记录身份**——已核实的原生 workflow 事件保留 `{sessionId, streamId, seq}` 与 `wfe1:<kind>:<sessionId>:<streamId>:<seq>`。流化身来自持久原生会话头部，绝不是 store epoch 或文件 mtime。实时工具调用行在两个 ID 均已知时可带 `wfc1:<sessionId>:<callId>:<kind>` 作关联；不伪造缺失 ID，实时行允许重复。
- **派发（dispatch）**——每个 Assignment 形态的派发一行，记录派发身份：`role`（在写入边界归一化——去首尾空白并剥掉**一个**前导 `@`，故 `@explore` 与 `explore` 是同一 actor 而非两个角色）、`planId`、Assignment 的 `Task N` 标签记为 `taskId`、`taskCategory` 与判定。
- **结算（settle）**——仅为**真实配对**的完成记录。前台调用在 `tools/post-execute` 监听器结算；`{ kind: 'background', jobId }` 结果按注册表 **`jobId`** 配对（jobs 注册表键，绝非子会话 id），待 `ctx.inject(['jobs'])` → `jobs.events.subscribe` 发出终态 `settled` 事件时结算（`completed → ok` / `killed → denied` / `failed → error`，可用时附 `durationMs`）。每条配对结算都携带派发身份（`Task N` 标签仍是 `taskId`；`taskRef` 专用于注册表 job id，仅后台结算携带）外加**可选** `childId`——前台 `runId`，或 catalog 关联已提供的后台子会话 id。可选 id 缺失或超长时**只省略该字段**：真实完成照常记录，id 绝不截断、绝不重键。未配对载荷**不记录任何东西**——绝不伪造结算。`{ kind: 'activation', name }` 结果——dsh 的委派工具唯一返回的形状——在工具返回时不记录结算：名字经 subagent surface 解析为该子会话的 `SessionId` 并配对，由其自身的 `subagent/end` 按同一套结果映射结算该派发。早于该异步解析到达的 end 按直接父会话保留，解析落地时对账；任何在飞派发都无法认领的 end 记为显式未解析延续，绝不由发明的配对结算。其它任何成功形状同样记该未解析延续——不可归属的载荷不是完成——而失败结果（`isError` 或 `error` payload）结算为 `error`。
- **`subagent-link`（非终态）**——从父会话自有的 `subagent/catalog` 事件观测子会话 ID，并在派发的 apply 作用域调用窗口内关联。它记录身份而非完成，不伪造 `outcome`、`verdict` 或 `paired`；catalog 证据缺失时不产生 link 行。关联在按派发的调用窗口内进行：pre-execute 在活跃父 Session 上保留首个原始 label 槽位并以其实 `seq` 作为窗口起点，`tools/post-execute` 处有效的 `background` / `continuable` 结果使该候选转为 eligible，随后由**一个**根上下文 `session/event` 观察器对后续到达者沿会话向前跟踪（补偿扫描冻结在捕获的端点）。当 label 缺失/为空、派发未配对、后台结果无有效 `jobId`、catalog 版本未知、mode 与结果 kind 不符、continuable catalog 指向的并非工具返回的子会话、槽位图达到容量（每个父 Session 500 个 label）或该槽位已被消费时，**不产生任何行**——而 apply 之前写入的 catalog（构造期 seeds）永远无法标记新派发。重复 label 为确定性 best-effort（首个保留 + 首个匹配 catalog 胜出），不构成唯一所有权证明；不发出 catalog 的提供者（无 `localAgent` 的远程运行）会让派发合法地没有 link 行。
- **原生存储**——事件、已接受来源身份、单调扫描下界、会话绑定与最新状态发射分别使用 `dsh_ledger_events`、`dsh_accepted_identities`、`dsh_scan_bounds`、`dsh_session_bindings`、`dsh_status_emissions`。不再有共享 JSONL tail/index/cursor/cache 权威、文件压缩、冻结或锁。旧文件字节保留为只读历史。一条账本记录（dispatch/settle/link）会**立即**失效受影响工作区的 TTL 缓存条目，故下一次 pre-step 重建并持久化 payload，且仅在**渲染事实**变化时才重新注入模型行；60 秒 TTL 只约束非账本陈旧度。

### Workflow 行

同一账本从调用方父会话的原生日志中持久化的 `tool-workflow/*` 事件记录 **workflow / ralph 扇出运行**，而非内存中的 `workflow/*` emits。冷扫描与实时 `session/event` 监听器消费已核实的来源位置。事件追加、已接受身份/摘要检查与扫描下界推进在同一个原生事务内共同提交。

| `tool-workflow/*` 事件 | 账本行 | 字段 |
| --- | --- | --- |
| `run-start` | `workflow-run` | `runId`、`name`、`agent?`（承载的父会话 id） |
| `agent-start` | `workflow-agent` | `runId`、`seq`（1 起始的成员序号）、`label`、`phase?`、`childId` |
| `run-end` | `workflow-run-end` | `runId`、`stopReason`（`completed` / `cancelled` / `error`） |

`tool-workflow/agent-end` 是上游成员簿记，**没有账本类型**（成员 `outcome` 有意不持久化）。缺席的可选字段仍省略。既有展示字段限长与身份尺寸校验保留：超长展示值带标记截断，超长 `runId` / `childId` 整行跳过，绝不制造身份碰撞。读取窗口限制只是投影，不是存储截断。

**第四种类型 `workflow-verdict`** 由 workflow/ralph 闸门（而非本消费者）写入——每个被把关的调用一行（`tool`、`workflow`/`objective`、`mode`、判定 `ok`/`advisory`/`denied`/`ask`、违规 `code`）——见 Gates → Workflow / ralph gate。展示身份字段（`workflow` / `objective`）同样带 1024 字符上限；判定的违规码绝不猜测（P-a `workflow.name.unknown` vs P-b `workflow.lease.uncovered`）。

**已接受来源回放。** 已核实的原生 workflow 事件 ID 经数据库身份/摘要域只接受一次，覆盖冷热重叠与插件重启；同一已接受 ID 携不同字节会被拒绝而非覆写。扫描下界在已核实的流化身内单调推进。会话头部不可读时不接受事件，也不臆造化身。构造期带种子日志的会话在 `session/created` 上扫描；分叉从 `inheritedEventCount` 之后开始，保留父会话归属。实时 dispatch/settle/link/verdict 行允许重复，关联 ID 不使它们成为 accepted-operation 权威。缺失、staged、损坏或 schema 拒绝的 authority 如实保持 unavailable；真实的定址无记录仍与这些状态区分，并保留原生拒绝原因和恢复路径。每个事件边界都会解析会话选定的原生目标并校验其当前 store 身份、epoch 与 workflow 作用域：缺失、过期、撤销、损坏或不匹配的权威不记录任何已接受事实，也绝不回退到 newest/only 的 workflow、root 文件或 legacy 目标；原生会话日志记录与权威持久化是否可用相互独立。

**childId 关联 + 成员计数。** `workflow-agent` 行保留已发布成员的 `childId`（子会话 id）；运行的展示 `name` 只存在于 `workflow-run` 行，面板为 agent/end 行经窗口查找解析（同一 `runId`——成员行本身不带名称）。面板把成员 COUNT 挂到 `workflow-run` 行（窗口内该 `runId` 的 `workflow-agent` 行数；窗口有界——被 ≤50 事件窗口截掉的成员如实缺席，绝不猜 0）。

**深度咨询（观察时）。** `agent-start` 时，消费者经 `sessions.get(childId)` 解析子会话，当其 `header.delegationDepth` ≥ 2 时告警——每个运行**至多一次**（per-runId 闩锁），日志器 `mstar/workflow-ledger`。仅观察时，**绝不是拒绝通道**：子会话读取抛出只降级咨询本身，绝不影响行或运行。

**零行为变更保证。** 消费者仅观察：**零门禁**——每次读取与追加都 try/catch 包裹；账本写入失败绝不崩溃或改变 workflow 运行；会话读取抛出只记一条 warn 并继续。`sessions` 服务经 `ctx.get('sessions')` **结构化**读取——对 `@deepseek-ai/dsh-session` 无运行时依赖。

**挂载顺序说明。** 消费者只在 apply 时 `sessions` 服务可用时激活——**dsh-session 行必须先于 mstar 行挂载**（标准 `web` profile 顺序即如此）。dsh-session 后于插件挂载（或缺失）的组合**静默**降级：一条 debug 日志（`sessions service absent — workflow-ledger consumer disabled`）且不记录任何行——绝不是错误，绝不是运行损坏。

**面板可见性。** dsh 侧栏面板就是上文的薄 iframe 壳，自身不渲染任何账本界面。账本事件与 workflow 行存储在 `store.db` 中，并包含在存储的 `mstar-engine` catalog payload 的 `agentFlow` 投影中，供 payload 消费者读取。模型不会收到 `agentFlow`：`renderEngineStatusCatalog` 不在目录文本中渲染它，`preStepCatalogListener` 也只发送这段渲染后的文本。因此这些已记录的事件从不向模型 delta 行追加内容，agent 也不能依赖看到这些事件。

**维护者视角。** 改变账本形态（事件 schema、边界、settle 接缝）必须同步更新生产者与 payload 投影：`gates/agent-flow.ts`（记录 / 读取 / settle / catalog 关联监听器）和 `gates/catalog.ts`（`agentFlow` payload 视图与持久化/发射键）。侧栏壳自身不增加本地投影，只内嵌 `mstar view` 工作台。

## Web 客户端插件（工作流面板）

本包为 dsh **web** profile 提供浏览器客户端半体，在**已安装的 `mstar` bundle 行**上被自动发现（package.json 的 `dsh.client` 声明 + `exports["./client"]` → `dist/client.js`——上游 web `dsh.client` 发现逻辑扫描 loader entries，并把每个客户端的 `exports["./client"]` 解析进 boot 图）——**无需独立 profile 层或安装步骤**（spec §6.1）。web 应用在 `/plugins/@mstar-harness/dsh/client.js` 提供该 bundle，并经 closure-factory loader 握手加载（`window.__ModuleLoader__.load({ id, factory })`）。

客户端入口经公开的两段式席位契约把面板注册为**右 Sidebar 页签类型**：`ctx.sidebarRightTabs.register(definition)`——`id: '@mstar-harness/dsh'`、`kind: 'mstar-workflow'`（页类型——无 `patterns`/`canOpen`/`priority`，按 kind 打开）、跟随 locale 的 `title()` thunk，以及**恰好一个引导页 capsule**（`order: 20`，描述 + MStar glyph 图标）——点选 capsule 会在该 pane 的槽位打开面板（替换引导页签、展开侧栏），再次点选聚焦既有页签（宿主页去重规则）——不自动打开、不重复表面。旧 **`conversation.view`** view-ring 页签**已移除**（迁移，而非第二表面）：sidebar 页签取代会话区页签。面板体与其 chip 标题在同一 id 下注册为 keyed 席位（`sidebar.right.pane.tab` + `sidebar.right.pane.tab.title`；chip 为 glyph + 打开时捕获的标题——不跟随会话中途的语言切换）。`tab.visible === false`（列折叠或同 pane 其它页签激活）时面板体**不渲染任何内容**（无 iframe、无 DOM）。文案来自 `mstar-panel` locale 命名空间：**"晨星工作流"**（zh）/ **"Morning Star Workflow"**（en）。

面板是围绕统一 `mstar view serve --embed=sidebar` 工作台的**薄 iframe 壳**。浏览器半体经宿主共享的 `/api` 网关调用 `mstar/viewMount`（`view-mount-client.ts` 中的 `requestViewMount`），发送 `{ sessionId, cwd, origin, theme, lang }`。宿主 `MstarViewMountGateway`（`src/panel/view-mount-endpoint.ts`）在 SERVER-side 解析会话工作区（先实时会话，再持久化 `inspect` 回退），要求客户端断言的 `cwd` 等于解析后的会话工作区，校验 `origin` 为裸 http(s) origin，从解析出的会话 cwd（或配置的 boot 根）解析 `{HARNESS_DIR}`，然后启动或复用回环 `startView({ harnessDir, port: 0, bind: "127.0.0.1", embed: "sidebar", frameAncestors: [origin], lang })` 监听器；回答 `{ status: "ready", url }` 或 `{ status: "unavailable", reason, recovery }`。`mstar` 网关只保留持久的 `selectWorkflow` 端点（`mstar/selectWorkflow`）与 `mstar/viewMount`。

就绪态渲染 `<iframe data-ms-embed="sidebar">`，把宿主 `theme` 与 `lang` 作为查询参数追加（主题或语言切换只更新 iframe `src`，不重新请求挂载），并提供一键完整页链接（`?full=1`）。壳只在挂载时与显式重试时调用 `requestViewMount`——无状态、无定时器、无订阅，仅带 5 秒单请求截止并中止 RPC 调用。任何拒绝或传输失败都渲染明确的恢复卡片，包含宿主返回的恢复文本、手动 `mstar view serve --embed=sidebar --frame-ancestors <dsh-origin> --lang <host-lang>` 提示与重试按钮；绝不渲染旧面板界面。

**依赖**：面板客户端 bundle **不携带任何图库**——`@xyflow/react` devDependency（此前构建期内联进 `dist/client.js`）随 react-flow 渲染层一并移除，唯一消费者是 `@xyflow/react/dist/style.css` 的 plain-`.css` text loader 也已删除（`CLIENT_EXTERNALS` 不变——react / react-dom 与 `@deepseek-ai/dsh-client-*` 平台模块保持外部）。构建脚本端到端断言移除成立：产物**不得含 `xyflow`/`reactflow` 标记**、`@deepseek-ai/*` 值导入为 0、**无 `import.meta` / ESM 语句**——web loader 以**经典 `<script>`** 执行插件 bundle，字面 `import.meta` 是 parse-time SyntaxError（zustand v4 的 `import.meta.env` 读取已在构建期 define 消除；见本迭代 install-verification guide §6）。当前 bundle 体积：**20,259 B raw / 6,165 B gzip**（以各迭代 install-verification guide 为重新测量 SSOT）。

安装 / 验证（客户端半体与服务器半体走同一条 bundle 行安装）：

```sh
cd <repo>/packages/dsh
bun run build               # dist/client.js（closure-factory CJS）+ dist/client.d.ts
# corepack 机器（仓库根声明 packageManager: bun）：命令前加 COREPACK_ENABLE_PROJECT_SPEC=0
dsh plugin --profile web add <abs packages/dsh path>   # 同一 profile bundle 安装
dsh web                     # 启动 → 服务 /plugins/@mstar-harness/dsh/client.js
```

本地已验证（install-verification guide）：boot 图包含客户端 entry（`@mstar-harness/dsh` 携声明的 inject 面）、`/plugins/<id>/client.js` 路由服务的正是构建产物（rev = 内容 sha1）、浏览器握手 materialize 出插件入口（`inject` + `apply` + CSS 注入，经典脚本语义）——见 panel-beautify 迭代的 `install-verification.md` guide（本地 harness root）。

**壳与 catalog 锚点的已知限制。** 壳只在挂载时与显式动作（重试；隐藏的席位不发起任何请求）时请求挂载。引擎状态发射仍在变化时写入 `dsh_status_emissions`（模型可见锚点），恢复（resumed）会话在应用重启后的首个组合步骤会再次显示锚点（摘要保存在内存中），此后仅在行变化时显示。侧栏 chip 标题在打开时捕获，会话中途切换语言不会翻转它。列折叠或同 pane 其它页签激活时（`tab.visible === false`），面板体不渲染任何内容（无 iframe、无 DOM、隐藏期零挂载开销）。例行的面板 QA 只使用受影响的单测证据；真实浏览器重建 bundle 验证与用户重启后的 GUI 终验属于显式发起的独立 **`mstar-e2e`** workflow（`/amazing-e2e-check`），绝不是迭代 QA 门。

## Development

命令（在 `packages/dsh` 下执行）：覆盖率门禁为 `src/` 逐文件 100%（dsh 测试策略）；构建命令把 src 条目 bun 打包进 `dist/`（内联 engine 与 schemastery；`@deepseek-ai/cordis` 与运行时 seam 导入——`@deepseek-ai/dsh-skill-filesystem`、`@deepseek-ai/dsh-tools`（`defineTool`）、`@deepseek-ai/dsh-llm`——保持外部），运行 `build-client`（`packages/dsh/scripts/build-client-bundle.ts`——按 spec §6.2 产出的 closure-factory CJS 浏览器 bundle `dist/client.js`）并输出 tsc 声明。

```sh
bun test --coverage
bunx tsc --noEmit
bun run build
```

`bun run test` 会先构建客户端 bundle（`pretest` 钩子执行 `build-client`——manifest-contract 套件断言 `dist/client.js` 存在）；fresh checkout 下直接 `bun test` 会以 `bun run build` 提示失败而非裸断言。

开发期 seam 表面（类型、事件形态、运行时）是来自公开 npm registry（`registry.npmjs.org`，无需根 `.npmrc`）的**真实** `@deepseek-ai/dsh-*` 包（bun 默认自动安装 peer）。

## Model Experience

### Request surface and condition

#### What the model sees

组合步骤在**该行被发射时**携带一条 `mstar-engine` catalog 用户消息（`<mstar_engine_status>` 块——见 Engine-status catalog 一节）：首次发射与变化时发射，绝不仅因 turn 开始，未解析到 `{HARNESS_DIR}` 的工作区则完全没有。该块是 payload 的投影，故其中不重复版本 / harness 目录 / enforcement 水印——常驻 system prompt 仅在解析出 ACTIVE workflow 时才携带它们（无工作流上下文时这些 section 不注入任何内容；未提供 `system-prompt` 服务的组合则由该行自行携带这三行）。闸门决策额外添加：派发否决以注册表物化的 `PreToolDecision { kind: 'deny', reason }` 错误呈现；状态闸门以 `mstar/status-gate` 咨询呈现（告警放行、hard 修复逃生或降级放行）；派发闸门以 `mstar/dispatch-gate` 咨询呈现（告警放行或降级）；技能 lint 闸门以 `mstar/skill-lint` 咨询呈现（告警放行、hard 修复逃生或降级放行）。每条模型可见的行都能从会话日志重建（catalog 形态 source + 咨询事件）。

**Leaf 交付纪律（PM 2026-08-12）**：leaf 子代理在**最终（closing）消息**中交回完成报告，**不**通过 `report` 工具交付——dsh tool-subagent-report 默认 `reportDelivery: quiet` 会把报告投递到父代理的 next-step 队列，父代理 turn 结束（无 step 边界）后报告会滞留队列。closing 消息是可靠交付通道；`report` 保留给「中途发现、需要父代理改变下一步」的发现（SSOT：`skills/mstar-host/references/hosts/dsh.md`）。

#### Token effect

catalog 在**该行被发射时**追加一条固定、稳定的用户消息（小的常量块——不随会话长度增长：按会话的发射摘要会抑制未变化的行，故长 idle 会话不堆积副本）。否决与咨询文本仅在闸门触发时存在。

#### KV Cache effect

catalog 行在委托之后追加到组合步骤消息的**末尾**——请求前缀（system prompt 与先前消息）不受影响，因此插件既不创建也不失效前缀缓存状态；已发射的行在未变化的工作区上逐字节相同，而未变化的行根本不会再次追加（变更驱动发射）。工具错误文本随违规变化，但从不参与请求前缀。

## Known Limitations and Deferred Work

- **开发期 seam 从 npm registry 解析** —— `@deepseek-ai/dsh-*` 各 seam 仅为 peerDependencies（运行时由宿主提供）；开发期 typecheck/测试/构建从公开 npm registry（`registry.npmjs.org`，无需根 `.npmrc`）解析（bun 默认自动安装 peer）。**全部运行时 seam 导入在构建时外部化**（`--external @deepseek-ai/cordis / @deepseek-ai/dsh-skill-filesystem / @deepseek-ai/dsh-tools / @deepseek-ai/dsh-llm`——发布的 `dist/` 导入它们而非内联占位代码）；闸门通过真实注册表/fs 工具执行的同一 `ctx.waterfall` 派发来验证。本包套件直接运行来自 npm registry 的**真实** seam 包——不再有提交的 `peer-stubs/` 占位、不再有本地 link farm。
- **反递归绑定是根会话身份（含窄 `mgr` 子会话例外）** —— dsh 在工具执行上下文上不暴露每 agent 角色，故 `dispatchBinding` 声明**派发方根会话**的角色（可在插件配置页实时编辑）；未设置时根会话读取 `MSTAR_SESSION_IDENTITY`（当其为 Layer 0 或派发 caller 身份 `orche`/`mgr`/`pm`/`drt`/`pm+orche` 时；`pm+orche` 仅作派发身份，**非** wire actor），否则读作协调者席位 `pm`。未授权的 `pm` → `mgr` 派发以 `dispatch.target.mgr-unauthorized` 拒绝并给出两个出口（在无独立 `orche` 会话时声明 `pm+orche`，或从 `orche` 启动 `mgr`）。经授权的直属 `mgr` 子会话（`origin: 'subagent'`、`delegationDepth: 1`、匹配 `config.rolePresets.mgr` 或 `'mgr'`）解析为 `MGR_CHILD_DISPATCH_BINDING`（`'mgr'`），忽略 `dispatchBinding`；leaf/`drt` caller、其余子会话以及闸门读不到会话的路径，无论该字段写什么，都在**所有 enforcement 模式**下于 Assignment shape 校验**之前终局拒绝**。`Execute as` 不同的 Assignment 无法被识别为自我递归，多角色派发方需要按实例拆分插件，而非根会话的协调者（除经授权的直属 `mgr` 子会话外）无法用该字段承载。读不到会话的路径（无 exec 的 `beforeDispatch` 宿主钩子）**只能**由不提供调用会话的宿主钩子触达——本仓库内只有测试驱动它；而每一条生产派发路径都经 `tools/pre-execute` 监听器携带调用方 agent，故该拒绝在生产派发路径上从不触发。接入此类钩子的嵌入方必须在派发前解析出会话，该字段不是它的恢复手段。根会话判定信任 `session.header.parentSession`：不为子会话标记该字段的宿主 provider 会被读作根会话，从而获得协调者身份。
- **租约闸门有意与 opencode 分叉** —— opencode 的 `beforeDispatch` 不运行租约检查；dsh 租约闸门是新增的（`lease.dispatch.*` 码），且仅对可写 SDD/InProgress 派发触发，故对齐覆盖字段集而非租约面。
- **已采纳 engine 共享组合** —— 派发闸门核心即 engine 的单一 `composeDispatchGate`（与 opencode/omp/CLI 对齐，字段/分支/反递归违规码按构造即相同），compass frontmatter 解析器即 engine 的共享 `parseCompassFrontmatter`（本地 dsh 镜像与 CLI 副本均已删除——不再有可漂移的分叉）。两者都运行在 dsh 头区域切片上；租约 + worktree L1/L2 检查仍为叠加上去的 dsh 侧扩展。
- **engine 单一版本钉定** —— `@mstar-harness/engine` 为精确 devDependency 版本（声明于 `packages/dsh/package.json`），构建时打入 `dist/`（绝非运行时依赖）；`readHarnessVersion()` 读取 bundle 旁的 dsh 包清单 —— 包清单版本，按单一版本不变量与钉定的 engine 相等。
- **Schemastery 空数组物化** —— 省略的可选 ARRAY Config 键会物化为 `[]`；派发键通过 `.default(undefined)` 保留省略语义，未来任何可选数组键都必须同样处理。
- **载荷边界** —— 派发闸门校验委派载荷（Assignment 文本），而非子代理的运行时行为；如需向模型可见的子活动建面，事后经 `subagent/start` 观察仍为可选项。
- **状态闸门因 seam 设计而内容盲**——`fs/write-intent`/`fs/edit-intent` 瀑布链只携带 `(target, actor)`，从不携带写入内容，因此**首次**把合法受护文件写坏的写入在两种模式下都会通过（闸门只校验写入前的磁盘文档）。hard 模式对已非法文档按**修复逃生**放行（error 级咨询，`hard: true, repair: true`），让修复性写入能落地；hard 部署应监控 `repair: true` 咨询。实时执行状态位于 `{HARNESS_DIR}/store.db`，文件时代协调文档已退役。
- **执行权威缺失的租约行为**——sdd 可写派发遇到缺失或不可解析的执行权威会发出 `lease.dispatch.unverifiable`（告警下 advisory，hard 下 deny）；非 SDD 派发无租约义务，保持静默降级放行。
- **闸门匹配跟随 `displayPath`**——状态闸门按 fs target 的解析后 `displayPath` 匹配。后端报告工作区相对路径、harness 目录为符号链接、或远程/URI target 时永不匹配，闸门对其惰性（无误报）；受守护的 harness 写入请使用绝对本地路径。
- **design-md seam 作用域为全局 basename 匹配**——`isSeamTarget('design-md')` 匹配文件系统上任意 `DESIGN.md` / `DESIGN.dark.md`，无论解析出的 `{HARNESS_DIR}` / 仓库根是什么。因此对不遵循 mstar token 格式的外部项目 DESIGN.md 的写入，在 hard 模式下会在 harness 之外记录 error 级修复逃生咨询（`hard: true, repair: true`）——一个嘈杂的误报面（写入从不被阻断）。有意为之（「工件即文件本身，无论设计位于何处」）；在 harness 目录可解析时把作用域收窄到仓库根是可能的后续项。
- **audit seam 作用域需要有可解析的 `{HARNESS_DIR}` 才够收敛**——作用域是解析出的 `{REVIEW_DIR}`（`{HARNESS_DIR}/reviews/`，感知 `.mstarc` `review_dir`）下的 markdown；当 harness 目录完全无法解析时（事件不携带会话工作区、也未配置 `harnessDir`），该 seam 退化为匹配路径中的 `reviews` 段，因此无关目录树的 `reviews/**.md` 在写入时也会被凭据扫描。仅咨询、从不阻断，且凭据扫描就是该 seam 的全部契约——评审产物不再携带计划 Status 块。
- **`<root>/mstar-roles/SKILL.md` 上 skill-lint × roles seam 双重触发**——当某个已配置技能根包含 `mstar-roles` 目录（开发期的仓库根镜像情形，以及发布形态的打包镜像）时，对 `mstar-roles/SKILL.md` 的一次写入会同时触发技能撰写 lint 闸门与 roles seam 闸门（hard 下两条咨询 / 两条修复逃生日志）。两个校验器都合理适用——双重 lint 仅为咨询，并非正确性破坏；「作用域互不重叠」的性质只在四个 seam 之间成立，不跨技能闸门。
- **内容盲的 skill-lint 盲区**——`fs/write-intent` 槽位只携带 `(target, actor)`：首次创建的传入内容不被 lint，合法→非法覆盖在监听器路径上无法检出（它只 lint 写入前的磁盘文档）。告警/hard 咨询只呈现**已存在**的磁盘违规——与状态闸门同类限制。
- **显式相对 `bundledSkillDir` 覆盖锚定 cwd**——skill-filesystem 对相对打包根按普通 `join()` 语义解析到 dsh **进程 cwd**。插件的**默认**打包根是包内自带的 `harness-skills/` 镜像，按包相对路径解析（**非** cwd 锚定——任意启动 cwd 都可用）；只有显式的**相对**覆盖继承 cwd 锚定，因此覆盖默认的部署应在 **profile 层传绝对路径**（见 `bundle/README.md`）。
- **Bundled 镜像是构建期同步**——`harness-skills/` + `harness-commands/` 由 `bundle-assets` 在构建时产出（仓库根 `skills/` + `commands/` 镜像；gitignore）。未跑 `bundle-assets` 的检出不挂载 bundled 技能、不注册命令（默认挂载惰性，而非报错）。
- **profile-bundle 安装到 `web` profile：registry 与 local checkout**——`dsh plugin --profile web add @mstar-harness/dsh`（registry）与 `add <本地检出>` 为受支持途径，均走同一 pnpm + reconcile 机制（reconcile 步骤把 `@mstar-harness/dsh` 并入 `dsh.profile.bundles`）。local checkout 需要先执行 `bun run build`——本包没有 `prepare` 脚本（monorepo 显式构建各包），未构建的检出会装入空的 `dist/`。
- **`lintSkillWrite` 类型化否决尚未接入生产**——传入文档分支的 hard 否决（`SkillLintVetoError`，码 `skill-lint.veto`）已导出并测试覆盖，但尚无生产调用方：engine `HostAdapter` 没有携带内容的技能写入钩子（只有 `beforeStatusWrite`/`beforeDispatch`/`beforeMerge`），且 fs intent 槽位内容盲。接线随未来携带内容的钩子落地；在此之前监听器路径只通过修复逃生咨询执行（从不否决）。
- **CLI 宿主信号列表与 engine 联合一致**——CLI 的 `hostSignals` 列表（`packages/commands/src/families/local.ts`）接受与 engine `ToolSignal` 联合相同的 token，包括 `subagent` 与 Agent Teams 的 `team_task_create` token；因此 `mstar host detect --signals subagent` 解析为 `dsh` 而不再被拒绝，未知 token 仍返回 usage 信封。
- **入口是 `src/gates/*` 之上的模块索引**——`src/index.ts` 提供 gate 模块的具名导出，保留插件 manifest、单一 cordis augmentation 点、命令注册与 `apply()` 启动接线，不再冻结导出数量。入口必须仅使用具名导出，因为存在 default export 时 dsh Loader 会丢弃 namespace metadata；service 导出同时向消费者提供 `ctx.dshMstar` 的类型 augmentation。
- **engine dsh 行待上游化**——engine `host.ts` 的 dsh 改动（`DetectResult`、`ToolSignal`、`resolveSkillRoot`）位于 mstar-workflow engine 镜像，计划经用户授权的上游 PR 合入 mstar-harness；`mstar-host` 技能镜像（§ Detect active host / § Runtime Capability Protocol / `references/hosts/dsh.md`）随之一并更新。
- **侧栏壳不含本地 stepper 或图谱视图**——已退役的 React stepper、图谱与事件记录界面已从 `packages/dsh/src/client/` 移除；侧栏只渲染内嵌的 `mstar view serve --embed=sidebar` 工作台，因此 stepper 或图谱行为属于工作台及其文档，不属于本包。
- **`dsh-llm-fallbacks` 为可选的开发期依赖**——dsh 原生覆盖 subagent 定制，fallbacks 因此严格可选：`src/` 对其零导入（运行时与类型——被消费面是本地结构镜像 `fallbacks-structural.ts`，由探测的 exact-keys 漂移闸门 + `typecheck:tests` 的 real → view 可赋值检查保持同步），`package.json` 仅在 `devDependencies` 携带它（类型镜像 + 真实包测试 harness），`dist/` 无导入也无类型引用（仅 1 处命名该包的字符串字面量——探测的 loader 条目匹配；建议日志写作 `fallbacks`）。激活是**单独显式安装**（双命令契约），绝不传递；不再有 `--external` 护栏——未来的值导入必须按设计重新加入运行时依赖。
- **仅用于开发期的 `dsh-llm-fallbacks` 安装会嵌套第二份 `react`**——该包钉定外部 `react ^18` peer，因此在 React 19 的工作区（本仓库）里，这份仅开发期可用的插件会自带一棵 React 18 树。它无法影响出厂行为：该包的 `./client` 面未挂进宿主的 React 树，且 `src` 从不导入该包（只有测试套件导入），运行时不受影响。已接受——决策与理由记于 `docs/adr/implemented/architecture/2026-11-12-fallbacks-dependency-boundaries.md`；为此不引入 lockfile 变动、alias 或 override。
- **本批次未交付角色→模型覆盖**——把角色路由到 fallbacks `model`（或经 fallbacks 规则路由 persona）需要改写启动请求上的子会话 `agentOptions`，但启动请求选项由调用方控制（tool-subagent 自己的 Config；调用参数为 `cwd`/`description`/`prompt` 以及可选的 preset/route 字段，且深度冻结）。等待上游 `fallbacks-explicit-role-tool` 或 N-B1 systemPrompt 采纳（roadmap §10.4）。
- **角色身份通过 preset 选择交付**——角色匹配的 `startActivation` 设置 `SubagentStartRequest.agentPreset`，由选中的 preset **组合**子代理（persona 经 `@deepseek-ai/dsh-persona`、工具、技能）；该选择记入子会话日志并在 resume 时重放。dsh 移除了逐次启动的 `persona` 槽与 `start`/`startContinuable` 对，因此不再存在「只合入 persona」的路径，也不再有 `mstar:role-persona` 系统提示段：部署方为每个角色声明一份完整 preset。
- **角色-preset 选择与 fallbacks 无关**——`dsh-llm-fallbacks` 只路由 LLM 失败；角色身份从不依赖它。未挂载 → 仍以单条交付 debug 日志选中同一 preset。不支持独立选择的提供者（`capabilities.agentPreset` 为 false，或 `inheritsParentContext`）与未挂载 `agentPresets` registry 的组合会跳过选择并记录恰一条 contained debug 日志——通道绝不因此使 start 失败。
- **fork 门禁仅默认开启；显式 `dispatchTools` 可省略 `subagent_fork`**——自定义 `dispatchTools` 列表整体覆盖默认（既有重命名模式），因此自行声明列表的部署须包含 `subagent_fork` 才能继续门禁 fork 派发。
- **preset 的 persona 文本由 dsh 渲染**——`@deepseek-ai/dsh-persona` 提供 `deployment:persona-prefix`/`-suffix` 模板，dsh 的严格 `{{variable}}` 插值对与后文 `}}` 配对的 `{{`（未知/畸形/未定义引用）在子会话提示组装时直接抛错。该约束如今属于 preset 作者（mstar 只原样传递 id）；打包的 `harness-agents/` persona 现在只喂给 fallbacks seeds 面，那里对含风险的默认值是告警并跳过、绝不抛错。
- **fallbacks HMR 重挂后的 seeds 再收敛受 seeded-only preservation 设计边界限制**——seed registry 是每次 apply 的内存态，纤程切换（HMR / 设置编辑）会丢弃它并让双方 declarer 从头重放。mstar re-declare 只合并保留**已 seeded** 的 id（seeded-only，设计使然），因此在 preset-last 提交顺序下，preset 行的 seeded 注记不会被 re-declare 恢复——它们在下一次 fallbacks apply 时恢复（上游 preset 自声明重新播种）。`llm-fallbacks` 服务消失时 advisory 一次性 latch 会重新武装（inject teardown），因此下一个决策点会重新收敛 mstar 侧；preset 侧是 seeded-only preservation 设计的有文档说明的暂时现象。
- **咨询跳过原因 `no-persona` 亦涵盖 extraction 失败**——在 extraction 期被拒绝的镜像默认（例如含 `{{...}}` 插值风险）会在合并的 declare-outcome 行中以 `no-persona` 呈现（extraction 在风险门之前就返回无可用的 persona）；逐 id 的 extraction 诊断保留在 debug 通道（`mstar/fallbacks-advisory` / `mstar/fallbacks-seeds`）。
