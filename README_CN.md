<div align="center">

<img src="assets/logo.svg" alt="Morning Star Harness" width="96">

# [Morning Star](https://github.com/btspoony/mstar-harness)

Harness Workflow Engine · Agent Plugin

[English](README.md) / 中文

<a href="https://github.com/btspoony/mstar-harness">GitHub</a> · <a href="https://github.com/btspoony/mstar-harness/issues">Issues</a>

[![CI](https://img.shields.io/github/actions/workflow/status/btspoony/mstar-harness/ci.yml?branch=main&style=flat-square&label=CI&labelColor=black)](https://github.com/btspoony/mstar-harness/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)](LICENSE)
[![Version](https://img.shields.io/github/v/release/btspoony/mstar-harness?include_prereleases&sort=semver&label=version&style=flat-square&labelColor=black&color=c4f042)](https://github.com/btspoony/mstar-harness/releases)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-c4f042?style=flat-square&labelColor=black)](INSTALL.md#prerequisites)
[![Last commit](https://img.shields.io/github/last-commit/btspoony/mstar-harness?color=c4f042&labelColor=black&style=flat-square)](https://github.com/btspoony/mstar-harness/commits/main)
[![dshfind](https://dshfind.com/api/badge/btspoony/mstar-harness?lang=zh)](https://dshfind.com/zh/plugins/btspoony/mstar-harness?ref=badge)
[![Greptile: The War on Bugs](https://www.greptile.com/badge.svg)](https://www.greptile.com/?utm_source=oss_badge&utm_medium=readme&utm_campaign=greptile_for_open_source)

[![npm: cli](https://img.shields.io/npm/dt/@mstar-harness/cli?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20cli)](https://www.npmjs.com/package/@mstar-harness/cli)
[![npm: dsh](https://img.shields.io/npm/dt/@mstar-harness/dsh?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20dsh)](https://www.npmjs.com/package/@mstar-harness/dsh)
[![npm: omp](https://img.shields.io/npm/dt/@mstar-harness/omp?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20omp)](https://www.npmjs.com/package/@mstar-harness/omp)
[![npm: opencode-v2](https://img.shields.io/npm/dt/@mstar-harness/opencode-v2?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20opencode-v2)](https://www.npmjs.com/package/@mstar-harness/opencode-v2)

</div>

Morning Star 是一款面向已支持 AI 编程工具的确定性多代理交付框架，覆盖 `dsh`、`omp`、`OpenCode`、`Cursor`、`Kimi Code`、`StepCode`、`Devin`、`ZCode`、`Codex`、`Qoder`、`Antigravity CLI (agy)` 与 `Claude Code`。一次愿望即可驱动并行的 `pm` / `mgr` / `drt` 轨道与专职子代理，跨 worktree 与多仓库交付分层 PR。

![Morning Star 架构：一次愿望经由总控、并行的 pm / mgr / drt 轨道、专职子代理与确定性门禁，在已支持 AI 编程工具上交付分层 PR](assets/hero.zh.svg)

## 核心理念：Goal + Checkpoints + Verification

- **Goal** — 从一次愿望出发，在编写代码前锁定可证伪的 `Goal Contract`、原型基线与验收测试，并按需启用防篡改锁定。
- **Checkpoints** — 按风险选择验证节奏（`final`、`sync-checkpoint`、`async-sidecar`）；在独立 worktree 中运行 `mgr`，在分层 PR 并行推进的同时及早发现偏移。
- **Verification** — 直接单轨工作默认采用 Goal Contract、锁定的失败测试、1 轮有界只读 `verifier` 与 `Review-Once`；确定性引擎校验、运行时 Hooks、可选的自主 `Stop` 循环以及 CI/`CODEOWNERS` 兜底让 `PM Acceptance` 建立在真实证据之上，Coordination Ledger 仅在 `N >= 2` 写者、堆叠迭代或跨会话恢复时启用。

## 安装

可通过各宿主原生插件管理器安装，或在支持 CLI 初始化的宿主上运行 `@mstar-harness/cli init`。完成宿主安装后，运行 `@mstar-harness/cli setup` 获取仓库本地就绪报告，并将宿主无关的 Git hooks 安装到 `.mstar/hooks`。技能默认使用 `full` 层级（全部内置技能目录，包括编排入口 `orche`、`pm`、`pm-iteration`、`mgr`、`mstar-harness-core` 与 `mstar-*` 主题技能）；如需较小的 15 技能 `core` 层级可显式开启（`--level core`、omp 的 `skillTier` 插件设置，或 opencode-v2 / omp 的 `MSTAR_SKILL_LEVEL=core`），被隐藏技能仍可按路径加载。`core` 层级包含六个入口技能（`mstar-prepare`、`mstar-coding-behavior`、`mstar-verification`、`mstar-design-md`、`mstar-design-system` 与 `drt`）加九个辅助技能。默认安装暴露 0 个 MCP tools；用 `--with-mcp`（可选 `--mcp-profile runtime|full`）显式开启。前置要求、作用域与完整校验步骤见 [`INSTALL.md`](INSTALL.md)。

| 宿主 | MCP（需显式 opt-in） | 角色子代理 | 运行时门禁与 Hooks | 跨会话 `orche` | UI |
| --- | :---: | :---: | :---: | :---: | :---: |
| **dsh** | 🔧 Profile | ✅ Agent Teams | ✅ 原生门禁 | 🔧 外部渠道 | ✅ 侧边栏 |
| **omp** | ✅ | ✅ | ✅ 原生协调器 | 🔧 外部渠道 | — |
| **OpenCode** | ✅ | ✅ | ✅ 工具门禁 | 🔧 外部渠道 | — |
| **ZCode** | ✅ | ✅ | ✅ CLI Hooks | 🔧 外部渠道 | — |
| **Cursor** | ✅ | ✅ 可续接 | — | 🔧 外部渠道 | — |
| **Codex** | ✅ | 🔧 CLI 初始化 | — | 🔧 外部渠道 | — |
| **Antigravity（agy）** | ✅ | 🔧 CLI 初始化 + /swarm | — | 🔧 外部渠道 | — |
| **Kimi Code** | ✅ | 🔧 内置 + Swarm | — | 🔧 外部渠道 | — |
| **StepCode** | 🔧 手动配置 | 🔧 角色 / 通用 | — | 🔧 外部渠道 | — |
| **Devin** | 🔧 手动配置 | ✅ CLI / 云端 | ✅ VM 隔离（无 manifest hooks） | 🔧 外部渠道 | — |
| **Qoder** | 🔧 手动配置 | ✅ | ✅ CLI Hooks | 🔧 外部渠道 | — |
| **Claude Code** | 🔧 手动配置 | 🧪 待实测 | — | 🔧 外部渠道 | — |

图例：✅ 宿主支持 opt-in MCP（`--with-mcp`；默认安装暴露 0 个 MCP tools） · 🔧 需初始化 / 手动配置 / 外部 `orche` 渠道（见下表） · 🧪 待实测 · — 共享 `mstar view` 工作台与 CI 兜底。

### 跨会话 `orche` 渠道

| 渠道 | 类型 | 检测 / 寻址 | 适用宿主 | 说明 |
| --- | :---: | --- | --- | --- |
| **Tern（`tern`）** | 🔧 终端复用 | `TERM_PROGRAM=tern` / `$TERN_PANE` | 全部已支持宿主（CLI） | `tern split` / `tern new` 返回 block id；`send paste` + `send keys enter`、`capture` / `wait` / `process`，仅 `close` 创建的 block |
| **tmux（`tmux`）** | 🔧 终端复用 | `$TMUX` / `$TMUX_PANE` | 全部已支持宿主（CLI） | `$TMUX` 优先，否则使用 Tern；`split-window` / `new-window -P -F '#{pane_id}'`、字面量 `send-keys -l` + `Enter`、`capture-pane`，仅对新建对象执行 `kill-pane`（split-window），或通过 `display-message -p -t <id> '#{window_id}'` 取得 `window_id` 后执行 `kill-window`（new-window） |
| **Herdr（`herdr` / `herdr-core`）** | 🔧 终端复用 | `HERDR_ENV=1` / `$HC_TERMINAL_ID` | 全部已支持宿主（CLI） | 分屏 / 后台任务（`hc run --bg`）、`read` / `wait` / `get` |
| **Rex（`rex`）** | 🔧 终端复用 | `$REX_BLOCK` / `rex whoami --json` | 全部已支持宿主（CLI） | 分屏、`block.event` paste / `rex send`、OSC 7501 状态 |
| **Orca（`orca`）** | 🔧 运行时 | `$ORCA_TERMINAL_HANDLE` / `TERM_PROGRAM=Orca` | 全部已支持宿主（`agent launch` / CLI 回退） | 双平面：聊天 + 终端、邮件优先（`orchestration send`）、可选 `worker-start` |

各宿主快速安装（完整参数见 [`INSTALL.md`](INSTALL.md)）：

- **dsh**
  - CLI：`npx @mstar-harness/cli init --target dsh`
  - 原生：`dsh plugin --profile web add @mstar-harness/dsh`
- **omp**
  - CLI：`npx @mstar-harness/cli init --target omp`
  - 原生：`omp plugin install @mstar-harness/omp`
- **OpenCode**
  - CLI：`npx @mstar-harness/cli init --target opencode`
  - 原生：在 [`opencode.json`](INSTALL.md#opencode) 添加 `@mstar-harness/opencode-v2` 后重启
- **ZCode**
  - CLI：`npx @mstar-harness/cli init --target zcode`
  - 原生：添加插件市场 `https://github.com/btspoony/mstar-harness` 并安装 **morning-star-harness**
- **Cursor**
  - CLI：`npx @mstar-harness/cli init --target cursor`
  - 原生：`git clone https://github.com/btspoony/mstar-harness.git ~/.cursor/plugins/local/morning-star-harness` 后重载窗口
- **Codex**
  - CLI：`npx @mstar-harness/cli init --target codex`
  - 原生：`codex plugin marketplace add btspoony/mstar-harness --ref main`，再执行 `codex plugin add morning-star-harness@mstar-repo`
- **Antigravity（agy）**
  - CLI：`npx @mstar-harness/cli init --target agy --scope project`
  - 原生：`agy plugin install https://github.com/btspoony/mstar-harness`
- **Kimi Code**
  - 原生：`/plugins install https://github.com/btspoony/mstar-harness`，然后 `/plugins reload`
- **StepCode**
  - 原生：`/plugin marketplace add btspoony/mstar-harness`，然后 `/plugin install morning-star-harness`；重启
- **Devin**
  - Web：在 **Customize > Plugins** 添加 `btspoony/mstar-harness`
  - CLI：`devin plugins install btspoony/mstar-harness`
- **Qoder** — 从 [Releases](https://github.com/btspoony/mstar-harness/releases) 下载 ZIP（见 [Qoder 配置](INSTALL.md#qoder)）
  - Desktop：在 **Extensions → Plugins → Add Plugins** 导入 ZIP
  - CLI：解压 ZIP，执行 `qoder plugins install <dir>`，然后 `/plugins reload`
- **Claude Code**
  - 原生：`/plugin marketplace add btspoony/mstar-harness`，然后 `/plugin install morning-star-harness@mstar-local`（见 [Claude Code 配置](INSTALL.md#claude-code)）

## 使用

> **单个有界单元从 `drt` 开始，跨会话巡检从 `orche` 开始：** 描述愿望或目标即可先获得只读 Wish Report，随后跨 worktree 与多仓库拉起并巡检并行的 `pm` / `mgr` / `drt` 轨道。单个计划或热修复使用 `pm`，单个有界单元使用 `drt`。

| 身份 | 入口 | 职责 |
| --- | --- | --- |
| `orche` | `orche` skill | 面向 Owner：产出 Wish Report，拉起并巡检并行的 `pm` / `mgr` / `drt` 轨道，汇总进度与证据，针对已确认偏移进行纠偏，中继有界消息，并在确定性门禁全部通过且获得显式 Owner 委托时签发 PR 合并放行。 |
| `mgr` | `mgr` skill | 面向独立验证的持久多 `drt` 编排：异步 shadow 验证、多席位 codebase/PR 审计、多场景 E2E 与跨仓调研。 |
| `pm`（入口：`pm`、`pm-iteration`） | `pm` 或 `pm-iteration` skill | 软件交付生命周期：Prepare、Goal Contract、worktree 隔离、结构化执行派发、`Review-Once` 验证、PM Acceptance、分层 PR 交付、文件原生 `mstar run` 账本与 Run Close Out，并唯一负责 Done 签核。 |
| `drt` | `drt` skill | 单席位执行单个有界单元，止于报告、`AC \| Evidence \| Result` 表或已授权的验证报告。 |

### 交付 lead 入口

| 入口 | 何时 |
| --- | --- |
| `pm` skill | 单个需求或热修复 — 澄清缺口、锁定计划、在功能分支实现，并推进 1 轮有界只读 `verifier`、PM Acceptance 与 Done。迭代规模范围交由 `pm-iteration` 承接。 |
| `pm-iteration` skill | 为完整迭代选择 `pm` 身份 — 在 Phase 1 锁定方向（或通过显式开启及 `S`/`M`/`L`/`XL` 规模全自动运行），交付分层 PR，并完成 iteration-close 与 Run Close Out。 |

### 直达入口

`drt` 在当前会话完成单个有界单元；`/amazing-*` 执行只读分析；`/codebase-*` 执行写入仓库的治理操作。

| 命令 | 何时 |
| --- | --- |
| `/amazing-audit [keywords]` | 只读优先级发现报告；按类别聚焦（`bug`、`security`、`perf`、`tech-debt`、…）或 `prompt` / `harness` 目标模型审计。 |
| `/amazing-pr-review [pr\|branch\|scope] [quick]` | 单席位合并前审查，输出单一结论：`ship it`、`needs fixes`、`blocked` 或 `incomplete`；`default`/`deep`、多席位审查与发布归属 lead 轮次（发布需 Owner 授权）。 |
| `/amazing-test-audit [scope] [quick\|deep] [campaign]` | 只读审计测试面，产出精简、修复、合并或迁移测试的方案。 |
| `/amazing-wish [product\|goal] [constraints]` | 将一个产品设想重写为大胆的 10×/100× 愿望、最低成本可证伪实验与可复用提示词。 |
| `/amazing-e2e-check [environment] [scenarios]` | 在独立的 `external-e2e` 工作流中执行明确请求的浏览器、真机或安装部署场景。 |
| `/amazing-help [question\|topic\|symptom]` | 只读状态感知手册与入口/技能/故障路由。 |
| `/amazing-impact-check [pr\|branch\|scope]` | 只读非 grep 变更爆炸半径分析与 5 级安全实证阶梯。 |
| `/amazing-perf-check [vet\|forensics] [target\|artifact]` | 只读性能评测防伪清单、优化口诀与 trace/实时取证。 |
| `/codebase-comment-cleanup [path\|subsystem] [dry-run]` | 将注释归类为删除 / ADR / issue / 按规范保留；按 PR ratchet 检查改动触及的注释。 |
| `/codebase-arch-governance [path\|subsystem] [dry-run] [rounds N]` | 以闭环验证批次收敛代码库：每批落地一项复杂度最低的改动，迁移全部调用方并移除被替代路径。 |
| `/codebase-test-rebalance [path\|subsystem\|--domain <name>] [dry-run] [rounds N] [--from-audit <report>]` | 以闭环批次将测试再平衡为黑盒契约、本地 Hermetic E2E、不变量与静态约束，配合纵向域去重与防膨胀 V2 治理。 |
| `/codebase-skills-improve [path\|subsystem] [dry-run]` | 审计并压缩 agent 可见文本，把每条要求提升到最强载体。 |

lead 审查轮次在获得 Owner 明确授权时发布 GitHub `COMMENT` 审查；`/amazing-e2e-check` 在明确请求与真实环境授权下运行。完整参数与归属 skill 见 [`docs/commands.md`](docs/commands.md)，`mstar-feedback` 可按需导出单个任务的脱敏反馈报告（见 [角色与技能](docs/runtime-reference.md#roles-and-skills)）。

### 内置辅助技能

以下 9 个独立的零仪式辅助技能按需加载，不产生计划行、生命周期或 store 记录（在适用处由标准工作流直接引用）：

| 技能 | 适用场景 |
| --- | --- |
| `grill-me` | 逐分支盘问方案或设计，直至消除歧义并达成共识。 |
| `bro` | 用直白的人话重写上一条消息，去除术语堆砌。 |
| `ketchup` | 汇总本会话自上次回复以来的变化，并列出待决策项。 |
| `teach` | 用浅显语言串讲某次改动、模块或子系统的工作原理。 |
| `why` | 给出代码、决策或阈值“为何如此”的带引用溯源与权衡。 |
| `reframe` | 引入相邻领域的专业词汇，并用其重新描述当前问题。 |
| `sharpen` | 让任务更深而不是更大，然后重写提示词。 |
| `unslop` | 去除文本、文档或 PR 描述中的 AI 腔与模板化表达。 |
| `technical-writing` | 分层技术写作规范（Diátaxis、Google 风格、STE、Global English）。 |

第三方来源归属（含 `pstack`）见 [`ATTRIBUTION.md`](ATTRIBUTION.md)。

## 工作流

![Morning Star 工作流：一次愿望展开为带 Checkpoints 与 Verification 的并行轨道，各分层 PR 合并后完成整链证明并由 Run Close Out 归档运行账本](assets/workflow.zh.svg)

- 在本地打开 `assets/workflow.zh.html`，交互式浏览从愿望到并行轨道、Checkpoints、Verification、分层 PR 与 Run Close Out 的完整流程。
- 开发计划依次完成 Prepare（`Goal Contract`、原型与测试先行）、`Review-Once` 验证、基于真实证据的 **PM Acceptance** 与显式合并授权（`owner-gated`、`reviewed-auto` 或 `reviewed-bot`），在验证合并与 Run Close Out 后收尾；多轨运行在 `{HARNESS_DIR}/runs/<run-id>/` 维护文件原生账本（`mstar run init|track|status|land|archive`），Direct Contract 单轨任务永不创建 `runs/`。
- 确定性引擎在 `.mstar/` 内校验状态流转、分支与 worktree 对齐以及派发门禁，并与可选的 `enforcement: hard`、运行时 Hooks 及仓库 CI 协同工作。

## 审查工作台与过程文档语言

### 审查工作台（`mstar view`）

在单个本地、Tailscale 或局域网端口审阅 `Goal Contract`、沙箱交互原型、`Base` 与 `CP` 并排视觉证据以及 Steering Memo。统一顶栏模式段可在 `Review & Artifacts`、`Issues` 与 `Milestones` 之间切换，其中 Issues 与 Milestones 面板为只读。`view serve --embed=sidebar|panel` 为宿主渲染紧凑嵌入界面，`--frame-ancestors <origins>` 将可嵌入框架限制为 `'self'` 或显式同站来源，`--bundle <path>` 以只读方式提供已验证的 artifact bundle。聚焦链接 `/p/...` 只打开目标包，仅列出该包内的 Markdown、图片和 HTML 原型文件。作者编写的 Owner 问题以 `goal-contract.md` frontmatter `decisions[]` 为单一事实来源，由 `mstar view decisions --pending --bundle <id>` 镜像；Owner 决策追加写入 `owner-decisions.md`，再由 Agent 经 `mstar view decisions` 读取。

| 决策与修订审批 | 并排视觉证据对比 |
| :---: | :---: |
| ![mstar view 中文决策与修订审批面板，展示 notes:2099-01-01/checkout-redesign 的 goal-contract.md（含 frontmatter decisions）、推荐选项、批准 r2+p2、要求修改与仅追加写入 owner-decisions.md 提示](assets/view-approval.zh.png) | ![mstar view 中文 Base 与 CP1 并排视觉证据对比，展示 evidence:2099-01-01-checkout-verify 的 on-track 状态、captured 基线状态、提交 4e8a91c 与摘要预览](assets/view-evidence.zh.png) |

```bash
mstar-harness view serve --bind tailscale --target <bundle-or-file>
mstar-harness view decisions
```

选项、安全边界、聚焦深链与回执格式见 [`docs/commands.md#review-packet-workbench-mstar-view`](docs/commands.md#review-packet-workbench-mstar-view)。

### 双轨过程文档语言（`harness config`）

Git 跟踪的代码、文档和提交记录由 `.mstarc` 配置为英文。本地 `.mstar/` 过程文档、`mstar verify` 摘要和 `mstar view` 默认界面语言可在全局 `~/.mstar/config.ini` 或项目 `.mstar/config.ini` 中设为中文。传入 `en` 切回英文，传入 `auto` 按偏好链自动解析。

```bash
mstar-harness harness config --scope global --process-lang zh
```

优先级链、`harness paths` 输出和写入安全规则见 [`docs/commands.md#process-language-configuration-mstar-harness-config`](docs/commands.md#process-language-configuration-mstar-harness-config)。

### Decision OS 与项目技能

四个 Git 跟踪语料承载长期项目文档：知识（`{KNOWLEDGE_DIR}`）、规格（`{SPECS_DIR}`）、ADR（`{ADR_DIR}`）与决策（`{DECISIONS_DIR}`——原则、目标、自治层级与先例，按 `.mstarc` `decisions_dir` 或 `.agents/decisions/` → `docs/decisions/` 候选链解析）。用 `mstar harness init --decisions` 播种静态 `project-decision` 路由技能与 `{DECISIONS_DIR}` 初始文档（`--refresh-skills` 同时覆盖内置静态 `.agents/skills` 模板），用 `mstar lint --type decisions` 校验（`decisions.sync-commit-stale` 与 `repo-skills.sync-commit-stale` 为非阻塞 exit-`0` 提示；`sync_commit` 缺失或无效仍以 exit `1` 失败），并用 `mstar audit health` 与 `mstar audit decision-eval` 执行只读语料健康与近似决策校准检查。`mstar harness sync-agents --apply` 刷新根目录 `AGENTS.md` 的 `mstar:repo-skills` 索引块；`mstar design-md init-skill` 播种只读的 `design-system` 项目技能（`.agents/skills/design-system/SKILL.md`）并刷新已存在的标记块。

```bash
mstar-harness harness init --decisions     # 播种 project-decision 路由 + {DECISIONS_DIR}
mstar-harness audit health                 # 只读决策语料健康检查
mstar-harness audit decision-eval --help   # init | lint | score 校准模式
mstar-harness design-md init-skill         # 播种 .agents/skills/design-system/SKILL.md
mstar-harness harness sync-agents --apply  # 更新 AGENTS.md 的 mstar:repo-skills 块
```

## 计划看板、多模式 Issues 与本地工作台

辅助跟踪机制与 `orche` 及 Goal/Checkpoints/Verification 协同运行：顶层 `mstar planboard show|add|done|prune` 维护 `{HARNESS_DIR}/planboard.md` 中的短期优先级指针（`planboard.md` / 按天笔记 / `collaboration.db` 三层记忆架构的第一层），仓库级 Issues 与里程碑协同支持 `local`、`mirror` 与 `remote` 三种模式。GitHub 或 Linear 同步由 `mstar issue-sync pending|apply|ingest` 为 `local` 与 `mirror` 检出执行宿主中介的一步式同步，`pending --bundle <bundle.tar.gz>` 可在 issue 标记中追加可选的 Artifact Bundle 指针。在 `remote` 模式下，绑定的 provider 是权威来源，本地数据库只是只读观察缓存。运行 `mstar-harness view serve` 并打开输出的 `127.0.0.1` URL，即可查看工作台与只读协作视图（Issues 与 Milestones）（[`docs/runtime-reference.md#cli-contract`](docs/runtime-reference.md#cli-contract)）。

## 命令行、MCP 与 CI Lint

通过 `--help` 与机器可读 schema 直接查看命令参数与恢复路径，使用 `harness report` 生成脱敏问题草稿，仅在显式 opt-in 时接入 stdio MCP 服务。默认遵循 CLI-First：`init`/`setup` 与默认宿主包暴露 0 个 MCP tools（`--with-mcp` 与可选 `--mcp-profile runtime|full` 写入宿主启动配置）；`mstar mcp` 命令仍可直接使用，其默认 `runtime` profile 将六个控制平面族 `status`、`run`、`planboard`、`verify`、`view` 与 `schema` 发布为六个折叠工具（`mstar_status`、`mstar_run`、`mstar_planboard`、`mstar_verify`、`mstar_view`、`mstar_schema`），`--profile full` 在此基础上增加其余命令族与维护动作。见 [`INSTALL.md#installing-the-mcp-tools`](INSTALL.md#installing-the-mcp-tools) 与 [`docs/runtime-reference.md#mcp`](docs/runtime-reference.md#mcp)：

```text
mstar-harness --help                        # 命令族
mstar-harness issue close --help            # 单个动词的选项与 payload 字段
mstar-harness schema --command issue.close  # 同一份契约的机器可读 JSON
mstar-harness run --help                    # init、track、status、land、archive（文件原生运行账本）
mstar-harness planboard --help              # show、add、done、prune（{HARNESS_DIR}/planboard.md）
mstar-harness verify --help                 # init、packet、record、resolve-memo、status、lock-tests、unlock-tests、bootstrap、doctor、journey
mstar-harness lint --help                   # --type <type>（code、markdown、adr、specs、knowledge、decisions、design-md、repo-skills 等）与 diff 检查
mstar-harness harness report                # 脱敏问题报告草稿
```

```json
{
  "mcpServers": {
    "morning-star": { "command": "npx", "args": ["@mstar-harness/cli", "mcp"] }
  }
}
```

在 job 级引用可复用 CI lint workflow（完整输入与检查命令见 [`docs/reusable-lint-workflow.md`](docs/reusable-lint-workflow.md)）：

```yaml
jobs:
  lint:
    uses: btspoony/mstar-harness/.github/workflows/lint.yml@v7
    with:
      checks: code
      version: "<X.Y.Z>"  # 与 @v7 对应的精确发布版本
```

## 文档

- [`docs/runtime-reference.md`](docs/runtime-reference.md) — 组件、存储布局、角色与技能、CLI 及 MCP 参考。
- [`INSTALL.md`](INSTALL.md) — 已支持宿主的安装与校验说明，以及 `harness report` 用法。
- [`docs/commands.md`](docs/commands.md) — 直接命令（`amazing-*`、`codebase-*`）与 skill 入口（默认暴露全部内置技能；显式 `core` 为六入口技能加九辅助技能的 15 技能层级）。
- 可移植 Artifact Bundle（`mstar artifact pack|verify|unpack`）、只读偏移挖掘器（`mstar audit drift`）与提示词转技能草稿（`mstar skill-draft generate|promote`）见 [`docs/commands.md`](docs/commands.md)。
- [`docs/reusable-lint-workflow.md`](docs/reusable-lint-workflow.md) — 完整调用工作流、输入参考、检查命令与故障排查。
- [`CONCEPTS.md`](CONCEPTS.md) — 跨 skills 与文档共享的 harness 术语表。
- 更新说明：[`CHANGELOG.md`](CHANGELOG.md) / [`CHANGELOG_CN.md`](CHANGELOG_CN.md)。CLI 参数：**`mstar-use-cli`** skill。维护者：[`AGENTS.md`](AGENTS.md)。

## 版本迁移

升级指南见 [`docs/migration-7.0.md`](docs/migration-7.0.md)（6 系列 → 7.0 clean-cut 变更与升级路径）、[`docs/migration-6.0.md`](docs/migration-6.0.md)（5.0 → 6.0 变更与升级路径）、[从 5.0 升级](INSTALL.md#upgrading-from-the-5-series)（命令对照与升级检查）与 [`docs/migration-5.0.md`](docs/migration-5.0.md)（5.0 之前版本的审查迁移）。
7.0 升级检查清单见 [从 6 系列升级](INSTALL.md#upgrading-from-the-6-series)。

## 许可

MIT，见 [LICENSE](./LICENSE)。
