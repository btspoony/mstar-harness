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
[![npm: opencode](https://img.shields.io/npm/dt/@mstar-harness/opencode?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20opencode)](https://www.npmjs.com/package/@mstar-harness/opencode)

</div>

Morning Star 为你在用的 AI 编程工具带来一套交付流程 —— 支持 dsh、omp、OpenCode、Cursor、Kimi Code、StepCode、Devin、ZCode、Codex、Qoder 与 Antigravity CLI（`agy`）。你描述需求，四身份体系（`orche`、`mgr`、`pm`、`drt`）负责路由：`orche` 跨会话统筹，`mgr` 编排持久多席位非交付工作，`pm` 负责交付生命周期与验收，`drt` 完成单个有界单元。需求、架构、实现、审查、验收、审计各自有专属角色负责。

**为什么用它**

- **从请求到 PR** —— 描述一次需求即可：交付中层 `pm` 维护计划、召集合适的专职角色，并推进到 PR；工作中断时，计划里记录了进度，方便之后继续。
- **四身份正交分层，而不是一段超长 prompt** —— `orche` 跨会话统筹，`mgr` 编排非交付多席位工作，`pm` 负责交付，`drt` 完成单席位有界单元；纯领域方法按需加载。
- **留下可审计的轨迹** —— 计划、发现、审查报告与决策都记录在仓库的 harness 目录里，而不只是留在对话中。

![Morning Star Harness 在 dsh 中：PM 写出计划、executor 在功能分支上实现、三个独立 QC 席位审查、PM Acceptance 逐条标准映射证据，右侧栏「晨星工作流」面板列出未关闭项与问题走势](packages/dsh/docs/preview.zh.svg)

## 安装

可通过宿主自带的插件管理器安装，或在支持时使用本 CLI 的 `init` 流程；Kimi、StepCode、Devin 与 Qoder 仅支持原生安装。原生命令只装插件本身。完整选项、路径布局与各宿主说明见 [`INSTALL.md`](INSTALL.md)。

- **dsh（DeepSeek Harness）** —— 需要 PATH 上有 `dsh` CLI
  - CLI：`npx @mstar-harness/cli init --target dsh`
  - 原生：`dsh plugin --profile web add @mstar-harness/dsh`
- **omp** —— 需要已安装 `omp` CLI
  - CLI：`npx @mstar-harness/cli init --target omp`
  - 原生：`omp plugin install @mstar-harness/omp`
- **OpenCode**
  - CLI：`npx @mstar-harness/cli init --target opencode`
  - 原生：`@mstar-harness/opencode-v2`；写入 [`opencode.json`](INSTALL.md#opencode) 的插件列表后重启 OpenCode
- **Cursor** —— 需要 `git`
  - CLI：`npx @mstar-harness/cli init --target cursor`
  - 原生：`git clone https://github.com/btspoony/mstar-harness.git ~/.cursor/plugins/local/morning-star-harness`，然后 **Developer: Reload Window**
- **Kimi Code** —— 无 CLI target
  - 原生：`/plugins install https://github.com/btspoony/mstar-harness`，然后 `/plugins reload`
- **StepCode** —— 仅原生安装，无 CLI target
  - 原生：`/plugin marketplace add btspoony/mstar-harness`，然后 `/plugin install morning-star-harness`；重启后检查 `/mcp`
- **Devin** —— 仅原生安装，无 CLI target
  - 原生：在 **Customize > Plugins** 添加 `btspoony/mstar-harness`，或执行 `devin plugins install btspoony/mstar-harness`
- **ZCode**
  - CLI：`npx @mstar-harness/cli init --target zcode`
  - 原生：ZCode **插件市场 → 添加插件市场**，输入 `https://github.com/btspoony/mstar-harness`，再安装 **morning-star-harness**
- **Codex** —— 需要 `codex` CLI
  - CLI：`npx @mstar-harness/cli init --target codex`
  - 原生：`codex plugin marketplace add btspoony/mstar-harness --ref main`，再执行 `codex plugin add morning-star-harness@mstar-repo`
- **Qoder** —— 从 [Releases](https://github.com/btspoony/mstar-harness/releases) 下载 Qoder ZIP 并安装对应版本的 CLI，见 [Qoder 配置](INSTALL.md#qoder)
  - Desktop：在 **Extensions → Plugins → Add Plugins** 导入 ZIP
  - CLI：解压 ZIP，执行 `qoder plugins install /path/to/extracted-plugin`，然后 `/plugins reload`
- **Antigravity CLI（`agy`）** —— 需要 `agy` CLI
  - CLI：`npx @mstar-harness/cli init --target agy --scope project`
  - 原生：`agy plugin install https://github.com/btspoony/mstar-harness`

从既有的 pre-5.0 安装升级是一次经审查的 cutover，而不是安装器的一步；请遵循 [`docs/migration-5.0.md`](docs/migration-5.0.md)。5.0 线安装的升级方式：先完成在途工作，旧命令对照与升级前后的检查见 [从 5.0 升级](INSTALL.md#upgrading-from-5x)。从 5.0 升级到 6.0 的破坏性变更、行为变化与升级路径见 [`docs/migration-6.0.md`](docs/migration-6.0.md)。

## 使用

> **推荐：** 通过 `orche` 驱动非平凡工作。在 omp 上用 `/skill:orche <请求>` 开始（各宿主写法见下表）。功能或需求类提示会先产出只读 Wish Report 并停下等待你的决定 —— 无需 `wish` 关键字。单个小计划或 hotfix 用 `pm`，单个有界单元用 `drt`。

四身份构成 Layer 0 权责层级。通过匹配工作的 skill 入口加载 `mstar-harness-core` 与入口契约。

| 身份 | 入口 | 职责 |
|------|------|------|
| `orche` | `orche` skill | 直面 Owner：拉起并巡检 `pm` / `mgr` / 独立 `drt` 会话，汇总进度与证据，确认 drift 时纠偏，中继有界消息。不编辑产品分支、不写 store plan 行、不执行 merge 或签核 Done；默认拒绝 PR merge 签核，仅在显式记录的 Owner opt-in 委托下于确定性门禁全部通过后可签发 PR Merge Sign-Off。 |
| `mgr` | `mgr` skill | 持久多 `drt` 非交付编排：异步 shadow 验证、多席位 codebase/PR 审计、多场景 E2E、跨仓调研。不改产品分支、不写研发执行行、不签 merge/Done。 |
| `pm` / `pm-iteration` | `pm` 或 `pm-iteration` skill | 软件交付生命周期：Prepare、Goal Contract、功能分支、SDD 派发、QC、PM Acceptance、PR 交付、Workflow Close Out。唯一 plan 执行行与 Done 写入者。 |
| `drt` | `drt` skill | 单席位完成一个有界单元；零二次派发。 |

各宿主进入 lead 入口的写法：

| 宿主 | 进入 lead 入口 |
|------|----------------|
| dsh | `pm` skill（或 `orche` / `mgr` skill） |
| omp | `/skill:pm`（或 `/skill:orche`、`/skill:mgr`） |
| OpenCode | `Project Manager` agent，或 `/pm` |
| Cursor | `/pm` |
| Kimi Code | 会话自动加载，或 `/skill:pm` |
| StepCode | `/skill:pm` |
| Devin | `/morning-star-harness:pm` |
| ZCode | `/morning-star-harness:pm` |
| Codex | `/pm` |
| Qoder | `/morning-star-harness:pm` |
| Antigravity CLI（`agy`） | `/pm` |

### 交付 lead 入口

`pm` 与 `pm-iteration` 负责交付生命周期：状态机、独立 QC、PM Acceptance、交付链与 Done。

| 入口 | 何时 |
|------|------|
| `pm` skill / `/pm` | 一个具体请求或 hotfix —— 澄清缺口、写计划、在功能分支上走完 实现 → 独立 QC → 验收 → 完成。`/pm` 停在迭代范围并指向 `pm-iteration`。 |
| `pm-iteration` skill | 一次迭代：默认 Phase 1 交互式方向锁定，随后执行（含分层 PR）、iteration-close 与 Workflow Close Out；也可恢复已锁定迭代；显式选择自主模式或 `scale`（`S`/`M`/`L`/`XL`）时全程自动。 |

一次迭代只有走完 Workflow Close Out 才算结束。`orche` 提供顶层跨会话总控，`mgr` 负责持久多 `drt` 非交付工作；二者都是 skill 入口，不是斜杠命令。

### direct 入口

`drt` 在接收它的会话里完成一个有界单元并停下：停在报告、`AC | Evidence | Result` 表（写代码前先公布验收标准）或已授权验证报告。它不登记 plan、不签 Done、不跑交付链、不派发第二席位。需要多个 plan、迭代、交付、合并授权或独立多席位交付评审时使用 lead 入口；持久多席位非交付工作归属 `mgr`。

`/amazing-*` 与 `/codebase-*` 是同一个 direct 模式：`amazing-*` **不写仓库**；`codebase-*` **会写仓库**。

| 命令 | 何时 |
|------|------|
| `/amazing-audit [keywords]` | 只读优先级发现报告；按类别聚焦（`bug`、`security`、`perf`、`tech-debt`、…）或 `prompt` / `harness` 目标模型审计。 |
| `/amazing-pr-review [pr\|branch] [quick\|default\|deep]` | 单席位合并前审查，给出唯一结论：`ship it`、`needs fixes`、`blocked`，或派生 `incomplete`；独立多席位审查与发帖归 Owner 授权的 lead 轮次。 |
| `/amazing-test-audit [scope] [quick\|deep] [campaign]` | 对测试面做只读审计 → 产出删除、修复、合并或迁移测试的计划。 |
| `/amazing-wish [product\|goal] [constraints]` | 把产品愿望重写为 10 倍/100 倍愿望与最便宜的可否证实验，并给出可复用提示词 —— 不做实现。 |
| `/amazing-e2e-check [environment] [scenarios]` | 在独立 `external-e2e` workflow 中运行明确要求的浏览器、真机或安装部署场景。 |
| `/codebase-comment-cleanup [path\|subsystem] [dry-run]` | 把注释归入 删除 / ADR / issue / 保留并定型；按 PR ratchet 只读取 diff 触及的注释。 |
| `/codebase-arch-governance [path\|subsystem] [dry-run] [rounds N]` | 以闭环批次收敛代码库：每批只做复杂度最低的一项改动，迁移全部调用方，删除被替代路径。 |
| `/codebase-skills-improve [path\|subsystem] [dry-run]` | 审计并压缩 agent 可见文本，把每条要求提升到最强载体。 |

两条边界：直接 `/amazing-pr-review` 入口从不发帖，lead 审查轮次仅在 Owner 明确授权对该 PR 发布时才发 GitHub `COMMENT` review（从不 approve、request changes 或 merge）；`/amazing-e2e-check` 只在明确请求时运行，真实环境步骤需明确授权。参数与归属 skill 见 [`docs/commands.md`](docs/commands.md)。`mstar-feedback` 按请求导出一个任务的脱敏反馈报告；见 [`docs/runtime-reference.md`](docs/runtime-reference.md#roles-and-skills)。

## 工作流

![分层交付：从执行到 Workflow Close Out — 层 PR 与执行并行，只有 close-delta 层依赖 close，所有必需层合并后整链证明，最后 Workflow Close Out](assets/workflow.zh.svg)

交互版是 `assets/workflow.zh.html`；GitHub 只显示源码，请在本地打开。层 PR 与执行并行；只有 close-delta 层依赖 close；所有必需层合并后整链证明，最后 Workflow Close Out。

单计划和迭代共用 [Prepare](skills/mstar-prepare/SKILL.md)。开发前，交付中层 `pm` 与用户确认目标、展示方案，再检查验收标准能否识别错误结果。单计划可以直接展示命令行交互或 API 样例；迭代内各计划复用共同原型，只补各自的缺口。Hotfix 保留压缩路径。

**development** 交付让每个 plan 走完 plan 级 QC —— 席位由本轮声明选出：默认一个，每个具名风险追加拥有该焦点的席位，完整三席仅是带 owner 与理由的显式 override；task 级 review 只由声明的 handoff 或受保护风险触发 —— 再由 **PM Acceptance** 唯一验收：每条标准映射到真实证据，QC 批准本身不是证明。已确认但未修复的问题仍作为 issue 跟踪。

迭代先与你锁定方向，对承接的每个 plan 跑一遍上述循环，执行期间按层发布 PR，最后统一收尾；不跑迭代时只为一个 plan 执行。验证或 report-only 交付物在约定完成条件时结束，没有 PR 或合并。plan 完成、merge-ready 与已合并是三件不同的事：只有核实合并并走完 Workflow Close Out，交付才结束。是否合并是单独的授权 —— `owner-gated`、`reviewed-auto`（当前 head 上有 settled、已 posted 的 `ship it`）或 `reviewed-bot`（挂载 bot 在该 head 上最新一次过门 review；未记录 policy 会回到 Phase 1）。分支清理是收尾之后的显式动作。

引擎校验可机械校验的部分：状态流转、分支与 worktree 对齐、派发前置条件、plan 与 issue 记录。托管执行要求可达的 engine —— `PATH` 上的 `mstar` CLI 或插件自带的 engine 运行时 —— 因此没有 engine 的工作区会收到拒绝及其引导恢复流程，而不是以无 engine 方式运行。默认 advisory，除非设置 `enforcement: hard`；能否真正阻断取决于宿主。过程状态存放在 `.mstar/`，由 scaffold 的规范 `.gitignore` 片段忽略；安装器不改动 `.gitignore`。

## Dashboard：本地看板

在本机 `127.0.0.1` 上提供的本地页面：在同一个界面里查看未解决问题、仓库 milestone、issue 走势与执行进展，对应你启动它时所在的仓库。页面有 Issues、Workflows、Iterations、Milestones 和 Overview；在 Issues 中可以搜索和筛选、打开单条 issue 的已记录历史，并查看 issue 走势 —— 捕获与退役（captured vs retired）的累计趋势。读取不产生副作用；milestone 修改通过页面上唯一一条带 revision 守卫的写入路径完成。

```text
mstar-harness dashboard
```

命令打印一行 JSON。打开其中的 `data.url`（`http://127.0.0.1:` 加上它实际绑定的端口），按 Ctrl-C 停止。`--port` 和 `--open` 都是可选的；省略 `--port` 时由操作系统选择端口。页面不会推送实时更新。

细节见 [`docs/runtime-reference.md`](docs/runtime-reference.md#cli-contract)。

## MCP

在支持 MCP 的编程工具中，可以查看 issue、roadmap 和 workflow，并调用对应的 CLI 操作与检查，而不必编写 shell 命令。`mstar-harness mcp` 是本包中的 stdio 服务。它遵守与 CLI 相同的规则 —— 不是一项新权限 —— 也没有单独的 MCP 包。

安装之后，宿主通常已经带有启动配置，见 [`INSTALL.md`](INSTALL.md#installing-the-mcp-tools)。带静态 JSON 配置的宿主使用下面这种形式（`npx` 使用 PATH 上的 Node 执行该 bin，见 [安装前置要求](INSTALL.md#prerequisites)）。不要把它粘贴到宿主已经写好的文件上。OpenCode 不读取静态文件 —— 它的插件通过 `config` hook 注入该服务。dsh 是例外：自带的配置行在 profile 包含 `@deepseek-ai/dsh-mcp-client` 之前不会生效（`dsh plugin --profile web add @deepseek-ai/dsh-mcp-client`）。

```json
{
  "mcpServers": {
    "morning-star": {
      "command": "npx",
      "args": ["@mstar-harness/cli", "mcp"]
    }
  }
}
```

命令细节见 [`docs/runtime-reference.md`](docs/runtime-reference.md#mcp)。

## 四层技能架构与角色

Layer 0 执行身份：`orche` → `pm` / `pm-iteration`（交付）或 `mgr`（非交付编排）→ `drt`（叶执行）。唯一权限矩阵在 `mstar-dispatch-gates`；入口契约在 `mstar-harness-core/references/entry-contract.md`。

Layer 1 派发与通道：一个权限矩阵加一份跨会话通道契约（`orche/references/channel.md`），覆盖拉起、发送、读取、超时/重试、只读巡检与清理，适配各受支持载体。

Layer 2 交付生命周期：`pm` / `pm-iteration` 负责 Prepare → Execute → QC → PM Acceptance → 交付 → Workflow Close Out。验证以正交两轴声明：`verification_surface`（`visual` | `behavioral` | `none`）× `verification_cadence`（`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`）；策略见 `mstar-phase-gates/references/verification.md`。

Layer 3 纯领域方法：`mstar-verification`、`mstar-audit`、`mstar-wish`、`mstar-coding-behavior`、`mstar-design-md`、`mstar-design-system`、`mstar-doc-corpus`、`mstar-knowledge`、`mstar-prose`、`mstar-solution-options`、`mstar-skill-authoring`、`mstar-feedback` 与 `mstar-e2e` 生命周期无关，按需作为方法加载，不携带权限。

角色目录：

| Agent ID | 职责 |
|----------|------|
| `project-manager` | 交付生命周期编排、路由、PM Acceptance 与唯一 Done 签署 |
| `prototyper` | 探索用户路径，制作原型，提取组件测试输入 |
| `verifier` | 只读核对用户目标、原型还原度与证据充分性 |
| `architect` | 架构与技术契约 |
| `fullstack-dev` / `fullstack-dev-2` | 后端主导实现 / 第二并行轨 |
| `frontend-dev` | UI、交互、前端性能 |
| `code-reviewer` | SDD per-task 审查；codebase audit |
| `qc-specialist` / `-2` / `-3` | QC 三审 |
| `ops-engineer` | 部署、监控、基础设施、E2E 执行 |
| `writing-specialist` | 文档、小说、文案、脚本 |
| `prompt-engineer` | prompt / skill / rule |

角色遵循 `mstar-*` skills。验收流程见 [`mstar-roles/references/project-manager/acceptance.md`](skills/mstar-roles/references/project-manager/acceptance.md)。

## CI lint 工作流

完整的调用 workflow、输入参考、语料配置与故障排查见[可复用 lint workflow 指南](docs/reusable-lint-workflow.md)。

消费方仓库用一个 job 即可在自己的 CI 中运行这些 lint 检查，每个违规都会产生一条 GitHub annotation：

```yaml
jobs:
  lint:
    uses: btspoony/mstar-harness/.github/workflows/lint.yml@v5
    with:
      checks: code      # 逗号分隔的下表子集
      version: 5.0.2    # 已发布的 @mstar-harness/cli 确切版本
```

`uses:` 写在 job 上而不是 step 上 —— 可复用 workflow 只能在 job 级引用。

`--annotations` 在 CLI 中默认关闭：普通的 `mstar lint` 不输出任何 `::error` 行，envelope、退出码与 stderr 计数行都保持不变。本 workflow 会打开它，因为输入项 `annotations` 的默认值是 `true`；传 `annotations: false` 即恢复普通运行。该开关只是在 stderr 上为每个违规追加一条 `::error file=<path>,line=<n>` workflow 命令，且绝不会为没有行号的违规编造 `line`。`--profile` / `--annotations` 是 `mstar lint` 的公开选项，workflow 只在所钉住的 CLI 列出它们时才传递（对较旧 CLI 会输出一条 notice 记录降级）。

| 输入 | 默认 | 含义 |
|------|------|------|
| `checks` | 必填 | `code`、`adr`、`specs`、`knowledge`、`skill`、`markdown` 的逗号分隔子集 |
| `version` | 必填 | 已发布的 CLI 确切版本（`X.Y.Z` 或预发布 `X.Y.Z-<ident>`）。调用会拉取 `v<version>`，当该 tag 的 peeled commit 与 `job.workflow_sha` 不同即失败；guard 不直接比较版本新旧或预发布状态。较旧版本通常因为 tag 指向另一提交而失败；同一提交上的多个 tag 可以通过。`@v5` 应跟踪当前稳定版。 |
| `profile` | `generic` | `generic` 或 `mstar` |
| `target` | `.` | 仅 `code`、`skill` 与 `markdown` 的目标；`adr`、`specs` 与 `knowledge` 通过 CLI 解析自己的语料目录 |
| `strict` | `false` | `false` 对照 merge base 判定本次变更（checkout `fetch-depth: 0`）；`true` 判定整个语料 |
| `annotations` | `true` | 每个违规输出一条 `::error` annotation |

每个选中的检查按此顺序运行一条 `mstar-harness lint` 命令，第一个失败即让 job 失败（仅当 `strict` 为 `false` 时带 `[--diff-base <base>]`）：

| 检查 | 命令 |
|------|------|
| `code` | `mstar-harness lint <target> --type code [--diff-base <base>]` |
| `adr` | `mstar-harness lint --type adr [--diff-base <base>]` |
| `specs` | `mstar-harness lint --type specs [--diff-base <base>]` |
| `knowledge` | `mstar-harness lint --type knowledge [--diff-base <base>]` |
| `skill` | `mstar-harness lint <target>/SKILL.md --type skill [--diff-base <base>]` —— `target` 必须指向一个 skill 目录；该检查只检查该目录下的 `SKILL.md` |
| `markdown` | `mstar-harness lint <target> --type markdown [--diff-base <base>]` |

消费方没有的语料就是一次普通失败，因此只选择自己拥有语料的检查。

## 命令行

`mstar-harness` CLI 覆盖会话之外的事务：issue、roadmap、工作流状态、各类校验、看板与 MCP。

- **直接问命令本身。** `--help` 会列出命令期望的输入；对 issue 的写操作，它还会逐条列出 payload 字段的类型，以及必填还是仅在特定处置方式下必填。用法被拒绝时，它会说明发现的问题、该看哪条 help，以及如何恢复。

```text
mstar-harness --help                        # 命令族
mstar-harness issue close --help            # 单个动词的选项与 payload 字段
mstar-harness schema --command issue.close  # 同一份契约的机器可读 JSON
```

- `mstar-harness report` 生成离线、脱敏的 GitHub issue 报告草稿，供你检查后再提交。

宿主接入、issue 与 roadmap 命令族，以及这些界面背后的细节，见 [`docs/runtime-reference.md`](docs/runtime-reference.md)。

## 文档

- [`docs/runtime-reference.md`](docs/runtime-reference.md) —— 组件、存储布局、四层架构、角色与技能、CLI 与 MCP 参考。
- [`INSTALL.md`](INSTALL.md) —— 各宿主的安装与校验，以及 `report` 命令的完整说明。
- [`docs/commands.md`](docs/commands.md) —— 八个直接斜杠命令（`amazing-*`、`codebase-*`）与 skill 入口（`orche`、`mgr`、`pm`、`pm-iteration`、`drt`）：参数、适用场景、归属 skill。
- [`docs/migration-5.0.md`](docs/migration-5.0.md) —— 从 4.9 线升级到 5.0：破坏性变更、cutover 阶梯与拒绝恢复。
- [`docs/migration-6.0.md`](docs/migration-6.0.md) —— 从 5.0 升级到 6.0：破坏性与行为变更、升级路径与恢复。
- [`CONCEPTS.md`](CONCEPTS.md) —— harness 在 skills 与文档中使用的术语表。
- 更新说明：[`CHANGELOG.md`](CHANGELOG.md) / [`CHANGELOG_CN.md`](CHANGELOG_CN.md)。CLI 参数：**`mstar-use-cli`** skill。
- 维护者：[`AGENTS.md`](AGENTS.md)。

## 许可

MIT，见 [LICENSE](./LICENSE)。
