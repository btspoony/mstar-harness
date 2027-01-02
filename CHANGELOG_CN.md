# 更新日志

本仓库 harness 各发布面版本一致，详见 [CHANGELOG.md](CHANGELOG.md)。

各包独立日志：[packages/cli/CHANGELOG.md](packages/cli/CHANGELOG.md)、[packages/opencode-v2/CHANGELOG.md](packages/opencode-v2/CHANGELOG.md)、[packages/engine/CHANGELOG.md](packages/engine/CHANGELOG.md)。

## [Unreleased]

## [7.3.0] - 2027-01-02

### Added

- 在运行时能力协议中新增 **Slot 6（`Native Team / Swarm Coordination`）**（覆盖 `skills/mstar-host/SKILL.md`、`skills/mstar-host/references/capability-protocol.md` 及 `scripts/package-qoder-plugin.ts` 的 Qoder 打包投影），在 `dsh`、`kimi`、`agy` 间统一 `activation`、`visibility`、`recursion_control` 与 `workspace_ownership` 不变量。
- 扩展 `detectHost`（`packages/engine/src/kernel/host.ts`），在保持行序的前提下识别 `agy` 的 swarm 与 workflow 信号（`swarm`、`post_message`、`read_board`、`swarm_wait`、`run_workflow`）。
- 在 `skills/mstar-host/references/hosts/agy.md` 中补齐三原语分工（`invoke_subagent`、`/swarm`、`run_workflow`）、`user-swarm-only` 显式开启、盲测 `verifier` 隔离、配额与非 SSOT 面板陷阱以及 `share`/`branch` worktree 规则；同步对齐 `dsh.md`、`kimi.md`、`skills/orche/references/channel.md`（区分跨会话 `mux` 载体与会话内 Slot 6 面板且不加 shim）及 `skills/mstar-branch-worktree/`（兄弟 worktree 为推荐默认、主检出为唯一控制根 SSOT、仅在 landing 后删除）。

### Changed

- **重构审批工作台界面（`packages/cli/web-view`）**：使用细线分隔符规整 44px 顶栏分组并收紧水平间距，确保 1440px 下阶段工具栏不再裁切；完善侧边栏搜索框（内嵌图标、清空按钮、占位符防截断）与待办收件箱层级；为原型画布启用点阵背景、设备框阴影与磨砂 HUD 标签；新增决策栏进度条，移除直接操作决策卡片上的冗余意图单选栏，优化语义化回执面板与快捷键提示，并改进 740px 阅读宽度及被动滚动监听的 TOC 高亮。
- **补充派生表面与动效令牌**：在 `styles.css` 的浅色与深色主题中对称扩展基于 `--ms-*` 的派生令牌，并为独立面板与长列表启用 `contain: layout style` 及 `content-visibility: auto`，不重复定义基础令牌。
- **消除多余的前端网络与渲染开销**：启动与刷新时并行请求 `/api/packets` 与 `/api/decisions`；对并发 `loadDocument` 请求去重并在单原型视图下空闲预取主契约文档；为各渲染区域使用按元素键控的 `WeakMap<HTMLElement, string>` HTML 缓存及图标缓存；通过 `autoGrowTextareas` 批量执行读写以减少同步回流；跳过隐藏面板与停靠槽位的缩放测量；使用 `requestAnimationFrame` 合并 resize、缓存 `DOMRect` 的幕布拖拽与兼容 IME 的搜索输入。
- **消除平方级收件箱与回执查找**：在 `state.ts`、`decisions.ts` 与 `app.ts` 中按 `bundleId` 与 `decisionId` 预建索引并结合引用/长度/Set 键安全记忆化，同时补充了扩展性、缓存隔离、隐藏槽位跳过及请求去重回归测试。

### Fixed

- 移除 `packages/engine/test/worktree.test.ts` 宿主托管 linked worktree 测试命名中的本地决策回执 provenance 标记，保持全部断言不变。
- 核对 `README.md` 无目标漂移后将 `docs/decisions/goals.md` 的 `sync_commit` 同步至 `main`，并更新 `docs/adr/implemented/architecture/2026-12-06-capability-first-host-adapter.md` 中过时的 `detectHost` 路径与宿主计数表述。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.3.0**。

## [7.2.0] - 2027-01-02

### Added

- **校验记分卡 V1**——`mstar verify record` 新增可选 `--scorecard-file <abs-path>` 与 `--min-confidence <0..100>` 参数。记分卡会被严格校验（绝对路径常规文件、拒绝符号链接、拒绝自带计算字段、未知枚举、重复 claim id 与非整数计数），与所录判定、表面与原型信号交叉校验并派生，融合当前 CP 的 design-metrics 硬失败与建议计数，并以增量字段持久化到 attempt 上。
- **确定性五维评分**——健康分由 `goal_attainment`、`requirement_fidelity`、`prototype_fidelity`、`behavior_coverage`、`scope_discipline` 五维计算，包含反稀释健康分（加权均值受最低已评分维度与充分性上限约束）及独立置信度（证据层级、覆盖率、盲包完整性、表面一致性四因子加充分性 caps）。Override Invariant 会拒绝带 blocker mismatch 的 `on-track` 记录；`--min-confidence` 在低置信、缺失记分卡或 blocker mismatch 时 fail-closed 拒绝 `verify.confidence-below-floor`（附带可执行重试命令）且不落盘；非法记分卡拒绝 `verify.scorecard-invalid`。
- **记分卡状态与历史安全**——`mstar verify status` 汇总最新已评分 attempt（五维、短板维、健康分、置信度、caps、校准状态），并给出相对上一已评分 attempt 的健康分/置信度差值；无评分历史时返回 `null`。历史无记分卡的 manifest 保持无损可读且不回写；盲包防污染规则新增记分卡泄漏标记（`verify-scorecard-v1`、`scorecard.json`、`health_pct`、`Health: <n>/100`），命中即触发 `verify.packet-contaminated`。
- **`mstar view` 验收台新增校验记分卡卡片**——evidence 阶段现渲染最新已评分 attempt 的记分卡卡片：五维独立条显式区分 `abstained`（显示 `—`）与 `na`（弱化态），绝不显示为零分条；反稀释健康分旁展示实际约束的充分性上限；独立置信度含 tier；九个置信度 caps 标注目标轴与 ceiling；非 `on-track` 或存在 blocker mismatch 时显示 Override Invariant 警示；展示 CP 间健康分与置信度差值、`beta / uncalibrated` 标签，以及可折叠的 claim 明细、证据指针、覆盖率与诊断信息。历史无记分卡记录显示明确的缺席说明，绝不伪造分数。
- **`mstar view list` 与 `/api/packets` 增量投影记分卡**——evidence 摘要新增 `latestAttempt`（最后一次 attempt）与 `scorecard`（最近一次合法已评分 attempt，保留落盘的 snake_case 载荷并附带相对上一已评分 attempt 的 `delta.{health_delta,confidence_delta}`）。中间夹杂无评分 attempt 不会抹除历史；损坏的记分卡会被安全跳过而不抛错；历史无记分卡 manifest 返回 `scorecard: null` 且既有 evidence 字段保持不变。
- **记分卡文档收敛为单一权威**——校验评分规则、校验 skills、verifier 角色参考、命令参考与运行时参考统一指向 `verify-scorecard-v1.0-beta.1`（五维权重、反稀释健康分、独立置信度与 caps、Override Invariant、可选 `--min-confidence` fail-closed 下限，以及 `beta / uncalibrated` 咨询性边界）。历史产品评审 rubric 与评分记录页改为仅供解读旧记录的手工参考，不再重复维护权重、caps 或锚点表。
- **记分卡契约文档同步**——命令与运行时参考补充 `verify record --scorecard-file <abs-path>` / `--min-confidence <0..100>`、`verify.scorecard-invalid` 与 `verify.confidence-below-floor` 拒绝码、`verify status` 的摘要与健康分/置信度差值、view 投影字段，以及盲包防污染新增的记分卡泄漏标记（`verify-scorecard-v<n>`、`scorecard.json`、`health_pct` / `healthPct`、`score_version`、`Health: <n>/100`）触发 `verify.packet-contaminated`。

### Fixed

- **验收记分卡视觉润色**：`mstar view` 的断言明细中 `evidence_tier` 值完整可读、不截断不拆词；断言表使用显式列宽；折叠区展开箭头与原型 p1 一致；卡片标题改为“验收证据”（英文为 "Verification evidence"）；State D 降级态保持无折叠摘要，作为契约合规的刻意偏差记录。
- **记分卡布局刻意偏差**：断言表列宽按 CP 卡片宽度调优（~1056px，原型 p1 约 1390px），且表头横向 padding 刻意使用 `--ms-space-1`（4px），以保持 8 列单行表头与 50px 行高；`evidence_tier`/`severity` tone 保持既有 live `--ms-*` token 映射（与 base 一致）。
- **Provider 边界测试**：移除入站 MCP 对 import 拼写的脆弱源码断言，改为校验 manifest 与解析后的 import 仅依赖服务端传输。
- **角色预设契约测试**：`drt-startup-contract.test.ts` 新增断言：非实现者角色不会获得 `mstar-coding-behavior`，且所有声明该技能的角色在 `Skill presets: none` 下都不会加载它。
- **健康度刷新**：将 `verify-mstar` 与 `docs/decisions/goals.md` 的 `sync_commit` 刷新至已核实的基线提交。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.2.0**。

## [7.1.2] - 2027-01-01

### Fixed

- **兼容整个 DSH 0.4 minor 线：** `engines.dsh` 支持范围调整为 `>=0.4.0-rc.1 <0.5.0`；技能本地子插件恢复用 `ctx.plugin` 挂载，因为 DSH 0.4.0-rc.1 的 cordis 4.3.0 没有 `ctx.use`。
- **发布准备**——说明 bot 创建的发布 PR 的检查可能等待批准（`action_required`），合并前需批准并重跑；配置仓库 `RELEASE_PREP_TOKEN` secret 可避免等待。
- **知识语料**——修复 workflow gate 退役后的引用，修正漂移的指导内容，刷新已审阅提交锚点，并使索引与路由评估语料对齐文件原生交接和 Git 历史保留规则。
- **Engine 依赖 lint**——对根 barrel 扫描去重，消除自包误报，追踪 engine audit 入口，并新增锁定 forbidden-domain 域边界遍历的回归测试。
- **dsh 开发**——补充运行中 `dsh web` 的 linked-`dist` 重建恢复说明，并刷新配对 README 哈希。
- **本地卫生**——记录遗留运行与 worktree 清理已完成，发布版本面保持不变。
- **Lint 声明级文档注释豁免**：`mstar lint --type code` 现按语言豁免声明级文档注释：Rust `///`、`//!`、`/*! ... */` 与声明前的 `/** ... */`；TypeScript/JavaScript `@Decorator` 后的 `export` 及导出的类型/接口/类成员 JSDoc；Java/Kotlin/Swift 注解后 `public`/`open`/`internal` 声明前的 `/** ... */` 及 Swift `///`。局部文档块与普通语句仍报 `unclassified comment`。
- **Override 核销审计**：`mstar audit override-review` 以追加方式记录核销；已核销的 override/note 回执不再计入 `audit health` 与 `audit drift --include-decisions` 的待审项，新或修订回执仍会告警，历史 `owner-decisions.md` 原文保持不变。
- **Markdown 扫描单次读取**：`mstar lint --type markdown [--wrap]` 仅对选中源保留原文，version-pin 与段落换行检查复用链接扫描文本，每个选中源只打开一次。
- **issue-sync drift 帮助**：`issue-sync ingest` 帮助与 drift 报告明确说明内容 drift 仅作信息提示，修复方式是修改本地 issue 内容，使 `issue-sync pending` 计算并推送新的 payload hash。
- **PR review suggestion 注释**：澄清 `pr review post` 内联 suggestion 折叠逻辑的注释，不改变行为。
- **路径测试拆分**：将超大的引擎路径契约测试文件拆分为多个聚焦测试套件，测试与断言零丢失。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.1.2**。

## [7.1.1] - 2027-01-01

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.9.1（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.9.1。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.9.1。无需适配层改动。

### Fixed

- **`design-md` `consumerMode`：** 当 `DESIGN.md` 未声明 `designSystem.consumerRoots` 时，`lint --type design-md` 现返回 `singleSource.consumerMode: "skipped-no-consumer-roots"`（不再误报 `"skipped-no-diff-base"`），跳过 consumer 扫描，并在传入 `--diff-base` 时输出 stderr 提示，点名缺失的 `designSystem.consumerRoots` 键。
- **`decisionsScanned` 口径：** `audit drift --include-decisions` 与 `audit health` 的帮助/描述及文档现已明确 `decisionsScanned` 仅统计 active（未被取代，且同 `bundleId + decisionKey` 取最新一条）决策回执，`skippedDecisionBlocks` 统计无法解析或不完整的 fenced YAML 块；planboard 候选项理由文案改为 `active decision(s)`。字段名与数值逻辑保持不变。
- 将 **`verify-mstar` 的覆盖路径**收敛到三个 hermetic journey 实际覆盖的文件，并刷新决策文档的 sync 提交锚点，使验证漂移只反映真实受测面变化。
- 加固 **`skill-draft` 的输入读取与草稿晋级**：读写绑定到已校验的普通文件描述符，拒绝符号链接与非普通文件。
- 将共享 **PR 评审基础类型**抽离到零依赖的 `prreview-types` 模块，作为判定、合并等级、评分配置与信封统计类型的唯一权威来源。
- 在 CLI 测试夹具中统一隔离 **`MSTAR_SESSION_IDENTITY`** 环境通道，避免外部 leaf 身份泄漏进 CLI 测试套件。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.1.1**。

## [7.1.0] - 2026-12-31

### Added

- CI 新增项目级 `decisions`、`repo-skills`、`design-md`、`knowledge` lint 门禁，以及 `verify doctor --app mstar` 与 `audit health`。
- 可复用 lint workflow 新增可选 `decisions`、`repo-skills`、`design-md` 检查，既有默认行为保持不变。
- 在运行时技能中接通四层 tracked 语料，并修正验证、知识生命周期及 CLI 引用中的过时说明。
- `mstar view serve --bind` 默认值改为 `auto`：优先选择第一个非内部 Tailscale（`100.64.0.0/10`）IPv4 接口，否则回落 `127.0.0.1`；显式 `--bind tailscale` 仍 fail-closed，显式 `127.0.0.1` 仍仅回环。
- `mstar harness init` 刷新已存在的根 `AGENTS.md` `mstar:repo-skills` 索引块；`--refresh-skills` 在无 `--decisions` 时也会刷新已存在的 `project-decision/SKILL.md`；仓库已有提交后重跑会把 `design-system/SKILL.md` 的 `sync_commit: "unpinned"` 钉到当前 `HEAD`。
- `mstar skill-draft promote --to knowledge` 在提供 `--covered-paths` 或 `--affected-paths` 时写入当前 `HEAD` 的 `sync_commit`（及 `affected_paths`）。
- `mstar setup --check` 新增检查 tracked 语料、`.agents/skills/`、根 `AGENTS.md` repo-skills 索引、`verify-<app>` 验证驾驶舱与 `collaboration.db`，每项给出可执行恢复命令；缺少 `.mstar/` 时建议运行 `mstar harness init`。
- 修正 `DESIGN.md` `consumerRoots` 指向 `packages/dsh/src/client/panel`，并将 `panel.module.css` 中未声明的 `--ms-*` 变量替换为 `design-system/tokens.css` 已声明的 token。

### Changed

- 将根文档、命令与运行时参考、迁移指南、包 README 及 specs 刷新至当前 7.x 事实：文件原生 `mstar run` 账本、默认 `full` 技能层级与 15 技能 `core` opt-in（`omp` 与 `opencode-v2` 均支持 `MSTAR_SKILL_LEVEL=core`）、默认 0 个 MCP tools 与六个 runtime 折叠工具（含 `run.status`）、仅 CLI 的 `store.*`/`view.decide`/`skill-draft.*`、12 个直达命令、协作库 `v14` 架构升级（`mstar store upgrade --operator <name>` 与远端重绑定），以及 Steering Memo 硬门禁与共享宿主写入门禁防篡改检查。
- 在命令文档、运行时参考、迁移指南与可复用 CI lint workflow 文档中补充 Decision OS v2（`{DECISIONS_DIR}`、`mstar harness init --decisions`、`mstar lint --type decisions`、`mstar audit health`、`mstar audit decision-eval`）、`design-system` 项目技能与 `mstar design-md init-skill`、`mstar harness sync-agents`、`skill-draft` 结构化输入与晋升目标、`audit drift` 新参数，以及 `decisions`/`repo-skills`/`design-md` 语料 lint（含 `sync-commit-stale` 提示化而缺失/无效 `sync_commit` 仍为硬失败）。
- 更新评审与术语文档：四语料模型（加入 `docs/decisions/`）、Coordinator 术语对应文件原生运行、盲审与宿主默认模型继承及四输入 sidecar 包对齐，并移除 `DESIGN.md` 中已删除的 React 组件引用。
- 归档 6 个已被取代的 ADR 并配齐 `Superseded-by:`/`Supersedes:` 关联、标注部分被取代的 ADR，新增 4 个 ADR 分别记录主动知识召回与 `repo-skills`/`sync-agents`、扩展 `DESIGN.md` 与 `design-system` 技能契约、漂移转技能晋升闭环，以及 `STRATEGY.md` 退役与 `decision-eval` 校准。
- 清理 `docs/knowledge/` 中过时与偏移条目，刷新可复用条目并采用 `sync_commit`/`affected_paths` 固定与 v7.x 模式条目，重建 `docs/knowledge/README.md` 索引全部现存有效条目。
- **补齐 `#1529`、`#1530` 与 `#1531` 的文档覆盖。** `docs/commands.md`、`docs/runtime-reference.md`、`docs/migration-7.0.md` 与架构规格文档现记录恢复的 Steering Memo 门禁（`run land`、`run archive`、`pr merge-gate` 的 `coordination.steering-unresolved`，含 `--run`/头分支匹配与 `pr.merge-gate.run-unreadable`）、`verify resolve-memo` 加固（`fixed-and-reverified` 证明、`owner-waived` receipt 与原因、`plan-reopened` 范围、`verify.leaf-seat-forbidden`）、`verify packet`/`record`/`init` 出处与修订规则、`verify bootstrap`/`doctor` glob 覆盖、多计划 `view` 包发现、`skill-draft promote` 的 10 类知识白名单，以及 `lint --diff-base` 引用升级。
- **对齐跨宿主写入闸门契约。** `evaluateHostWriteGate` 文档现覆盖 `dsh`、`omp`、`opencode-v2` 与 hook 的 tamper-lock（`write.tamper-lock`、`write.tamper-lock.manifest-invalid`）与受保护验证状态（`write.verification-state-protected`），涉及 `docs/runtime-reference.md`、`docs/specs/architecture/store-authority.md`、`docs/specs/architecture/overview.md`、`CONCEPTS.md`、`INSTALL.md` 与 `omp`/`opencode-v2` README。
- **刷新维护与语料指引。** `AGENTS.md` 列出 CI 语料/健康检查，`README.md`/`README_CN.md` 成对补上 `--refresh-skills`，`packages/cli/AGENTS.md` 列出 `dsh`、`omp`、`zcode`、`agy` 目标，`docs/reusable-lint-workflow.md` 记录 `knowledge` 的 diff-base 升级，`docs/specs/architecture/{refusal-recovery,collaboration-authority}.md` 移除已退役标识。
- **清理 `docs/knowledge/**` 并重钉 `docs/decisions/**`。** 知识条目改指现行的 `packages/commands/src/view/assets.generated.ts` 路径与现行状态动词，对比度条目记录 `rgb()`/`hsl()` 解析，修复两处笔误；`principles.md`/`goals.md` 的 `sync_commit` 重钉到既有 `origin/main` 提交 `c4d3014b53628c0e89a591ef3c390f87f237d433`，covered paths 保持不变。
- 对齐 DSH 0.4.1-alpha.1：通过 `engines.dsh` 声明支持范围，将 DSH peer 裁剪到实际导入的模块，把剩余走廊版本与根插件管理器 override 推进到 alpha 线，并把 `ctx.plugin` 调用迁移为 `ctx.use`。
- 删除已退役的 `workflow`/`ralph` 闸门、脚本、测试与模型可见指引；只读扇出改为多个 `subagent` 调用（Agent Mode 下在一个 `run_code` 程序中调用 `tools.subagent`）。
- Agent Teams 提示契约仅在承载 agent 的 `agentTeams.isEnabled(agent)` 为真时注入，补齐 Agent Mode（`ptc`/`run_code`）门禁覆盖说明，并将 `dsh.client.inject` 对齐为信息性声明的语义。
- **统一 CLI 文法防漂移门禁**：抽取共享 `extractCliGrammar()`/`argvFailure()` 至 `scripts/cli-grammar.ts`；`lint:refusal-quality` 现遍历全部六个运行时包扫描退役 CLI 泄露，结构化信封证明仍由 engine/commands 规范生产者覆盖；Guard 1 校验 skills、rules、agents、codex TOML 壳、opencode agents 与 hooks 中的真实命令动词和 flag；新增 Guard 25 `SEAT_ACTIONS` parity；加固 Guard 23/24（`.toml` 覆盖、真实跟踪的 `packages/opencode-v2/agents/`、逗号子句否定、`mstar-feedback` 角色菜单、对称括号排除、双向角色行校验）。
- **消灭 CI 假绿与 stale pin 暴露**：`ci.yml` 为 `design-md`/`knowledge` 传递 `--diff-base`、纳入根 Markdown、运行 `routing-evals.test.ts` 与 `lint:test-hygiene`，并将 stale `sync_commit` advisory 写入 step summary 与 warning 注解而不阻断无关 PR；`release-preflight.ts` 输出 stale pin 摘要；可复用 `lint.yml` 新增可选 `verify-doctor` 检查。
- **parity 与 Direct Contract 闭环**：修复 verify-mstar 的 SQLite 描述、引擎导入路径、DSH bundle、Direct Contract 与 PR description 收口、`workflow_id` → `run_id`、成对副本、`.gitignore`，并记录 OD-004 Tailscale `--bind auto` 行为。

### Fixed

- **恢复 Steering Memo 硬门禁。** 存在未关闭 Steering Memo 时，`mstar run land`、`mstar run archive` 与 `mstar pr merge-gate` 以 `coordination.steering-unresolved` 拒绝并给出可执行恢复路径；`mstar run status` 同时展示磁盘扫描的未关闭 memo 与待处理 steering 决策。
- **封堵 resolve-memo 与尝试有效性绕过。** `fixed-and-reverified` 必须绑定失败后同 checkpoint 的恢复尝试，`owner-waived` 必须带非空原因和匹配的 Owner receipt，`plan-reopened` 不再永久豁免 checkpoint，最新尝试 freshness 生效，并保护验证证据/ledger 写入及叶席位操作。
- **加固盲包与 `verify record`。** 记录时复检 packet 出处与污染，visual/behavioral 的 `on-track` 记录要求 canonical packet，observation 命中先验 verdict 文本即拒绝，扩展源码与 diff 标记纳入硬污染，packet 副本脱敏，verifier 壳层严格只读。
- **传播 Anchor Bundle 修订并支持轻量运行。** `VerificationAttempt` 记录目标契约与原型修订，向前推进修订会使旧尝试失效，盲包头部与实时计划一致，统一 checkpoint 解析，`--run <slug>` 无 ledger 也可用，`run init --plan` 运行计划质量门禁。
- **统一多计划视图与 Steering 决策。** `mstar view list`、`mstar view decisions` 与 `mstar view serve` 发现嵌套证据包和 steering memo；`mstar view decide` 关闭 steering memo 并保留 append-only receipt。
- **向所有宿主写入闸门传播 tamper-lock。** OMP、OpenCode 与 DSH 通过共享宿主写入闸门执行 `.mstar/locked-paths.json`，返回一致的 `write.tamper-lock` 拒绝与 `mstar verify unlock-tests` 恢复命令。
- **加固 `verify doctor` 与 `verify bootstrap`。** doctor 报告声明但缺失的 covered path；bootstrap 生成带 `kind: "verify"` 与 starter `covered_paths` 的 `SKILL.md`，并在根 `AGENTS.md` 存在标记时刷新 repo-skills 索引。
- 修复 `mstar store upgrade --operator <name>`：无损就地结算 pre-7.0 遗留 `key_space='composite'` 未确认操作并输出结算数量，使 `mstar store backup` 在拒绝 `collaboration.backup-incomplete` 时指向该恢复路径而不是已退役动词。
- 修复 `mstar worktree verify --run <id> --entry`：按 `--main-branch`、一致的已注册 plan 头部、文件原生 ledger target 顺序解析 `expectedMainBranch`，不再误拒 `worktree.main.expected-branch-missing`。
- 修复 plan lint 的 `skills/` 根锚定，并按目标仓库 `package.json` scripts 门控 harness 私有脚本要求（`validation:drift`、`lint:ascii-literals`），消费仓触碰 `.agents/skills/**` 可通过而 `mstar-harness` 自身保持 100% 强制。
- 修复在 linked worktree 内运行 `mstar harness init --decisions`：Git-tracked 工作区文件写入调用方 worktree checkout，gitignored 的 `{HARNESS_DIR}` 过程目录仍锚定主检出。
- 修复 `mstar init --target agy`：从 harness checkout 的干净临时副本安装（排除 `.git`、`.mstar`、`.tmp`、`node_modules` 与 socket/FIFO/设备文件）并在 `finally` 清理，fsmonitor socket 不再中断 agent 刷新与退役。
- 修复 `mstar run land` 在 `gh pr merge --delete-branch` 后的落地证明：回退到主检出，并依据记录的 track head 或严格 post-base 的 `--merge-commit <sha>` 证明落地，对未合并、pre-base 或无关提交继续保持 fail-closed 拒绝。
- 将活跃技能、规则、agent shell、仓库本地 `.agents/skills/` 与 scaffold `PRECEDENTS_README` 模板对齐到 v7.1 运行时契约。
- 新增 Drift Guard 23（已退役 CLI/store 指令）与 Guard 24（角色预设一致性），使退役的 v6 流程和 `mstar-roles`/`drt` 预设漂移会在 `validation:drift` 中失败。
- 将 `docs/decisions/{goals,autonomy}.md` 与 `.agents/skills/verify-mstar/{SKILL.md,features/README.md}` 在 squash 合并后失效的 `sync_commit` 重新 pin 到合并后的 `main` 提交。
- 将 `decisions.sync-commit-stale` 与 `repo-skills.sync-commit-stale` 降级为非阻塞 advisory 警告/marker（exit 0）；`sync_commit` 缺失或不可达仍保持硬违规。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.1.0**。

## [7.0.0] - 2026-12-30

### Changed

- **Morning Star 7.0.0 GA 总览（6.6.0 → 7.0.0）：** 本次发布是 6 系列到 7.0 的 Clean Cut 大版本升级。旧 QC 栈、执行态 `store.db` 以及 `plan`/`workflow`/`session`/`iteration`/`sdd`/`persist` 命令族均无别名移除；运行态改为文件原生 `{RUNS_DIR}` ledger（`mstar run init|track|status|land|archive`），`{HARNESS_DIR}/planboard.md` 由顶层 `mstar planboard show|add|done|prune` 管理，现有 6 系列 `collaboration.db` 通道在一次性执行 `mstar store upgrade --operator <name>`（`v13 → v14`）后，Issues、Milestones 与 GitHub/Linear 同步保持完好。完整破坏性变更与恢复指南见 `docs/migration-7.0.md`。
- **默认安装全量暴露且 CLI 优先：** 默认暴露全部内置技能（`core` 需显式选择：`--level core`、`MSTAR_SKILL_LEVEL=core` 或 omp `skillTier`）；`init`、`setup` 与默认宿主包在未传 `--with-mcp` 时暴露 0 个 MCP 工具；Direct Contract 为默认交付路径，PR-bot 仓库由 Strict Review-Once 取代本地静态评审席。
- **评审评分与门禁：** Scoring V2 `scoring-v2.0-beta.4` 只输出单一 `0–100` 交付分并以充分性封顶取代 `score × confidence`；`renderVerdictHead` 执行 Override Invariant（仅非 incomplete 的 `ship it` 结论渲染 `Gate <floor> passed`，可选 `RenderReviewMarkdownOptions.gatePassed`）；`mstar-inspector` 在 `mstar.review/v1` 上保持兼容。
- **Decision OS v2 与四语料库治理：** 纳入版本控制的 `{DECISIONS_DIR}`（`decisions_dir` → `.agents/decisions/` → `docs/decisions/`）与 specs、knowledge、ADRs 并列为第四语料库；`mstar harness init --decisions` 生成静态 `.agents/skills/project-decision/SKILL.md` 路由与语料库起始文档（`--compass` 退役）；`mstar lint --type decisions`、`mstar audit health`、`mstar audit decision-eval init|lint|score`、`mstar audit drift --include-decisions`，以及必须显式指定目的地的 `mstar skill-draft promote --to <precedent|knowledge|workflow-skill>`（或互斥 `--target <dir>`）共同校验与路由规范决策。
- **前端视觉交付链恢复并加固：** `mstar verify --surface` / `--fixture-file` / `--owner-waiver-receipt`、受跟踪 fixture、离线 `visual-compare/index.html` 与 `mstar view` 的 `Prototype vs CP`；`mstar design-md init-skill` 按条件生成 `.agents/skills/design-system/SKILL.md`；`DESIGN.md` 的 `designSystem.generatedStylesheet`/`consumerRoots` CSS 变量检查与 `.mstarc` `design_system_check`。
- **安全与健壮性：** 显式 `mstar view serve --trust-proxy <allowlist>`、view 服务器请求体/流/超时上限、共享 owner-token 文件锁、统一敏感信息脱敏、git-guard 解析器加固，以及 `skill-draft promote` 符号链接边界。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0**。

## [7.0.0-rc.11] - 2026-12-30

### Added

- `lint --type design-md` 现会解析 `designSystem.generatedStylesheet` 中声明的 CSS 自定义属性来扫描消费方文件，将 `:root` 令牌继承到深色主题，并对缺失、不可读或符号链接逃逸的样式表声明给出带恢复说明的拒绝结果。
- `DESIGN.md` 声明 `geometry` 与 `designSystem`（生成样式表 + 消费方根目录），`.mstarc` 配置 `design_system_check`，`mstar skill-draft promote` 文档说明 `--to <precedent|knowledge|workflow-skill>`。
- 新增仓库级 `design-system` 项目技能（`.agents/skills/design-system/SKILL.md`），并在 `AGENTS.md` 项目技能索引中登记。
- `verify-mstar` 的 `covered_paths` 改为跟踪源码 `hooks/src/**` 而非编译产物 `hooks/mstar-write-gate.mjs`，并刷新 `sync_commit` 固定值。
- 澄清 `mstar skill-draft promote` 文档：补充 `--to precedent` 的必需参数与 `--target`/`--to` 互斥用法。

### Changed

- 在 PR #1522（`validation.impl.ts` 与 `lint/decisions.ts` 加固）之后，将 `verify-mstar` 仓库技能的 `sync_commit` 对齐到 `main`。

### Fixed

- **`skill-draft promote` symlink 边界：** `assertNoSymlinkAncestors` 以项目根（`rootDir`）为锚点，在任何写入前拒绝 symlink 化的 `.agents`/`.agents/skills` 父目录并返回 `skill-draft.target-invalid`；锚点规范化后，仓库之上的 OS 级 symlink（如 macOS `/tmp -> /private/tmp`）不再误拒。
- **`lint --type decisions` 仓库根对称性：** 传入仓库根时按 `lint --type repo-skills` 对称解析 `{DECISIONS_DIR}`（遵循 `.mstarc decisions_dir`），显式 decisions 目录继续可用；外层父目录 symlink 别名可通过，仓内 symlink 仍拒 `decisions.symlink-refused`。
- **`verify doctor` drift scope：** 省略 `coveredPaths` 时合并 `SKILL.md` frontmatter `covered_paths` 与 `features/README.md`（去重），与 `lint --type repo-skills` 对齐。
- **无 `origin` 仓库的 `audit drift --include-decisions`：** `collaboration.repo-identity-unresolved` 不再拒绝，正常扫描本地 `owner-decisions.md` override 与 `prFindings`。
- **跳过决策块可观测性：** `scanDecisionOverrides`、`audit drift --include-decisions`（`totals.skippedDecisionBlocks`）与 `audit health`（`decisionOverrideSummary.skippedDecisionBlocks`）统计无法解析或缺必填字段的 fenced YAML 块，不影响合法 receipt。
- **`omp` `skillTier` schema 与 `doctor --scope`：** `diagnoseOmpHost` 校验 `omp.settings.skillTier` enum schema（默认 `full`、`full`/`core`、`MSTAR_SKILL_LEVEL`）；`doctor --target omp` 默认 `global` 而显式 `--scope project` 仍拒绝；`packages/omp/README.md` 澄清 `mstar init --target omp` 从不写项目 `.omp/settings.json`，`--level core` 通过 `omp plugin config set @mstar-harness/omp skillTier core` 设置用户级 `skillTier`。
- **技能层级大小写归一化：** `MSTAR_SKILL_LEVEL` 与 CLI `--level` 在 omp、opencode-v2 与 CLI 统一大小写不敏感归一化 `"CORE"`/`"Full"`。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.11**。

## [7.0.0-rc.10] - 2026-12-30

### Breaking

- **新增受跟踪的 `{DECISIONS_DIR}` 语料**（`.mstarc` 的 `decisions_dir`，回退 `.agents/decisions/` → `docs/decisions/`），`mstar harness paths` 输出 `decisionsDir`，并新增 `mstar lint --type decisions` 校验核心决策文件、子系统目标表、自治层级与边界先例。
- **Clean Cut `--compass` → `--decisions`**：`mstar harness init --decisions` 生成静态只读 `.agents/skills/project-decision/SKILL.md` 路由器与 `{DECISIONS_DIR}/` 种子文档（principles、goals、autonomy、precedents 指南），重跑仅钉住未固定的 opening `sync_commit` frontmatter；移除 `--compass` 与已退役的 `.agents/skills/{design-principles,project-goals}/SKILL.md` 种子。`mstar lint --type repo-skills` 将 `project-decision` 视为静态内置路由器 skill 并移除 `repo-skills.compass-length-advisory`。
- **更新决策健康度与漂移**：`mstar audit health` 检查 `{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}` 与 active 先例，缺失固定路由器时给出 `decisions.router-missing` 建议，语料缺失时拒绝 `audit.health.decisions-missing`；`mstar audit drift --include-decisions` 指向 `{DECISIONS_DIR}/precedents/`。
- **显式 `mstar skill-draft promote` 目的地**：`--to <precedent|knowledge|workflow-skill>` 写入 `{DECISIONS_DIR}/precedents/`、`{KNOWLEDGE_DIR}/` 或 `.agents/skills/<slug>/`；同时省略 `--to` 与 `--target` 时拒绝 `skill-draft.destination-required`。

### Changed

- **迁移到四语料契约**：`.mstarc` 声明 `decisions_dir=docs/decisions`；`docs/decisions/` 承载 `principles.md`、`goals.md`、`autonomy.md`、precedents 指南与三条 active 边界先例；删除已退役的 `.agents/skills/{design-principles,project-goals}/`，并以 `.agents/skills/project-decision/SKILL.md` 作为固定静态路由器。
- **更新运行时技能与文档**（`mstar-doc-corpus` 及新增 `references/decisions.md`、`mstar-prepare`、`mstar-wish`、`mstar-conventions`、`mstar-knowledge`、`mstar-use-cli`、`mstar-audit`、`mstar-iteration`、`document-corpus.md`、ADR、`docs/runtime-reference.md`）以引用 `project-decision`、`{DECISIONS_DIR}`、`lint --type decisions` 与 `skill-draft promote --to`；刷新根 `AGENTS.md` 的 repo-skills 索引并更新 `verify-mstar` 的 `sync_commit`。
- **默认暴露完整技能集：** 原生插件安装现默认暴露全部内置技能（`full` 层级），使用单一 `skills/`/`harness-skills/` 目录树且无需 `mstar init`；移除 `skills-full/` 与 `harness-skills-full/`。
- **`core` 层级改为显式开启：** omp 新增原生 `skillTier` 插件设置（默认 `full`，`core` 通过 `ctx.hideSkill` 从列表隐藏非 core Morning Star 技能，同时 `/skill:<name>` 与 `skill://<name>` 仍可加载）；opencode-v2 通过 `MSTAR_SKILL_LEVEL=core` 过滤；`mstar init`/`setup` 的 `--level` 默认 `full`。
- **不再改写项目设置：** `mstar init --target omp` 不再修改 `.omp/settings.json`；显式 `--level core` 执行 `omp plugin config set @mstar-harness/omp skillTier core`。
- **CLI-First 0-MCP 保持不变：** 默认安装仍暴露 0 个 MCP tools；`--with-mcp` 保持显式开启。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.10**。

## [7.0.0-rc.9] - 2026-12-30

### Fixed

- **在 `renderVerdictHead` 中强制执行覆盖不变量**：`renderVerdictHead`（及 `renderReviewMarkdown`）现在要求同时满足 `verdict === "ship it"` 且 `incomplete === undefined` 才渲染 `Gate <floor> passed`，避免 `needs fixes`、`blocked` 和 `incomplete` 评审在分数达线时仍显示矛盾的门禁通过标记。
- 在 `RenderReviewMarkdownOptions` 中新增可选字段 `gatePassed?: boolean`，允许调用方传入已计算的门禁结果（如包含 `minConfidence` 判定的 `evaluateReviewGate(...).pass`），同时仍强制受非阻断结论不变量约束。
- **防护 `scaffoldHarness` 中的 `.agents/skills` 符号链接越界**：提取共享的符号链接路径段检查并在创建任何目录或文件前执行（普通 `harness init` 返回 `harness.init-skill.symlink-refused`，`harness init --compass` 返回 `compass.init-skill.symlink-refused`），并在命令拒绝时返回指向 `mstar harness init` 的静态恢复指令。
- **在决策覆写扫描中排除合成 fixture 与验证目录**：在 `notes/` 与 `evidence/` 双通道跳过 `.mstar`、`_fixture`、`fixture`、`fixtures`、`__fixtures__`、`harness-template`、`packets` 与 `sealed`，并在 `evidence/` 下额外跳过 `notes`、`evidence`、`base`、`captures`、`steering` 以及 `cp-*` / `_*` 子目录，同时保留真实的 `owner-decisions.md` 记录。
- **收紧 `decision-eval` 的 `l1Eligible` 门禁**：除原有区分性样本门槛（`total >= 5` 且 `rate >= 0.85`）外，要求双臂对比且非饱和的 `PASS` 结论（存在 `armA`、`!saturated`、`verdict === "PASS"`）。
- **保留脱敏覆写上下文并告警 `under-specified` 草案**：`init --from-overrides` 在保持 `packets/cases.json` 中立无泄漏的同时，为密封 `rationale` 补充经脱敏的 `selectedOption`、`recommendedOption`、`signals` 与 `decidedAt`；`lint` 在存在 `under-specified` 记录时输出非阻塞的 `decision-eval.draft-under-specified` 告警。
- **刷新仓库本地 skill 元数据**：更新 `.agents/skills/skills-routing-eval/SKILL.md`（补齐 `sync_commit` 与 `covered_paths`、删除重复短语并拆分超 600 字符行）与 `.agents/skills/verify-mstar/SKILL.md` 的 `sync_commit` 与 `covered_paths`，使 `mstar lint --type repo-skills` 在全部仓库 skill 上通过。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.9**。

## [7.0.0-rc.8] - 2026-12-30

### Added

- **Owner 决策覆盖反馈回路（`mstar audit drift --include-decisions`）**：以只读、不跟随符号链接的方式扫描 `{HARNESS_DIR}/{notes,evidence}` 下活跃（未被取代）的 `owner-decisions.md` 回执，识别偏离推荐项、修订请求（`revise`/`request-changes`/`changes_requested`）及经 `redactDiagnosticText` 脱敏的 Owner 备注，仅在显式传参时输出 `decisionOverrides[]` 与 `totals.decisionsScanned`，用于 OD-4 复盘。
- **只读指南与子系统健康度挖掘（`mstar audit health`）**：检查 `.agents/skills/{design-principles,project-goals}/SKILL.md`（拒绝符号链接，复用 `resolveSyncCommitDrift` 与 `compassTable`），将行数超限与缺失 `## Autonomy Tiers` 记为非阻断建议，汇总活跃决策覆盖与 `planboard.md` 计数（经 `@mstar-harness/engine/collaboration`），并输出零写入的 `mstar planboard add "<text>" --evidence <token>` 建议。两个指南均缺失时拒绝 `audit.health.compass-missing` 并给出 `mstar harness init --compass` 恢复指引；已同步注册至 `gate-registry`、`tool-profiles`（`full`）、`navigation-coverage`、`bounded-resolution.manifest.json`、`object-first-command-surface.md` 及命令参考技能。
- 新增 `skills/mstar-prepare/references/empirical-research.md`，定义 4 字段**可审计实证研究卡**（原则对齐与冲突、子系统目标与护栏影响、实时只读探针、反转条件）以及带单次覆写熔断机制的**分级自治与撤回契约（`L0` / `L1`）**。
- 在零上调既有 `scripts/skill-budgets.manifest.json` 上限的前提下，将 `mstar-prepare`、`mstar-solution-options` 与 `project-knowledge-bootstrap.md` 接入新参考，并在 `mstar-wish` Step 1 内联记录 4 字段卡与 `L0/L1` 级别以保持其独立包闭包（manifest 仅新增 `empirical-research.md` 一条记录）。
- 升级 `scaffold.ts` 的 compass 模板（`renderDesignPrinciplesSkill` 增加 `## Autonomy Tiers & Revocation (L0 / L1)`，`renderProjectGoalsSkill` 增加 `Status` 与 `Baseline -> Target` 提示），更新 `packages/commands/test/repo-skills-and-sync-agents.test.ts` 语义断言，并在本仓 `.agents/skills/{design-principles,project-goals}/SKILL.md` 完成 dogfood。
- **Close-Call 决策校准评测 CLI（`mstar audit decision-eval <init|lint|score>`）**：新增文件原生引擎模块（`packages/engine/src/domains/run/decision-eval.ts`）与 `full` profile 命令，将盲包 `packets/cases.json`（`closecall-case-public/v1`）与封存真值 `sealed/ground-truth.json`（`closecall-ground-truth/v1`）严格分离。`init` 提供防符号链接的脚手架初始化（支持 `--force` 与基于 `scanDecisionOverrides` 脱敏播种 `discriminating` 草案桩的 `--from-overrides`）；`lint` 执行只读 schema/ID 对齐/盲包污染/正则泄漏/长度与位置平衡门禁；`score` 按 `discriminating`/`regression` 桶与来源类型评分 `closecall-predictions/v1`，输出饱和度（`armA.discriminating.rate >= 0.75`）、结论（`PASS`/`PARTIAL`/`KILL`/`SINGLE_ARM`）与 `l1Eligible`（`discriminating.rate >= 0.85 && discriminating.total >= 5`）。已同步注册至 `gate-registry`、`tool-profiles`（`full`）、`navigation-coverage`、`bounded-resolution.manifest.json` 及 `object-first-command-surface.md`。
- **经验指南针强化与跨轨技能接线**：在 `.agents/skills/{design-principles,project-goals}/SKILL.md` 中补齐 `P3`/`NS2` 的 `>= 2` 复发门槛、`P6` 与设计系统护栏的 `@container` 布局 vs 宿主 CSP/嵌入边界，以及 `P4` 的结构硬门禁 vs 渲染抖动建议分级（并更新 `sync_commit`）；在现有预算上限内将 `mstar audit decision-eval` / `mstar audit health` 接入 `empirical-research.md`、`project-knowledge-bootstrap.md` 与 `checks-and-lints.md`。

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.9.0（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.9.0。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.9.0。无需适配层改动。

### Fixed

- 将 `packages/commands/src/families/audit.ts` 中 `audit.decision-eval` 命令描述的 `calibration eval` 改为 `calibration evaluation`，消除 HOL 插件安全扫描器对括号模式列表前英文文案误报 `DANGEROUS_DYNAMIC_EXECUTION` 高危告警的问题。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.8**。

## [7.0.0-rc.7] - 2026-12-29

### Changed

- 将 **Scoring V2** 校准升级至 `scoring-v2.0-beta.4`（保留已持久化 `beta.2`/`beta.3` envelope 解析与展示兼容性）：
  - 在 `ScoringV2Signals` 新增可选 `changedPaths?: readonly string[]`，基于统一敏感面词典（`auth`、`security`、`migration`、`schema`、`store`、`hook`、`contract`、`webhook`、`crypto`、`billing`、`secret`、`sql`、`sqlite`、`middleware`）执行路径判定，优先级为显式 `sensitiveSurface` > `changedPaths` > findings 回退（仅在两者皆省略时触发），确保干净或修复后的敏感面 PR 稳定返回 `applicable: true, score: 100`。导出 `hasSensitiveChangedPath` 与 `resolveSensitiveSurface`。
  - 调整 `verification_hygiene` 仅在 `ci === "failing"`（`-15`）时扣除交付分；`ci === "pending"` 与 `ci === "none"` 交付扣分为 `0`（保留 `checks pending` / `checks not reported` 提示及 Axis 2 `verifyScore`）。导出 `resolveHighRiskUnverified`，仅在未验证敏感面且存在 `ci-failing` 或未解决安全 finding（或显式标记）时触发 `high-risk-unverified` 封顶。
  - 将无关联 Issue 的 `spec_alignment`（`hasSpec: false`）与置信度解耦，改为动态权重重归一化（消除固定 `-6` 惩罚），并在 `renderScoreBreakdown` 的 Notes 列显示 `no linked issue`。`mstar.review/v1` 不新增冗余顶层 `unmet_ac` 字段（维持 `synthesizeReview({ unmetAc })` 单一入口）。
  - 导出 `filterTruncatedScopes`，在计分与封顶前确定性过滤显式否定免责声明（如 `"none"`、`"No truncated scopes."`、`"No broad cross-file..."`），并收紧 `prReviewSeatPrompt` 与 `skills/mstar-audit/references/{pr-review,finding-format}.md`，要求 JSON `finding.body` 仅写紧凑 `Why`（禁嵌 `**Fix sketch**`、`- **Confidence**`、`- **Evidence tier**`）。
  - 为 `RenderReviewMarkdownOptions` 新增可选 `sinceSha?: string`（`renderVerdictHead` 输出 ``Round N · `<sha7>` · since `<since7>` · Gate <floor>[ passed]``），并补充 50-PR 合成校准回放测试验证 0% 误杀。
- **Clean Cut 退役 `STRATEGY.md`**：删除 `skills/mstar-knowledge/references/strategy-document.md` 及 `scripts/skill-budgets.manifest.json` 中对应条目（仅删不增）；从 `@mstar-harness/engine` 与 `@mstar-harness/commands` 移除 `lintStrategySections` 与 `strategy` lint 类型；更新活跃技能与文档指针至 `.agents/skills/{design-principles,project-goals}/SKILL.md`。
- **Opt-in 项目决策罗盘技能（`T1`）**：新增 `renderDesignPrinciplesSkill` / `seedDesignPrinciplesSkill` 与 `renderProjectGoalsSkill` / `seedProjectGoalsSkill`（拒绝 symlink、零 CLI、`<= 1` 页），通过 opt-in `mstar harness init --compass` 生成（普通 `harness init` 保持不变）；扩展 `mstar lint --type repo-skills` 识别 `design-principles` 与 `project-goals` 并对超过 80 行发出非阻塞 `repo-skills.compass-length-advisory`；在本仓 dogfood 两个技能并通过 `mstar harness sync-agents --apply` 刷新 root `AGENTS.md` marker 块。
- **轻量 3-check 实证框架**：更新 `mstar-wish` 与 `mstar-prepare` Step 1，在 `.agents/skills/{design-principles,project-goals}/SKILL.md` 存在时检查原则冲突/tie-breaker、子系统指标/护栏与 1 个最低成本只读探针（重型 `T2` eval runner 延后）。

### Fixed

- 修复 **MStar View Markdown 目录布局**：在 `.doc-wrap` 与 `.mode-pane.doc-wrap` 上显式设置 `flex-direction: row`，使 `#doc-toc` 作为全高右侧栏与 `#doc-main` 并排显示，不再掉到下方。
- 将 **TOC 响应式隐藏断点** 收敛至 `.doc-wrap` 上的无名 `@container (max-width: 800px)`（反映扣除侧栏与右栏后的真实阅读宽度），并补齐 `data-depth="5"` / `data-depth="6"` 递增缩进。
- 修复 **右栏回执裁切溢出**：允许 `.dcard-foot .status` 在 340px 右栏内安全换行（`min-width: 0; white-space: normal; overflow-wrap: anywhere`）。
- 在启动路由命中显式 `?file=<path>` 时标记文件已选中，确保直达链接让位 bundle inspector 并直接展示目标 Markdown 面板。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.7**。

## [7.0.0-rc.6] - 2026-12-29

### Added

- 扩展 **`DESIGN.md` frontmatter schema**：新增可选 `geometry`（`bodyTypography`、`controlHeights`、`rowHeights`、`tabHeight`）、`surfacePatterns`、`primitiveGlobs` 与 `designSystem`（`fixture`、`consumerRoots`、`generatedStylesheet`），以及 `.mstarc` `[config] design_system_check`；双主题对称校验同步覆盖 `geometry`。
- 新增 **`.agents/skills/design-system/SKILL.md` 条件播种**（`mstar harness init` 仅在存在 `DESIGN.md` 或 `design-system/` 时播种，纯后端/CLI 仓库零写入）与显式 **`mstar design-md init-skill [--project-dir <abs>] [--force]`**（拒绝 symlink，仅在根 `AGENTS.md` 已存在 `mstar:repo-skills` 标记时刷新块内项目本地技能，绝不动 `CLAUDE.md`）。
- 新增 **4 项框架无关 `mstar lint --type design-md` 硬检查**：`DESIGN.md` ↔ `fixture.json` 双向同步（含 `geometry` 槽位与显式 `unexpressed` 计数）、分主题悬空 CSS `var(--*)` / Tailwind `bg-(--*)` 扫描及自引用环拒绝、WCAG AA 对比度（sRGB hex 与 `oklch()`，文本 `>= 4.5:1` / 非文本与图表 `>= 3.0:1`）、以及单源守卫（`primitiveGlobs` 全仓硬拒 + 消费页默认 `--diff-base` 增量棘轮 + 会过期的 `.design-system-allowlist.json` 豁免）。
- 新增 **`skills/mstar-design-md/references/enforcement-checks.md`** 并在 `mstar-design-md` / `mstar-design-system` 补齐最小索引。
- 要求 **`prototyper`** 与视觉交付规范在存在 `DESIGN.md`/`fixture.json` 时注入 resolved tokens 作为 `:root`，对有意变更在原型顶部声明结构化 `Token & Pattern Delta` 表，并按 `CP1` DS-First（通过 `mstar design-md init-skill` 刷新 `.agents/skills/design-system/SKILL.md`）→ `CP2` Consumer Purge 分阶段交付。
- 在盲包输出与视觉评估/交付规范中新增标准 **`## Live Feature Invariants (Preserve Over Mock Data)`** 段（拆分 `R-STYLE` 与 `R-FUNC`，`mstar verify packet --live-invariants` 追加到 plan 段落之后），同时修复 `extractLevel2SectionRaw` 以匹配带括号后缀的二级标题（如 `## Goal Contract (r1)`）。
- 补充 **`design-metrics.json`** 采集规范与格式示例（优先 `ego-browser`，回退强制 `close`）、严格类型校验、混合门禁（水平溢出、缺失或零透明度的声明卡片边框、控件高度 `> ±2px` 触发 `verify.design-metrics-failed` 硬拒，其余数值高亮进盲审），并在 `visual-compare/index.html` 中嵌入 Geometry & Token Diff 几何差值表。
- **编辑前主动知识检索与 Direct-Contract Capture/Defer**：升级播种的 `corpus-discovery`（`scaffold.ts`）为有界编辑前踩坑/规约检索（最多 2 次只读查询、零 CLI），在 `mstar-prepare` 与 `mstar-coding-behavior` 补 1 行轻钩子且保持 `skill-budgets.manifest.json` 上限不变，并清理 `skills/mstar-knowledge/**` 中退役的 `plan Done` / `store.db` 引用。
- **Knowledge 陈旧提示与统一 `repo-skills` 体检**：在 `mstar lint --type knowledge` / `compound` 中支持可选 `sync_commit` + `affected_paths[]` 非阻塞陈旧告警；从 `verification-cockpit.ts` 抽离共享 `sync_commit` 解析/diff helper（保持 `mstar verify doctor` 回归通过）；新增 `mstar lint --type repo-skills` 覆盖结构、`sync_commit`、相对死链、单文件预算、非阻塞 `retire-advisory` 与 `agents-index-drift`。
- **根 `AGENTS.md` 幂等同步**：新增 `mstar harness sync-agents [--project-dir <abs>] [--apply]`（默认 dry-run），仅维护根 `AGENTS.md` 的 `<!-- mstar:repo-skills:start/end -->` 标记块（明确区分于 `.agents/AGENTS.md`，拒绝 symlink，零插件技能，绝不动 `CLAUDE.md`）。
- **受管宿主项目 `.agents/skills/` 加载**：实测确认 `omp` 原生 `agents` 发现能力；在 `dsh` 新增独立 `mstar-workspace` provider（保持 `mstar` `includeDefaultRoots: false` 严格隔离）；在 `opencode-v2` 新增防 symlink、防碰撞的工作区技能加载；并按隔离测试结果诚实更新 `docs/specs/architecture/document-corpus.md`。
- 扩展 **`mstar audit drift`**：新增 `"skill"` 作为第 6 末位载体（严格位于 `remove | test | lint | runtime | prose` 之后），并新增可选 `--include-curated-knowledge` 扫描 `{KNOWLEDGE_DIR}` 中 `promote_candidate: true` 文档输出独立 `curatedCandidates[]`。
- 扩展 **`mstar skill-draft generate|promote`**：新增互斥输入 `--from-drift [--key]`、`--from-issue`、`--from-knowledge`，输出 `sync_commit`/`kind`/`covered_paths`/`source_refs` 与 `## Evidence` paired falsifier 骨架；`promote` 成功后仅幂等刷新 `AGENTS.md` 中已有的 `<!-- mstar:repo-skills:start/end -->` 标记块（仅项目 `.agents/skills/*`，零插件技能，不动 `CLAUDE.md`）。
- 新增 **`mstar view` 技能晋升预览与决策卡片**：识别 `{NOTES_DIR}/**/skill-drafts/<slug>/SKILL.md`，提供 `Approve Promote` / `Keep as Knowledge` / `Dismiss` 选项并复用 append-only `owner-decisions.md`。
- 更新 **OD-4** 主动晋升发起契约（默认 `ask-first`；显式授权 `skill_promotion_delegated: owner-opted-in` + 6 项确定性门禁）与 **OD-004**（`mstar-wish` / `orche` 主动落 Anchor Bundle 并启动 `mstar-harness view serve`）。

### Changed

- **`mstar-verification` 硬阻断红线、反橡皮图章与无 shell Verifier 处理**：在 `skills/mstar-verification/references/shared/evidence-contract.md` § Hard blockers 收拢权威硬阻断清单（`SKILL.md` 与 `references/evaluation/methodology.md` 仅引用不重复，零上调 `skill-budgets.manifest.json` 上限）：当提供的证据暴露未声明运行时/`peerDependencies`/lockfile 违规、未测核心入口接线、缺少多事件序列与负向 no-op 对照的单事件 happy-path 测试、或无当前需求的投机性 wrapper/死字段/仅测试用开关时，严禁给出 `on-track`/`match`（或 `PASS-WITH-NOTES`/`PASS`），须输出 `impl-drift`/`mismatch`/`evidence-missing`（盲审包不含的纯 diff 检查交由 producer/coordinator）；要求 verifier 先将原始需求/issue（或已确认 Goal Contract）与声明的 `non-goals` 交叉核对；无 shell 工具的只读 verifier 严守只读边界（不派发、不跑测试/构建），将未跑的构建/测试/运行声明标为 `missing`/未验证限制并退回 coordinator。
- **`mstar-coding-behavior` + `mstar-harness-core` 已落盘历史数据与内部 Clean Cut 边界**：同步更新 `skills/mstar-coding-behavior/SKILL.md` 与 `skills/mstar-harness-core/references/execution-contract.md`，统一区分内部/未发布代码路径、兼容 shim 与退役 CLI/引擎契约（Clean Cut：同变更删除）和已落盘用户数据/历史会话日志（默认保留向后读取兼容性，除非需求明确退役读取）。
- **零冗余抽象与真实 E2E 黑盒契约锚点**：在 `skills/mstar-coding-behavior/references/evidence-selection.md` 收拢权威状态→输出黑盒契约（`skills/mstar-coding-behavior/SKILL.md` 与 `skills/mstar-prepare/SKILL.md` 仅引用，零上调预算上限），禁止为单一调用点引入新 wrapper 模块、单选项 wrapper bag 或仅测试用生产开关/覆盖，并要求任何桥接宿主/状态变更到可见 UI/CLI/transcript 输出的功能至少具备一条真实黑盒契约，覆盖真实入口接线 + 真实 store/state 流 → 可观测输出，并包含多事件序列、负向 no-op 对照与持久化/恢复正负对照。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.6**。

## [7.0.0-rc.5] - 2026-12-29

### Added

- 新增文件原生 **`mstar run init|track|status|land|archive`**，以 `{HARNESS_DIR}/runs/<run-id>/{ledger.json,ledger.md,merge.lock}` 为存储，支持所有权冲突拒绝、堆叠前序校验、`O_EXCL` 合并锁与过期恢复，以及纯 Git 落地证明。
- 将 `{HARNESS_DIR}/planboard.md` 升级为顶层 **`mstar planboard show|add|done|prune`**：文件缺失时自动以默认 `review_after` 初始化，`## Candidates` 支持无证据轻量速记，`## Captured` 继续严格校验 `collaboration.db` 漂移。
- 抽取共享 SQLite 运行时原语至 `kernel/sqlite-runtime.ts`，将 collaboration 与 issue 模块与 `store-db.ts` 解耦，新增 `MSTAR_COLLABORATION_HOME` 隔离，并删除跨权威 2PC 旧栈（`cross-authority-move`、`collaboration-operations`、`store composite-abandon`、`issue move`）及 5.0 之前组合库 cutover 死分支。

### Changed

### English
Retire the execution-state `store.db` stack and the `workflow`/`plan`/`session`/`iteration`/`sdd`/`persist` command families. Runtime state now lives in file-native run ledgers under `.mstar/runs/<run-id>/`, while `collaboration.db` remains the collaboration store. `@mstar-harness/engine/workflow` is removed in favor of `@mstar-harness/engine/run`; host plugins and hooks use stateless write gates and host-local state files.
### 中文
退役执行态 `store.db` 栈及 `workflow`/`plan`/`session`/`iteration`/`sdd`/`persist` 命令族。运行态改由 `.mstar/runs/<run-id>/` 下的文件原生 run ledger 承载，`collaboration.db` 仍为协作存储。移除 `@mstar-harness/engine/workflow`，统一为 `@mstar-harness/engine/run`；宿主插件与 hooks 改用无状态写入门禁与宿主本地状态文件。
- 对 27 个运行时技能做瘦身与陈旧 Clean Cut，全面对齐 post-V7-B2 表面（`mstar run`、顶层 `mstar planboard`、`mstar verify --run`、文件原生 `{RUNS_DIR}` ledger，以及 `planboard.md` / `{NOTES_DIR}` / `collaboration.db` 三层记忆架构）；清除退役的 `store.db` 执行权威、`{WORKFLOW_DIR}`/`workflows/`、`--workflow`、退役命令族、`Workflow Close Out` 仪式与僵尸 QC 引用。
- 深度瘦身 `mstar-artifacts`（删除 `workflow-close.md`、`plan-management.md`、`plan-workflow-lifecycle-contract.md`；`status-and-residuals.md` 改为 `severity-and-findings.md`；收口内容并入 `plan-files-and-reports.md`）、`mstar-sdd`（3 文件 / ~105 行）与 `mstar-iteration`（~56% 瘦身）；重写 `mstar-use-cli` 与 `mstar-conventions`；重命名去 `-qc-` 的引用文件并同步全部入站链接。
- 在 `mstar-verification/references/execution/browser.md` 强化浏览器验证卫生：优先 `ego-browser`，回退 `agent-browser` 或 headless Chromium 时退出前必须显式关闭所有 session，禁止遗留孤儿 `Google Chrome for Testing` 进程。
- 在 `mstar-delivery/references/pr-delivery.md` 与 `pm` 加入 Goal-Contract-first review triage：先对照锁定 Goal Contract 与 Clean Cut 策略评估 `mstar-inspector` / `Greptile` 意见，修复真实 Bug，对要求恢复退役 shim、别名或 `store.db` 回退的线程显式回绝并 resolve。
- 更新 `scripts/skill-budgets.manifest.json`（仅删除、改名与新增文件条目，零上调 ceiling），同步 Qoder 打包投影与 skill-eval 结构断言，并刷新 routing-eval 夹具。
- 将根文档、架构与工具规格、包 README、工作流图示与 `docs/migration-7.0.md` 同步到 Clean Cut 之后的真实表面：`{HARNESS_DIR}/runs/<run-id>/` 下的文件原生 `mstar run init|track|status|land|archive`、顶层 `mstar planboard show|add|done|prune`、三层记忆架构（`planboard.md` / `{NOTES_DIR}` / `collaboration.db`）、完整保留的 `collaboration.db`、默认 15 个技能的 `core` 层级、六族 MCP `runtime` profile（`status`、`run`、`planboard`、`verify`、`view`、`schema`）、恢复的前端视觉交付链（`mstar verify --surface`/`--fixture-file`/`--owner-waiver-receipt`、离线 `visual-compare/index.html`、`Prototype vs CP`）以及 `mstar view` 视觉对比修复。
- 重写 `docs/specs/architecture/store-authority.md` 以描述文件原生运行态与宿主写入闸门权限路由；重写 overview、document-corpus、object-first command-surface、collaboration-authority、agent-navigation、refusal-recovery、command-risk-tier 与 tool-admission 规格；刷新 dsh、omp、opencode-v2 包 README（并更新 dsh 双语配对哈希）。
- 新增架构决策记录 `docs/adr/implemented/architecture/2026-12-29-retire-execution-store-for-file-native-runs.md`，并将中英文工作流图示标签更新为 `Run Close Out`。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.5**。

## [7.0.0-rc.4] - 2026-12-29

### Changed

- 新增 **6.x 到 7.0 迁移指南 `docs/migration-7.0.md`**，并在 README 中英文版与 `INSTALL.md` 中加入链接。
- 将文档中的命令数量修正为 12 个，并更新智能体、角色与宿主契约中过时的 QC、6.0 和命令行参数说明。
- 移除无版本号 Morning Star 图表中已退役的 QC 元素，并将 hero 与 preview 图表资源对齐至字节一致。

### Fixed

- 恢复**前端视觉交付链**：`mstar-design-md` 与 `mstar-design-system` 回到默认 `core`（15 skills）；`mstar-prepare` 重新接线 Direct Contract 下的 prototype → fixture → `DESIGN.md` 单向同步与真实渲染截图采集；`mstar-verification` / `verifier.md` 对缺失视觉截图执行硬拒。
- 新增 `mstar verify --surface <visual|behavioral|none>`、`verify.visual-captures-missing`、`--fixture-file` 跟踪（`verify.fixture-not-tracked` / `verify.fixture-untracked`）、Owner 豁免凭据门禁（`verify.prototype-waiver-unattested`）、确定性 `## Visual Captures` 盲包段以及零外部依赖的离线 `visual-compare/index.html`。
- `mstar view` 原生支持 `Prototype vs CP` 并排与滑帘对比及 EN/ZH 本地化；修复 `pm` 空路由表并恢复 References 索引。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.4**。

## [7.0.0-rc.3] - 2026-12-29

### Breaking

- **纯方法核 `core` 技能层（Clean Cut，无兼容别名）：** `CORE_ENTRY_SKILLS` 收缩为 `mstar-prepare`、`mstar-coding-behavior`、`mstar-verification`、`drt`，9 个 `COMPANION_SKILLS` 原样保留；`orche`、`pm`、`pm-iteration`、`mgr` 与 `mstar-harness-core` 移入 `--level full`（仍可按路径读取）。默认 `core` 暴露 13 个技能；宿主打包、适配器、测试与 smoke 均改为从 `exposedSkillNames` 单一真相源断言 `core` 与 `full`。
- **CLI-First 默认 0 MCP tools，显式 `--with-mcp` opt-in：** 默认 `init`/`setup` 与默认宿主插件包不再写入 `mcp.json`/`mcpServers` 接线且暴露 0 个 MCP tools；`mstar init --with-mcp` / `mstar setup --with-mcp`（可选 `--mcp-profile runtime|full`，默认 `runtime`；无 `--with-mcp` 时拒绝）才写入宿主启动配置。`mstar mcp` 及其 `runtime` / `full` 工具配置保持完整可用，`packages/omp/src/extensions/mcp-identity.ts` 保留供 opt-in 连接使用，宿主 `doctor` 对默认 0-MCP 安装给出 `--with-mcp` 恢复提示。
- **模型继承与有界审查预算：** `packages/omp/src/extensions/goal-verification.ts` 在默认配置下绝不切换子代理模型（`prepareSlow` 仅在显式 `true` 时生效），`mstar-verification` 与 `code-reviewer` 明确单轮有界预算、停止规则与默认模型继承，且未放宽任何 skill 预算上限。
- **文档、ADR 与跟随单：** 刷新 `README.md` / `README_CN.md` / `INSTALL.md` / `docs/commands.md` / `docs/runtime-reference.md`，对齐纯方法核、CLI-First opt-in MCP、Direct Contract + Review-Once、`mstar setup`、`mstar view` 与 `mstar artifact`；修正根更新日志顶部包历史链接为 `packages/opencode-v2/CHANGELOG.md`；Guard 20 installer 白名单加入 `setup`；新增 `docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md`，并归档取代 2026-12-27 MCP core-tool-profile 的默认开启策略。
- **彻底退役 `qc-specialist` 旧 QC 栈（Clean Cut，无兼容别名）：** 删除 `qcreview.ts` 及其旧 QC 席位导出（`QC_SEAT_IDS`、`QC_REVIEWER_PARAMS`、`selectReview`、`assertDualIdentity`、`executionModeToN`、`assertQcAlignment`），保留 `decideDelegation` 与 `@mstar-harness/engine/review-qc` 对 `MSTAR_REVIEW_V1_PAYLOAD_SCHEMA` 的显式再导出；`prreview.ts`、`prreview-scoring.ts`、`pr-checks.ts`、`audit.ts` 及全部 `mstar review` 命令保持不变，`mstar-inspector` 契约零破坏。
- **移除退役命令与角色壳：** 删除 `mstar review seats`、`mstar review validate-qc-report` 与 `mstar worktree qc-alignment`；删除 `agents/qc-specialist*.md`、`agy/agents/qc-specialist*.md`、`codex/agents/qc-specialist*.toml` 与 `packages/dsh/workflows/mstar-qc-dual.js`；`retired-agents.ts` 在宿主检查时清理旧 Codex/Agy `qc-specialist` 受管壳，`cursor`/`zcode` smoke 改用 `code-reviewer`，`FAMILY_PURPOSE.review` 同步保留的命令面。
- **技能语料落地 Direct Contract、Coordination Ledger 与 Strict Review-Once（2A）：** 单轨交付默认 Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → 1 轮有界只读 `verifier` → `Review-Once`，零强制 `store.db` / `plan run` / `sdd workspace` / `pm-acceptance.md` 仪式；`N >= 2` 并发写者、堆叠迭代或跨会话恢复按需触发 Coordination Ledger；有 PR Bot 的仓库写后本地 0 席静态审查且 PR 开启后禁止对 bot 修复 delta 做本地静态重审，无 PR Bot/离线仓库可选一轮统一 `code-reviewer`。
- **退役 `mstar-review-qc` 技能与 `qc-specialist*` 角色参考，并迁移审查透镜：** 删除 `skills/mstar-review-qc/`、`skills/mstar-roles/references/qc-specialist-shared.md` 与 `skills/mstar-roles/references/qc-specialist/`；将 `deep-review-lenses.md`、`deep-module-vocabulary.md` 与 `overdesign-judge.md` 迁入 `skills/mstar-audit/references/` 并接入 `code-reviewer.md` 与 `pr-review.md`；压缩 `pr-review.md` 释放字符余量且不放宽任何既有 skill 预算上限，从 `TOPIC_SKILLS` 移除 `mstar-review-qc`，重新生成 `capability-declarations.json` 并更新路由 eval。
- **记录决策与同步文档：** 新增 `docs/adr/implemented/process/2026-12-28-contract-verify-review-once.md`，同步 `docs/runtime-reference.md`、`INSTALL.md` 与 dsh README 双语对。

### Changed

- **Direct Contract 打开 `mstar-prepare` 与 `mstar-verification`：** `mstar-prepare` 不再排除 direct units，并在任何非平凡功能、变更或修复前触发；`mstar-coding-behavior` 与 `mstar-verification` 的触发描述明确实现阶段与实现后验证职责；`pm`、`operating-contract`、`entry-contract` 与 omp 宿主参考要求在首次产品编辑前打开 `mstar-prepare`，并在 commit/PR 前在宿主/会话 `default` 模型上派发 1 轮有界只读 `verifier`——同模型锁定绝不跳过 `verifier`。
- **未放宽任何技能预算上限：** 全部技能文件仍处于 `scripts/skill-budgets.manifest.json` 上限内。
- **Scoring V2 单一交付分：** Gate Card 标题与元数据行只展示唯一的 `0–100` 交付分（`## <emoji> Verdict: \`<token>\` · <scorePct> / 100`、`Round N · \`<sha7>\` · Gate <floor>[ passed]`）；移除并排的置信度百分比与元数据中的置信度段，同时 `confidence`、`confidenceTitleTier`、`readTallyConfidence`、`evaluateReviewGate` 保持导出且签名不变。
- **以克制高分封顶取代 `score × confidence` 硬乘：** `computeDeliveryScore` 通过导出的 `DELIVERY_SUFFICIENCY_CAP_CEILINGS` 将交付分封顶在 `85`（`quick-depth`、`truncated-scopes`、`context-incomplete`、`partial-seat-coverage`）或 `80`（`high-risk-unverified`、`incomplete-verdict`），按 `SCORING_V2_CAP_CODES` 规范顺序填充 `DeliveryScoreResult.caps` 并重算 `band`；`synthesizeReview` 合并交付分与置信度 caps，同时保持 `mstar.review/v1` 信封向后兼容（零 D1 迁移）。
- **规则版本化与折叠 `Score breakdown`：** `SCORING_V2_SCORE_VERSION` 升级为 `scoring-v2.0-beta.3`，使已存分数可区分交付封顶规则（schema 仍为 `mstar.review/v1`）；折叠明细保留 4 维评分表、审查置信度、校准状态与置信度限制，仅在应用交付封顶的版本且 caps 生效时新增简短说明行 `Delivery score cap: <ceiling> (see confidence limits).`；可达最大长度仍小于 800 字符。
- 同步更新 PR 审查契约文档（`skills/mstar-audit/references/pr-review.md`、`pr-review-operations.md`）、Scoring V2 ADR 与渲染所有权知识文档，描述单分制 Gate Card。

### Fixed

- **Owner 决策单一事实来源：** 新增权威 decision bundle 契约，规定 frontmatter 问题、CLI 与对话逐项镜像、单项修订号、终态跳过、选项容错和跨轮 Clean Cut。`mstar view decisions --pending` 现在透出 supersession id 与 prior revision；`mstar view decide --supersedes <decisionId>` 记录跨轮 supersession，不改写回执历史。
- **加固决策提取：** 保留 rationale，从字符串或 label 生成确定性 option id，跳过 resolved/decided/closed/archived 条目，并按 `target_revision` / `revision` 优先级处理单项修订。
- **统一中文审阅操作：** 按钮、回执历史与界面 chrome 的 `request-changes` 统一为「要求修改」。
- **修正原型对比与刷新：** 最高 rank 原型保持最新槽位，新 `pN` 原型自动推进，同路径原型在 `mtimeMs` 变化时重载，未变化的 iframe 槽位继续复用。
- **按轮次隔离审阅状态：** 区分本轮与历史轮次的回执、Quick Notes、草稿和 Review Pins；本轮无 authored decisions 时，退役的 `request-changes` 回执不再锁住 packet 状态，`Copy for orche` 排除历史轮次批注。
- **工作台读取最新状态：** `?refresh=1` 使 packet 缓存失效，watcher 健康状态在 `fs.watch` 失败后回退到目录读取，对比标签反映实际原型槽位，frontmatter 决策数组渲染为简洁摘要。
- **未上调任何既有技能预算：** 新增 decision-bundle 参考使用独立 manifest 条目。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.3**。

## [7.0.0-rc.2] - 2026-12-28

### Breaking

- **7.0 对 `mstar view serve --trust-proxy` 的 clean cut 契约变更：** 布尔旗标改为显式启动白名单 `--trust-proxy <host-or-origin[,...]>`（逗号分隔的裸 `host[:port]` 或 `http(s)://host[:port]`；省略或空值即关闭，不保留布尔兼容 shim）。`Host` 白名单仅来自绑定的 `host:port`（及回环别名）与启动时配置的代理条目，绝不从请求头 `X-Forwarded-Host` 推导；通配符、路径、query、fragment、凭据、非 http(s) scheme 与裸旗标会在启动时被拒绝并给出可操作恢复步骤。仅当对端为回环地址且 `X-Forwarded-Host` 匹配启动条目时才采信转发头，`--frame-ancestors` 放行匹配绑定 host 或受信代理 origin 的同站来源。
- 修复 Windows 下由 `mstar view serve --open` 与 MCP `mstar_view` 打开浏览器的行为：URL 仅允许 `http:`/`https:`，且不再经 `cmd.exe` 在 `&` 处截断查询串，`token` 参数可完整送达工作台。
- 为 DSH `mstar/viewMount` 的 listener 缓存增加每个 gateway 的显式容量上限与 FIFO 淘汰，淘汰时安全关闭最旧 listener，且不影响正在启动或并发复用的条目。
- 加固 View Server：决策 POST 请求体超过 16 KB 上限时立即返回 `413` 并关闭连接，不再读完超大请求体；并发 SSE 连接数设显式上限，超限返回含恢复引导的结构化拒绝；HTTP server 配置显式 header、keep-alive 与 request 超时，同时保持健康 SSE 长连接可用。

### Added

- **Scoring V2 双轴 PR 评审评分**：新增 `packages/engine/src/domains/review-qc/prreview-scoring.ts`，经 `@mstar-harness/engine/review-qc` 再导出，提供确定性的整数/千分比 Delivery Score（`tally.scorePct`，beta.2 反稀释 `Math.min(weightedMean, minActiveDimScore)`）、Review Confidence（`tally.confidence.{pct,tier}` 含 6 条独立 caps）、封闭词表/键集，以及 `computeDeliveryScore`、`computeReviewConfidence`、`confidenceTierForPct`、`confidenceTitleTier`、`normalizeReviewDepth`、`isReviewSeatCoverage`、`readTallyConfidence`、`renderScoreBreakdown`。
- **可被 `mstar-inspector` 复用的门禁原语**：从 `@mstar-harness/engine/review-qc` 导出 `evaluateReviewGate`、`isCheckMinConfidenceValue`、`CHECK_MIN_CONFIDENCE_MIN`/`MAX` 及相关类型——可选整数 `minConfidence`（`0..100`，缺省/null 关闭，缺失或畸形置信度 fail-closed，ASCII `confidenceNote <= 45`）、22 行真值表与 Override Invariant（`blocked`、`needs fixes`、`incomplete` 永不通过）。
- **`mstar.review/v1` 增量可选字段**：`tally.confidence`、`tally.dimensions`、`tally.calibration_status`、`tally.score_version`、`tally.caps` 与 `findings[].confidence`/`evidence_tier`；`synthesizeReview` 新增可选 `scoring`（`ScoringV2Signals`），省略时输出逐字节不变；`validateMstarReviewV1` 仅对出现的 V2 字段做形状校验，继续兼容历史 V1 envelope。
- **Gate Card V1.1 渲染器**：`renderReviewMarkdown` 在 verdict 头追加 ` · <High|Medium|Low> confidence (<pct>%)`、在元信息行追加 `Confidence <pct>% (<High|Medium|Low>)`，在计数表与 `summary_md` 之间插入默认折叠的 `<details><summary>Score breakdown</summary>` 块（`scoreBreakdown: false` 可关闭），保持 `### Findings` 最后，且在 V2 字段缺失时回退为逐字节一致的 V1 布局。`MSTAR_REVIEW_V1_PAYLOAD_SCHEMA` 描述同步提及可选 V2 字段。
- **契约文档**：新增架构 ADR `docs/adr/implemented/architecture/2026-12-28-pr-review-scoring-v2.md`；同步更新 `skills/mstar-audit/references/pr-review.md` 与 `docs/knowledge/architecture-patterns/review-render-ownership.md`。
- **`mstar-inspector` Stage 3 接入说明**：`schema.ts` 的 zod 形状须与导出的封闭键集保持一致（并停止丢弃 `fix`/`band`/`coverage_notes`/`truncated_scopes`）且保留可选 V2 字段；runner JSON schema 及全部 `synthesizeReview` 调用点透传 `scoring`，避免重合成时退回 V1；门禁 `minConfidence` 为可选 `number | null`，持久化配置放到 Stage 3b 迁移；Stage 3a 不需要 D1 迁移或新增查询波次。

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.15（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.15。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.15。无需适配层改动。

### Fixed

- **共享 owner-token 文件锁**：`withExclusiveFileLock` 与 `withCollaborationLockFile` 现共用 kernel 原语（`file-lock.ts`），使用 owner token 与 `.recover` 恢复槽，stale 恢复不再误删新取得的锁，释放也仅删除同 token 持有的锁（#1470）。
- **git-guard 解析与 publish 覆盖**：强化对 `env -S`/`--split-string`、引号内 `$(...)` 与反引号内层命令、`sh -c`/`bash -c`/`zsh -c` 与静态 `eval`、包装命令（`exec`、`nohup`、`timeout`、`nice`、`stdbuf`）的静态解析，并拦截 `pnpm`/`yarn` 发布；已重建 `git-guard.mjs`，顶部注释明确非沙箱边界（#1469）。
- **统一脱敏规则**：kernel 脱敏规则新增 `lin_api_*`、`Authorization: Bearer` 与 URL userinfo，`redactVerificationSecrets` 委托同一规则，`delivery-check` 诊断在截断前与写入 checkout 错误前先脱敏（#1471）。
- **verification journey 跨平台 shell**：journey 命令在 POSIX 使用 `sh -c`，在 `win32` 上优先使用可用的 `sh`，否则回退到 `ComSpec`/`cmd.exe`（`/d /s /c`）（#1471）。
- **store backup label 校验**：`takeVerifiedBackup` 拒绝空串、`.`/`..`、含路径分隔符、含 NUL、带盘符或绝对路径的 `label`，抛出可执行的 `StoreActivationError`，不再向 backups 目录之外写入（#1471）。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.2**。

## [7.0.0-rc.1] - 2026-12-27

### Breaking

- **协作库 schema v14 干净切换。** `DECLARED_COLLABORATION_SCHEMA_VERSION` 推进到 `14`；`collaboration-lightweight-remote` 迁移删除 `remote_outbox`、`remote_outbox_receipts`、`remote_outbox_batches`、`sync_runs` 与 `sync_cursor`，移除 `remote_bindings.journal_issue_id`/`writer_id`、`issue_moves.payload_digest` 与 `issue_sync_state.last_kind_label`，按 provider 判别重建 `repository_binding` 的 Linear/GitHub 列，并为 `milestones` 增加可空的 `provider`/`external_id`/`url` 缓存列。
- **远程 outbox 与迁移仪式退休。** 移除 `store-remote-outbox.ts`、全部 `outbox-*` 动词、`migrate-export`、`remote migrate-admit|migrate-dispatch|migrate-receipt`、`remote adopt-issue`、SHA-256 评论链 journal 与十步迁移流程，不保留兼容别名。`remote` 模式仅保留 `status|bind|observe` 作为只读观察缓存；业务写操作以 `collaboration.mode-unavailable` 拒绝。
- **轻量化 GitHub + Linear issue-sync。** `mstar issue-sync pending|apply|ingest` 通过单例 provider binding 同时支持 `github` 与 `linear`：`pending [--bundle <bundle.tar.gz>]` 生成一步式人类可读 `create|update|close` payload，末行为 `<!-- mstar:issue id=<id> [bundle=<uri> sha256=<hex>] -->` 并可附带 Portable Artifact Bundle 指针；`apply --results` 记录 `confirmed|refused|ambiguous` 宿主回执；`ingest --records` 将原生 issue 与 milestone 导入本地只读缓存（`mstar issue list`、`mstar milestone list`、`mstar view` `/api/issues` + `/api/milestones`），按 marker 关联本地 issue，报告内容漂移但不改写本地内容。不再保留 run lease、`--adopt`/`--release`/`--take-run` 或 `.mstarc [linear]` 前置条件。
- **provider 判别绑定与宿主 I/O 边界。** `mstar store collaboration bind` 支持 Linear `--workspace-id/--team-id/--project-id` 或 GitHub `--owner/--repo/--repository-id/--audience-policy` 参数；不同 provider 或 scope 重绑以 `linear.rebind-refused` 拒绝。engine 与 CLI 保持零网络访问、零凭据；所有 GitHub/Linear 读写均由宿主执行。
- **文档、skills 与真实联调。** 更新 `skills/mstar-collaboration/**`、`docs/commands.md`、协作架构规范、迁移指南与 MCP issue-sync 描述；新增架构决策记录，并在 GitHub（`#1461`，已关闭）与 Linear（`DEV-283`，已取消）各完成一条带 marker 与 bundle 指针的真实 smoke issue，随后经本地缓存 ingest 与 `mstar view` 回读验证。

### Added

- 新增 `mstar audit drift`：只读挖掘 Steering Memo、重复问题记录和可选的运维人员提供的 PR 发现，按根因聚类，输出跨来源的多次发生候选及预防载体，并附带原因跳过证据不足的聚类。
- 为 `mstar pr checks` 新增可重复的 `--bot-check` 结算：分别报告每个机器人的状态和汇总结果；未配置必需检查时，明确返回 `requiredCi: none` 诊断，不再暗示必需 CI 已通过。
- 为 `mstar verify packet` 新增盲包守卫：出现既有结论或评分标记时，以 `verify.packet-contaminated` 拒绝并给出可执行的恢复方式；观察内容缺少测试输出证据时，仅给出不阻断的提示。
- 新增仅限 CLI 的 `mstar skill-draft generate` 与 `mstar skill-draft promote`，基于显式提供的 Markdown/文本或导出的 JSONL 样本离线生成经人工审查的 skill 草稿；支持脱敏、自动 skill lint 与预算检查，显式晋升时不修改宿主配置、不自动挂载。
- 新增 Prompt-to-Skill 方法参考，覆盖独立复用阈值、操作流程、人工审查清单及与 Skill Purpose Test 一致的晋升条件，并从 `mstar-skill-authoring` 链接。
- 新增 **`@mstar-harness/engine/artifact`** 与 `mstar artifact pack|verify|unpack`，提供离线、不可变、自动脱敏的可移植产物包（`mstar-artifact/1`），支持目录与 `.tar.gz` 两种格式，零 `store.db` 访问、零网络 I/O。
- 新增 fail-closed 的产物包校验与安全解包，覆盖文件篡改、大小或哈希不符、未列文件、symlink、路径逃逸、不安全归档与盲测污染，并给出可操作的恢复步骤。
- 新增 `--role blind-verifier` 机械剔除 diff、patch、源码文件、QC 报告、PM 验收与任务报告并记录到 `strippedEntries[]`，同时使用 kernel `redactSecrets` 脱敏并记录 `redacted: true`。
- 新增 `artifact` 命令族（`artifact.pack`、`artifact.verify`、`artifact.unpack`），归属 skill 为 `mstar-artifacts`；仅在维护 MCP profile（`mstar mcp --profile full`）发布，默认 runtime MCP 工具列表与 schema 保持不变。
- 新增宿主无关 Git Hooks（`pre-commit` / `pre-push`）：通过仓库级 `core.hooksPath` 安装到 `.mstar/hooks/`，拦截默认分支提交、暂存修改 locked paths（`.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS`）以及推送到默认分支，并输出原因与恢复方式；保留并串联既有 hooks 路径而非覆盖，支持 `mstar setup --check` / `mstar setup --uninstall-hooks`，并支持 `MSTAR_GIT_HOOKS=off`、`MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`、`MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1` 逃生开关。
- 新增 `mstar setup`：探测 Git 根目录、已安装宿主（`omp`/`agy`/`codex`/`dsh`）与 `.mstar/`/`.mstarc`/`.gitignore` 就绪状态并输出结构化报告；支持 `--level core|full`（默认 `core`）、`--hooks` / `--no-hooks`、`--ci`、`--dry-run`、`--uninstall-hooks`，且不写入全局宿主配置。
- 误调 `mstar plan complete` 时返回明确提示，指向 `mstar plan done` 并附带帮助入口与恢复命令。
- 修复 standalone ad-hoc `mstar verify`：更新 `prototype_file` / `--prototype-revision` 时同步 `manifest.json` 与 `digest.md` 的 `prototype_revision`（保留 plan-backed 冲突保护）；`digest.md` 的 `goal_contract` 行改为有界摘要并附 plan/manifest 指针；顶层 ad-hoc steering memo 恢复命令不再包含 `--plan ad-hoc`。
- 在 `skills/orche/references/anchor-prepare.md`、`skills/mgr/SKILL.md`、`skills/mstar-roles/references/prototyper.md` 新增原型预检护栏：最多 1 轮修复上限（`p1` 加最多一轮可选 `p2`）、blocking 与 cosmetic-advisory 分级门禁，以及轻量单文件原型范围与体量准则。
- 新增统一的**工作台顶栏模式分段**（`审查与产物 | Issues | Milestones`）与懒加载、只读的 Issues 和 Milestones 面板，由 `GET /api/issues`、`GET /api/issues/<id>` 与 `GET /api/milestones` 提供数据：支持筛选、Issue 详情与只读 CLI 命令复制，非 GET 方法被拒绝，且不打开也不创建 `store.db`。
- 强制执行 **OD-004**：`--target`、`--file`、`--bundle` 与 `/p/...` deeplink 范围从不加载 Issues 与 Milestones（能力关闭、路由以 `view.scope-issues-disabled` 拒绝、前端隐藏入口且零请求）。
- 新增 `mstar view serve --embed=sidebar|panel` 紧凑嵌入界面，继承宿主主题与语言（`?theme=light|dark`、`?lang=zh|en`），支持一键弹出到 `?full=1`，切换标签、主题、语言时不重载原型，且全部视图资源保持离线纯净。
- 新增 `mstar view serve --frame-ancestors <origins>`，接受显式 `'self'` 或同站来源白名单（精确主机或回环别名；使用 `--trust-proxy` 时在请求时按转发后的公共 origin 校验）；`*`、非法与跨站条目以可操作恢复步骤拒绝（跨站祖先无法发送 `SameSite=Lax` 会话 cookie），`--embed` 默认 `'self'`，两者都未设置时保持 `'none'`，白名单作用于外层 HTML 与嵌套沙箱帧（沙箱保持 `sandbox allow-scripts` 与 `'self'`），静态资源保持 `frame-ancestors 'none'`。
- 新增 `mstar view serve --bundle <path>`（无需 harness 目录），以 fail-closed 方式校验可移植产物包，安全解包到临时目录并在关闭时清理，强制只读，并通过 `GET /api/bundle` 暴露 manifest；同时新增 **Artifact Bundle Inspector** 界面，区分 `owner-full` 与 `blind-verifier` 并以 `Stripped for blindness` 标记被剔除条目。
- Issue 列表在单次分页查询中读取 provider，嵌入 Pop-out 携带当前主题与语言，bundle CLI 片段将显示名与命令路径分离，未暴露路径时使用诚实占位符。
- 在 `docs/commands.md` 中补充新的 `view serve` 参数、只读协作路由与 `available: false` 降级说明。

### Changed

- 将 `@deepseek-ai/dsh-*` peer 与 devDependency 通道从 `0.3.0-rc.3` 升到 `0.4.0-rc.1`，根 `package.json` 的 `@deepseek-ai/dsh-client-ui-plugin-manager` override 同步到 `0.4.0-rc.1`；cordis 迁到 rc.1 cohort 的 `~4.3.0` peer 范围，schemastery 迁到 `^3.21.0`，与 `dsh-*@0.4.0-rc.1` 的声明一致。
- `dsh-llm-fallbacks` 两处 pin（`packages/dsh` devDependency 与 CLI `mstar.dshLlmFallbacks`）升到 `0.10.0`；其 peer 接受 `^0.4.0-rc.1`（同时保留 `^0.3.0-rc.3` 兼容上一版本线），本包消费的结构化服务面未变。
- 0.4 适配：将 `MessageSourceMap` 声明改到 `@deepseek-ai/dsh-llm/types`，测试假 `agents` registry 的 seam 从 `register` 更名为 `enter`，并修复安装 e2e 中既有的 `Bun.spawnSync` 探测类型错误。已删除的 workflow/ralph 工具与包、`AgentFactory.start()`、`session.search`、subagent `outputSchema`、system-prompt `Config` 可变性、compaction/ptc-runtime 与 preset delegation 改动均未触达本包消费的 seam。
- 收紧 `mstar.review/v1` 发现项校验：引入封闭小写 **`PR_REVIEW_CATEGORIES`** 枚举（`bug`、`security`、`perf`、`tests`、`tech-debt`、`migration`、`dx`、`docs`），并导出 **`normalizePrReviewCategory`** 在 `synthesizeReview` 中归一化常见别名。
- 为 `mstar.review/v1` 新增 **`coverage_notes`** 与 **`truncated_scopes`** 专用字段，对带 `category` 的发现项强制要求仓库相对路径 **`file_path`**，并导出 **`extractFilePathFromEvidence`** 在 `synthesizeReview` 中进行无副作用回填。
- 扩展 **`prReviewSeatPrompt`** 与 `review.seat-prompt`，新增可选 `--pr-intent` 与 `--prior-findings` 透传（以不可信数据围栏包裹并中和闭合标签），并使 Stage 2 输出契约对齐分类枚举、噪声上限（`may-fix + nit <= 5`）、分阶段开关处理与覆盖说明分流。
- 为实现与审查人员新增共享的**安全工程**参考，涵盖执行 sink 隔离、失败关闭、信任边界、匹配部署形态的防护及残余风险。
- 在 QC 检查清单、审计指引和 PR 审查安全席位提示中加入精简引用，避免装饰性的安全修复。
- **刷新 README 双语对与安装指南：** `README.md` 与 `README_CN.md` 简要覆盖 `@mstar-harness/cli setup` 与 Git hooks、技能 `core`（18 个技能）与 `--level full`（46 个技能目录）分层、`mstar view` 的 `--embed`/`--frame-ancestors`/`--bundle` 与只读 Issues/Milestones 面板、v14 `mstar issue-sync` 及只读 `remote` 观测缓存、默认五家族 MCP profile 与 `--profile full`，以及 `mstar artifact`、`mstar audit drift`、`mstar skill-draft` 入口指引。`INSTALL.md` 补充 `@mstar-harness/cli setup` 就绪报告、参数、hook 串联与逃生开关、卸载、`init --level core|full` 及 MCP 工具 profile 说明。
- **刷新 dsh README 双语对：** `packages/dsh/README.md` 与 `README.zh.md` 更新为内嵌 `mstar view serve --embed=sidebar` 的薄 iframe 壳（不再把已退役的本地面板视图描述为现状）、单一完整的 `harness-skills/` 镜像（包含全部 46 个技能目录，dsh 上无 `harness-skills-full/` 拆分）、默认 `runtime` MCP profile 与 `--profile full` 的差异，并重新记录 `README.i18n.yaml` 哈希。
- **更新命令与运行时参考：** `docs/commands.md` 和 `docs/runtime-reference.md` 记录 `@mstar-harness/cli setup`、`mstar audit drift`、支持可重复 `--bot-check` 及 `requiredCi: none` 诊断的 `mstar pr checks`、`mstar verify packet` 盲包守卫（`verify.packet-contaminated` 拒绝与缺少测试输出的提示）、`mstar artifact pack|verify|unpack`、`mstar skill-draft generate|promote`、`mstar issue-sync`、`mstar view serve` embed/bundle 参数、技能 `core`/`full` 分层及共享的安全工程参考。
- **对齐现状规范与迁移指南：** `docs/specs/architecture/**`、`docs/specs/README.md`、`docs/migration-6.0.md`、`CONCEPTS.md` 及 `docs/knowledge/**` 中的现状示例更新为按 provider 区分的 GitHub/Linear 绑定、`remote` 模式仅作已校验只读观测缓存、默认五家族 MCP profile、`mstar view` 作为唯一 UI，以及 setup Git hooks；不再把已退役的 `mstar dashboard`、`@mstar-harness/ui`、remote outbox 与 `migrate-export`、`store-remote-outbox.ts` 和旧版 20 工具 / 94 命令 id 默认 MCP 列表描述为现状，`docs/adr/` 历史记录保持不变。
- 以引擎渲染的 **Gate Card V1** 布局替换旧版纵向 PR 评审正文：由 `renderReviewMarkdown(review, options?)` 输出 `## <emoji> Verdict: \`<token>\` · <score> / 100`、可选的 `Round N · \`<sha7>\` · Gate <floor>` 元数据行、居中单行四列严重度统计表（非零计数加粗）、内联 `summary_md`，以及始终存在的 `### Findings` 段落（`#### <emoji> <location> — <title>` 下的 `Why`/`Fix` 块与空发现项文案）。
- 从 `@mstar-harness/engine/review-qc` 导出 `RenderReviewMarkdownOptions`、`renderVerdictHead`、`renderTallyTable`、`renderFindingBlock` 以及 `renderReviewMarkdown(review, options?)`，并将 `REVIEW_EMOJI.nit` 改为 `⚪`（`\u26AA`）。
- 为 `MstarReviewFinding` 新增可选 `fix?: string` 字段（纳入封闭信封键集，校验错误码 `review.invalid-fix`，经 `synthesizeReview` 透传，且仅在非空时渲染 `- **Fix**:`）；`validateFindingDoc({ prVariant: true })` 行为保持不变。
- 保持 `mstar pr checks` 对 Gate Card V1 正文的解析与结算兼容（`parseBotReviewComment` / `evaluatePrChecks`）；`mstar-inspector` 发布代码可通过导出的渲染器、`fix` 字段与 `⚪` nit 表情适配新布局。
- 默认 `mstar mcp` runtime profile 收口为五个核心控制面族 —— `status`、`plan`、`verify`、`view` 与 `schema`（23 个命令 id），仅发布 `mstar_status`、`mstar_plan`、`mstar_verify`、`mstar_view` 与 `mstar_schema`；`mstar_store` 不发布。
- 其余全部 MCP 发布命令族与维护 action（`workflow.*`、`session.*`、`iteration.*`、`worktree.*`、`issue.*`、`milestone.*`、`sdd.*`、`audit.*`、`lint`、`roles.*`、`review.*`、`pr.*`、`harness.*`、`doctor`、`host.*`、`persist.*`、`issue-sync.*`、`artifact.*` 及 `plan.findings-cleanup`）移入 `mstar mcp --profile full`，完整 23 个工具的 MCP 目录保持不变；干净切换、不保留兼容别名，CLI 命令面 100% 不变。
- 隐藏调用保持可操作：同族隐藏 action 以 `<id>.profile-hidden` 拒绝并指向 `mstar mcp --profile full`；整族隐藏工具名调用返回指向 `mstar mcp --profile full` 的传输错误；仅 CLI 的 store 族返回 CLI 恢复路径与 `mstar schema --family store`；`mstar_schema` 标注隐藏成员 `profile: "full"`、仅 CLI 成员 `transport: "cli"`。
- 真实 stdio `tools/list` 实测：默认 runtime 从 20 个工具 / 30,608 JSON schema 字节降至 5 个工具 / 9,986 字节（-67.4%），`--profile full` 保持 23 个工具 / 33,812 字节。
- 同步更新运行时参考、命令参考、架构规范、架构模式知识笔记、安装指南与架构决策记录。
- 将设计系统源迁至仓库级 `design-system/`（`tokens.css`、`prototype.html`、`snapshot.json`、`snapshot.ts`、`prototype-baseline.ts`）；`mstar view` 从 `design-system/tokens.css` 构建 CSS，并由 `bun run design-system:snapshot:write` / `bun run design-system:snapshot:check` 取代原包内脚本。
- 干净移除 `@mstar-harness/ui`（`packages/ui/`）与 `mstar dashboard` 命令、服务、旧 web 客户端、构建脚本、注册项、`./dashboard` 导出、发布面与 CI job（`test-ui`、`test-cli-web`），不保留兼容别名；`mstar view serve` 成为唯一界面，其只读 `/api/issues`、`/api/issues/<id>` 与 `/api/milestones` 路由经 `packages/engine/src/application/collaboration-view.ts` 读取。
- 将 DSH 右侧栏面板替换为薄 iframe 壳：宿主 `mstar/viewMount` 解析会话工作区，并以校验后的 frame origin 与宿主语言启动或复用 `mstar view serve --embed=sidebar`；客户端渲染带 `theme`/`lang` 查询透传的 iframe、`?full=1` 弹出链接，以及工作台不可用时的明确恢复引导与重试。
- 从 CLI 与 DSH 包移除 `@mstar-harness/ui`（CLI 同时移除其 React/React DOM 依赖，DSH 保留薄 iframe 壳所需的 React），并删除旧面板通道（`panelSnapshot`、`dashboardView`、milestone 写入）；`packages/dsh/src/gates/**` 保持不变。
- 更新 README、README_CN、运行时参考、架构规范、DSH README 语言对与 CLI task-family 索引，去除 dashboard 引用并指向 `mstar view`，同时以架构决策记录记下单 UI 决策。
- 新增 **core/full 技能分层**：默认 `core` 暴露九个核心 `mstar` 入口/高信号技能及全部九个精选伴随技能，`--level full` 暴露全部 `mstar-*` 主题技能；仅 full 提供的技能仍保留在包内，可按路径读取。
- 保护全部九个伴随技能（`bro`、`grill-me`、`ketchup`、`reframe`、`sharpen`、`teach`、`technical-writing`、`unslop`、`why`），两个层级均保留；不删除、不重命名、不从分发中移除任何伴随技能。
- 有界单问题及单模块低风险修复默认采用 **轻量 `mstar-core` 验证**（Goal Contract、锁定的失败契约测试、快速的只读独立 verifier），不强制阻断 dual-seat QC；多任务、跨域、高风险及安全敏感计划默认保留完整 dual-seat QC：经 `mstar review seats --dual "<owner>: <reason>"` 运行 `qc-specialist` + `qc-specialist-2`；其他非 expanded/PR-bot 感知流遵循 `mstar review seats` 规则。
- 修复 `mstar lint --type plan` 的未知 frontmatter 字段诊断：列出准确的可用计划字段，并给出可执行的恢复操作。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 7.0.0-rc.1**。

## [6.6.0] - 2026-12-26

### Added

- 为 **`view list` 新增增强摘要字段**（`deeplinkPath`、`primaryFile`、`latestCheckpoint`、`latestVerdict`、`openMemoCount`、`updatedAt`），无需读取 `store.db` 并对验证备忘录清单与 steering 文件去重计数。
- 新增**仅限 CLI 的 `mstar-harness view decide`**，通过精确 `bundleId`/`relPath` 匹配直接向 `notes` 或 `evidence` 审查包的 `owner-decisions.md` 追加一条 Owner 决策回执（不暴露于 MCP `mstar_view`；显式调用 `action: "decide"` 返回 `view.decide.cli-only` 拒绝）。
- 新增**只读 `mstar-harness status snapshot`**（`--harness`、`--root`、`--pending`），单次返回有界的活跃执行工作流视图（`store.db` 缺失、暂存或不可读时优雅降级）与无需 `store.db` 的审查包及待决决策列表，不包含终态历史、令牌与会话 ID。

### Changed

- 完成验证（`verification`、`verify`）、PR 评审（`prreview`、`prreview-execution`、`pr-checks`、`pr-review`、`pr`、`review`、`prreview-execution-cli`、`pr-review-cli`、`review-cli`）与工作树/路径（`process`、`worktree-cleanup`、`worktree`、`cleanup`、`path`、`worktree-cli`、`path-resolve`）集群的测试再平衡：将跨层重复的边界矩阵收敛至唯一归属层，提取文件内夹具与辅助函数，将重复场景表格化，并为合并后的多子进程用例补充显式 30s 超时；同时原样保留受保护的 CI 分片路径、`tsconfig.test.json` 条目与 `gate-registry.ts` 选择器，零生产代码改动。
- 完成 lint/schema/authoring（`lint`、`document-schema`、`document-frontmatter`、`design-md`、`compound`、`audit-static`、`skill-authoring`、`lint-cli`）、dispatch/roles/capability-pack（`dispatch`、`role-capability-packs`、`drt-startup-contract`、`roles`、`task-packs`、`review-selection`、`roles-cli`、`dispatch-cli`、`roles-corpus`）与 execution/coordination（`execution-coordination`、`execution-entries`、`delivery-check`、`execution-consumers`、`run-resume`）集群的测试再平衡：将跨层重复矩阵收敛至唯一归属层，提取文件内夹具与辅助函数，将重复场景表格化，统一临时目录清理，并为合并后的子进程用例补充显式 30s-120s 超时；同时原样保留受保护的 CI 分片路径、`tsconfig.test.json` 条目、`gate-registry.ts` 选择器与 `guard-facts.ts` 选择器，零生产代码改动。
- 完成 CLI、MCP、适配器、导航夹具、内核与命令测试套件的再平衡（`mcp-harness-root`、`command-adapter`、`tools-v2-smoke`、`mcp-identity`、`mcp-fold`、`store-collaboration`、`sdd-review-process`、`remote-provider-isolation`、`dsh-adapter`、`remote-host-roundtrip`、`verify-mstar-hermetic`、`plugin-version-alignment`、`global-cli`、`codex-agent-files`、`agy-agent-files`、`remote-sandbox-handoff`、`store-db`、`local`、`status`、`local-host-health`、`planboard`、`execution-adoption`、`execution-discard`、`definitions`、`collaboration-github-remote`）：提取文件内夹具与辅助函数，将重复场景表格化，修复临时目录泄漏，并为合并后的子进程用例补充显式 30s–90s 超时；同时原样保留受保护的 CI 分片路径、导出夹具 ID 与 `gate-registry.ts` 选择器，零生产代码改动。
- 完成 `packages/dsh/tests/` 下 24 个测试文件的再平衡，覆盖门禁（`dispatch-gate`、`role-gate`、`workflow-gate`、`worktree-l2`、`lease-gate`、`team-dispatch-gate`、`fork-gate`、`fallbacks-advisory`）、命令/目录/流程（`native-commands`、`catalog`、`role-persona`、`misc-seams`、`host-adapter`、`team-agent-flow`、`agent-flow-workflow`、`system-prompt`、`agent-flow`）以及技能校验/回退/席位（`skill-lint`、`fallbacks-seeds`、`skills-mount`、`workspace-resolution`、`persona-seam-probe`、`leaf-seat`、`harness-state`）：提取文件内夹具与辅助函数，将重复场景表格化，修复临时目录与日志器泄漏，移除未使用的夹具字段，并为合并后的多子进程用例补充显式 30s–60s 超时，零生产代码改动。
- 完成 `packages/dsh/` 下 15 个面板、引擎状态、运行时、桥接与端到端测试文件的再平衡（`panel-milestone-write`、`panel-snapshot-endpoint`、`engine-status-endpoint`、`panel-navigation`、`engine-status-emission`、`engine-status-store`、`store-cutover`、`execution-read`、`goal-bridge`、`e2e-session`、`plan-mode-bridge`、`install-doctor-e2e`、`install-e2e`、`bundle-layer`、`scripts/check-composition-report.test.ts`）：提取文件内夹具与辅助函数，将重复场景表格化，在条件收敛前补齐显式断言，修复临时目录与 fiber 清理泄漏，移除未使用夹具字段，并为合并后的多步骤用例补充显式 30s 超时，零生产代码改动。
- 完成 25 个 `scripts/**/*.test.ts` 测试文件以及按关注点拆出的 3 个 `scripts/skill-eval/runner-*.test.ts` 文件的再平衡，覆盖 drift-lint 与契约守卫、skill-eval runner/manifest/report/closure/compare 套件、lint 门禁扫描器以及发布/打包/CI 脚本：提取文件内夹具与辅助函数，将重复场景表格化，精简计划叙事注释并保留契约指针与活约束注释，并按关注点拆分超大 skill-eval runner 套件；保留全部唯一行为契约与门禁规则，零生产代码改动。净减行数由代码去重与注释/空行清理共同构成；原本紧凑的文件保持未改动。
- 审阅了 `packages/omp`、`packages/opencode-v2` 与 `hooks/` 下全部 24 个归属测试文件，并压缩其中 12 个（其余 12 个已紧凑文件保持不变），覆盖协调者身份/扩展、Gate-1/Gate-2 一致性、目标校验、存储切换、OpenCode V2 入口/资产/门禁、git-guard、写入门禁与校验停止钩子：提取文件内共享夹具与断言辅助函数，将重复的拒绝与配置位置用例表格化，并为合并后的 git-guard 绕过用例补充显式超时，零生产代码改动。
- 完成 view、dashboard 与 UI 测试套件的再平衡（`engine/test/view`、`engine/src/application/dashboard-view`、`commands/test/view`、`commands/test/view-regressions`、`commands/test/view-server`、`commands/test/view-events`、`cli/web-view/interactions`、`cli/web-view/ux-v2`、`cli/web-view/web-view`、`cli/test/dashboard-server` 以及 UI 的 screen/component/locale/tokens 套件——私有包 `packages/ui` 无独立包 changelog 路由，其纯测试再平衡记录在本仓库级条目中）：提取共享夹具与辅助函数（含命令包内共享的 `view.test-support` 模块），将重复场景表格化，将 2,022 行的引擎 view 套件精简至 1,500 行以下，把持久化文本快照断言改为 owner-decision 记录的语义断言，并为 SSE 监听测试补充显式 30s 超时；生产代码零改动。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.6.0**。

## [6.5.0] - 2026-12-25

### Added

- 为 `mstar lint --type test-hygiene --diff-base <ref>` 新增**三项反膨胀结构检查**：`twin-file`（同目录或跨 `src/`+`test/` 层的重复测试文件）、`bloated-file-growth`（超过行数阈值且新增或净增长的测试文件）以及 `accretion-ratio`（净增测试行数至少 80 行且超过测试/生产代码行比例阈值的 diff）。
- 扩展 `.mstarc` 的 `[testing]` 配置段，新增 `twin_file`、`bloated_file_growth`、`max_test_file_lines`、`accretion_ratio` 与 `max_test_to_prod_ratio` 配置项（省略时，`twin_file` 继承 `[testing] ratchet`，而 `bloated_file_growth` 与 `accretion_ratio` 默认为 `warn`），并在本仓库 `.mstarc` 中启用默认值（`twin_file=error`、`bloated_file_growth=warn`、`max_test_file_lines=1500`、`accretion_ratio=warn`、`max_test_to_prod_ratio=1.5`）。
- 新增**增量 test-hygiene 棘轮**（`mstar lint --type test-hygiene --diff-base <ref>`）、**对称 locked-paths CI diff 门禁**（`mstar lint --type locked-paths --diff-base <ref>`）与**确定性架构导入边界检查**（`mstar lint --type arch-boundary`）。
- 扩展 `.mstarc` 支持可选 `[testing]`（`ratchet = warn | error | off`、`invariant_paths`）与 `[architecture]`（可重复 `deny_import = <fromGlob>-><toGlob>`）配置段，并挂载 `scripts/lint-test-hygiene.ts`（`bun run lint:test-hygiene`）。
- 在 `packages/engine`（`document-schema.ts`、`plan-quality.ts`）新增可选计划 frontmatter 字段 **`rollout_safety`**（`feature-flagged`、`reversible-migration`、`irreversible-contract`），将回滚成本与最低验证义务关联。
- 将计划质量门禁与运行时规范中的通用 **`Evidence type`** 标签 `test` 干净替换为显式三层枚举（`hermetic-e2e | contract-integration | invariant-unit | trace | screenshot/video | manual checklist`），不保留别名。
- 倒置默认测试金字塔为黑盒 `contract-integration` 与本地 `hermetic-e2e`（零 mock 纯核心 `invariant-unit` 作为显式例外），并记录于 `docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md`、`AGENTS.md` 与相关运行时 skills（现行使用 opt-in `.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS` 防篡改锁；自动化 `lock-tests`/`unlock-tests` CLI 与 CI diff-gate 为后续规划项）。
- 新增 **`/codebase-test-rebalance`** 受限可写直达任务包（`commands/codebase-test-rebalance.md`、`skills/mstar-coding-behavior/references/command-entries/codebase-test-rebalance.md`、`skills/mstar-coding-behavior/references/direct/test-rebalance.md`），含五条处置路径与五条硬护栏，并同步注册到 `entry-inventory.md`、`mstar-man`、`PROJECT_COMMAND_NAMES`、task-pack 规范、skill 预算清单及 4 条路由回归用例。
- 新增**验收测试防篡改锁定管理**（`mstar verify lock-tests` / `mstar verify unlock-tests`），以 `<harness>/locked-paths.json` 为真相源，校验仓库边界并拒绝路径穿越与符号链接逃逸，解锁时记录 `unlocked_records[]` 审计条目。
- 新增**项目本地隔离验证脚手架与健康检查**（`mstar verify bootstrap` / `mstar verify doctor`），面向 `.agents/skills/verify-<app>/` 检查目录结构、`sync_commit` 漂移与隔离线索。
- 新增**隔离端到端旅程执行与行为验证防降级**（`mstar verify journey` 与 `detectUnitOnlyBehavioralProbe`），拒绝将纯单元测试冒充行为探针，放行真实构建产物、集成/契约测试及隔离 E2E 命令；失败旅程自动生成 Steering Memo。
- 在 `mstar verify record` 与 `mstar verify journey` 中新增 **`--ability-to-fail` / `ability_to_fail`** 字段，并在 `digest.md` 中新增对应可证伪证据列。
- 初始化仓库级本地行为验证驾驶舱 **`.agents/skills/verify-mstar/`**（`SKILL.md` 与 `features/README.md`），并在 `packages/cli/test/verify-mstar-hermetic.test.ts` 中新增 3 条本地隔离 Hermetic E2E 旅程，覆盖构建后的 CLI/SQLite store/防篡改 write-gate、`mstar lint` 棘轮套件以及 `mstar view serve` 本地回环工作台。
- 将 `packages/cli/src/mcp/view-fold.test.ts` 中基于 `mock.module` 的子进程测试迁移重构为黑盒契约集成测试 `packages/cli/test/mcp-view-effects.test.ts`。
- 在仓库 **`.mstarc`** 中启用 `[testing]`（`ratchet=error`、`invariant_paths=packages/engine/src/kernel/**`）与 `[architecture]`（在全仓源代码与测试文件上验证通过的 `deny_import` 规则），并同步收敛 `docs/commands.md`、`docs/runtime-reference.md`、`README.md` 与 `README_CN.md` 中的 `mstar verify`、`mstar lint`、三层证据类型与可选 `rollout_safety` 说明。

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.14（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.14。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.14。无需适配层改动。
- 将 **`packages/cli/src/`** 下的存量测试再平衡至 **`packages/cli/test/`**：提升 `command-adapter`、`command-adapter-scope-load`、`leaf-seat-refusal`、`installer-safety`、`mcp/seat` 中的非重复契约，迁移 `global-cli.test.ts`，移除重复用例并同步更新 `// see` 注释指向（`packages/cli/src/` 现已清零含 mock 测试文件）。
- 将 **`packages/cli/src/rex-status.test.ts`** 与 **`hooks/src/rex-status.test.ts`** 中的 `spyOn(process.stdout, "write")` / `spyOn(console, "log")` 替换为零 mock 子进程探针，直接校验 stdout 纯净性。
- 再平衡 `packages/commands` 测试布局：将含 mock 与真实 I/O 边界测试从 `src/` 迁至 `test/`（`packages/commands/src/**/*.test.ts` 从 54 个文件 / 22,500 LOC 降至 15 个文件 / 2,779 LOC，清零 `src/` 下的 `mock.module` 与 `spyOn(` 调用，并将 `dist/` 中的 `.test.d.ts` 输出从 54 降至 15，39 个已删除/迁移套件不再发出声明文件）。
- 将 `workflow.resume` 未编码异常探针收敛至 `packages/commands/test/uncoded-family-failures.test.ts`，将 `lookupRegistrationRetry` 编码异常探针独立隔离至 `packages/commands/test/execution-entries-coded-lookup.test.ts`，删除空文件 `envelope.test.ts`，并将 10 个极小导航/冒烟文件合并进 `packages/commands/test/navigation-families.test.ts` 及现有 `packages/commands/test/` keeper，同时同步更新 `gate-registry.ts` 中对应的 `testSelector`。
- 将 13 个 `@mstar-harness/engine` 测试套件从 `packages/engine/src/` 重平衡至 `packages/engine/test/`（`packages/engine/dist/` 下产出的 `*.test.d.ts` 构建产物从 76 降至 63）：迁移 10 个真实 I/O 套件（`execution-workflow`、`verification`、`view`、`store`、`execution-consumers`、`run-resume`、`execution-ledgers`、`issue-execution-atomicity`、`store-read`、`collaboration-migration`），合并 2 组同名重复套件（`lifecycle-branches`、`session-identity`）至 `packages/engine/test/` 对应文件，并在迁移 `issue-batch.test.ts` 时移除内部协作者 spy、改为基于真实 SQLite `issue_moves`（覆盖 `staged` 与 `switched` 阶段）的冻结断言。无运行时行为改动；同步更新 `packages/commands/src/gate-registry.ts` 中一处 `gate-registry` `testSelector` 路径（及 `packages/cli/test/collaboration-acceptance.test.ts` criterion-5 `OWNERS` 路径），并为 engine `test` 脚本串联限定范围的 `tsconfig.test.json` `typecheck:test` 检查。
- 将 **`/codebase-test-rebalance`** 升级为 V2：新增纵向域模式（`--domain <name>`）、单归属层级契约（`engine` / `commands` / `cli` / `hosts`）、七条处置路径（新增需跨层 Ability-to-Fail 证明的 `Deduplicate -> Single Owner` 与 `Compress -> Table-Driven / Journey`）及硬护栏 6（**Anti-Relocation-Only Gate**：净 Test LOC 降幅 `< 15%` 且 `>= 80%` 文件变更为纯 `git mv`，或新增同包双胞胎文件，判定为 `Layout-Only (Rebalance Incomplete)`）。
- 记录 `.mstarc [testing]` 的 V2 `test-hygiene` 防膨胀配置项（`twin_file`、`bloated_file_growth`、`max_test_file_lines`、`accretion_ratio`、`max_test_to_prod_ratio`、`ratchet = off` 总开关、`MIN_ACCRETION_NET_TEST_LINES = 80` 降噪底线）与诊断码（`lint.test-hygiene.twin-file`、`lint.test-hygiene.bloated-file-growth`、`lint.test-hygiene.accretion-ratio`）。
- 同步更新 `docs/commands.md`、`docs/runtime-reference.md`、`README.md`、`README_CN.md`、`AGENTS.md` 与路由回归语料（更新 3 条用例并新增 `entry-test-rebalance-relocation-only-gate`，总数增至 50 条）。
- 完成 `sdd`、`audit`、`status`、`dashboard`、`execution-ledgers`、`local`、`store` 与 `validation` 的 V1 垂直测试去重：移除跨层重复断言，将 `*-family.test.ts` 双生测试文件（`audit-family`、`sdd-family`、`dashboard-family`、`execution-ledgers-family`、`local-family`、`store-family`、`validation-family`）合并进单一归属套件，并将过大的 `local` 与 `validation` 套件拆分为无双生后缀的独立文件（`local-host-health.test.ts`、`validation-lint-corpus.test.ts`、`validation-lint-git.test.ts` 与 `validation-lint.test-support.ts`）。
- 同步更新 `gate-registry.ts` 中对应的 `testSelector` 与 `sdd.ts`/`validation.impl.ts` 中的注释引用至新的单一归属测试文件，未修改任何生产行为。
- 完成 workflow、iteration、plan、execution-ledgers 与 persist 领域的 V2 垂直测试重构（28 → 22 个文件，33,373 → 22,109 行，净减 11,264 行 / -33.8%，无新增双生套件，未修改任何生产行为）。
- 将跨层重复断言收敛至单一归属套件：将 `execution-registration`、`workflow-adopt-terminal`、`workflow-register-refusal`、`workflow-reopen`、`workflow-register` 与 `iteration-plan-path` 并入各自归属套件；将文件系统断言从 `packages/engine/src/domains/workflow/plan-path.test.ts` 迁入 `packages/engine/test/plan-path.test.ts`；将 `packages/commands/test/iteration-commands.test.ts`（1,559 → 1,463 行）与 `packages/commands/test/plan.test.ts`（1,869 → 1,375 行）压至 1,500 行以内；原地精简受保护 CI 分片 `packages/cli/test/execution-session.test.ts`、`packages/cli/test/workflow-close.test.ts` 与 `packages/cli/test/persist.test.ts`，并完整保留所有 `gate-registry.ts` 选择器标题。
- 完成协作测试再平衡，覆盖 store/collaboration 集群（`collaboration-store`、`collaboration-migration`、`store-read`、`store`、`collaboration-identity`、`collaboration-repository-scope`、`store-execution`、`store-remote-outbox`、`cli/store-read`）与 issue/sync/move 集群（`cross-authority-move`、`issue`、`issue-execution-atomicity`、`issue-batch`、`issue-remote`、`issue-contracts`、`issue-sync`、`issue-cutover`、`remote-issue-batch`）：提取文件内夹具、收敛重复快照/夹具/拒绝断言辅助函数、将重复场景表格化，并原样保留受保护的 CI 分片路径与固定测试标题，未修改任何生产行为。
- 将 `packages/commands/test/issue-sync-family.test.ts` 合并重命名为 `packages/commands/test/issue-sync.test.ts`，删除 `*-family` 双生文件，并同步更新 `packages/commands/src/gate-registry.ts` 中对应的两条 `testSelector` 引用。
- **`mstar-harness view list`：** 新增只读命令 `view.list`（`--root <notes|iterations|evidence>`、`--pending`、`--harness <path>`），并接入 `mstar_view`（`action: "list"`），返回如实的每个 bundle 决策计数（`pendingCount`、`approvedCount`、`changesRequestedCount`、`fileCount`）。目标拒绝提示（`view.target-not-found`、`view.target-ambiguous`、`view.file-not-found`）现统一指向 `mstar view list`。
- **`mstar-harness view decisions --wait`：** 新增基于文件监听的等待模式（`--wait`、`--timeout <seconds>`、`--since <receiptId>`），零 `store.db` 依赖；收到新回执时返回 `{ decisions, records, newRecords, waited }`，超时时以 `view.wait-timeout` 拒绝并给出恢复说明。
- **审查包过滤与安全加固：** 在 bundle 文件列表与 `fileCount` 中排除 `owner-decisions.md`，并在 `GET /api/document` 与 `GET /view/*` 上对嵌套 `.mstar` 路径段返回 `view.sensitive-path`（HTTP `403`）。
- **原型版本推断（`I-001579`、`I-001578`）：** 将 `pN` 版本推断限定在 `prototypes/` 目录内，单侧证据版本不再产生多余的 `+` 分隔符，并保持规范小写 `pN` 归一化（`I-001578`）。`I-001575` 指向的历史已组装 changelog 文案保持冻结不改。
- **物理局域网网卡优先：** `--bind lan` 在继续排除回环、链路本地与 Tailscale `100.64.0.0/10` 地址的基础上，优先选择非虚拟 IPv4 网卡。
- **Markdown 渲染与构建期生成视图资源：** 复用共享 frontmatter 提取，为被阻止链接（`<span class="blocked-link">`）和表格（`<div class="table-wrap">`）添加包裹容器，将 `packages/commands/src/view/assets.generated.ts` 加入 `.gitignore`，并在 `packages/cli` 的 `typecheck:src` 中重新生成。
- 重构 `mstar view` 前端工作台（UX v2）：将单体脚本拆分为专注模块（`dom`、`api`、`sidebar`、`stage-proto`、`stage-doc`、`stage-evidence`、`stage-history`、`decision-dock`），以单条 44px 顶栏、右侧可折叠决策栏（窄屏底部 Sheet）和零重载常驻原型 iframe 槽位取代旧版多层工具栏，并支持 `p1 ↔ p2` 并排对比与基于 `transform: scale()` 的视口缩放。
- 在卡片、侧栏和待办收件箱排序中统一真实三态语义（`pending` / `changes_requested` / `approved` / `none`），新增制品优先默认打开（最新 `pN` 原型 → `goal-contract.md`）、`owner-decisions.md` 防御性过滤、**复制 orche 摘要**导出，以及已裁决 Steering Memo 的 `mstar verify resolve-memo` 一键复制命令。
- 构建期直接注入 `packages/ui/src/styles/tokens.css`，支持系统主题检测并修复深色模式按钮 WCAG AA（`>= 4.5:1`）对比度；移除测试全局挂载与离线演示夹具（`I-001555`），并修复侧栏切包时先重置过滤再扩窗的顺序问题（`I-001557`）。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.5.0**。

## [6.4.0] - 2026-12-24

### Breaking

- **`resolveSkillRoot("claude")` 返回路径变更：** `resolveSkillRoot("claude")` 现返回 `${CLAUDE_SKILL_DIR}/../<skill>`（由当前已加载 skill 的 base dir 推导的插件兄弟 skill 目录），`skills/mstar-host/references/hosts/claude.md` 已同步该路径。升级指引：基于 `${CLAUDE_SKILL_DIR}/../<skill>` 解析 Claude skill 文件，并将任何硬编码的 skill-root 预期更新为该插件兄弟目录布局。
- **破坏性导出重命名（clean cut，无别名）：** `@mstar-harness/engine/kernel` 将 `LEAD_IDENTITIES` 重命名为 `DELEGATING_IDENTITIES`，不保留兼容别名。升级指引：将 `LEAD_IDENTITIES` 导入替换为 `DELEGATING_IDENTITIES`，并通过 `DISPATCH_MATRIX` 查询允许的派发目标。
- **可执行 `DISPATCH_MATRIX` 与 `pm+orche` 派发 caller 身份：** 派发授权现由共享 `DISPATCH_MATRIX` 驱动（`orche` 与 `pm+orche` 可派发 12 个规范 leaf 角色 + `mgr`；`pm`/`pm-iteration` 与 `mgr` 仅可派发 12 个规范 leaf 角色；`drt` 零委派）。`pm+orche` 仅作派发 caller 身份（经 `MSTAR_SESSION_IDENTITY=pm+orche` 或 `dsh` `Config.dispatchBinding` 声明），**非** wire actor——wire actor 仍为 `pm|mgr|orche`。
- **shape 校验前的终局反递归拒绝：** leaf caller（`drt` 与 12 个规范 leaf 角色）及 empty-binding 子会话在**所有** enforcement 模式（含 `soft`）下均于 Assignment shape 校验之前终局拒绝（`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`）；unknown caller 按 enforcement 分级（`dispatch.caller.unknown`）；未授权的 `pm` -> `mgr` 派发以 `dispatch.target.mgr-unauthorized` 拒绝并给出两个恢复出口。
- **跨宿主对齐与恢复文案：** `dsh`、`opencode-v2`、`omp` 现统一执行共享引擎矩阵与 caller-scoped 反递归；`dispatch.anti-recursion.empty-binding` 与 `dispatch.caller.unknown` 的恢复文案明确多宿主身份声明方式（设置 `MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>`、通过角色绑定 agent 调用或设置 `dsh` `Config.dispatchBinding`）；角色 `Blocked` 规范改为回报所属 `dispatcher` 而非硬编码 `pm`。
- **内部派生与漂移守卫：** `REVIEW_SEAT_ROLES` 改为从规范角色注册表派生，清理 `isReadOnlyAssignmentRole`，并新增 Guard 21 文档与 `DISPATCH_MATRIX` 的交叉检查。
- **入口清单 `Closure` 标识更名（`packages/engine/src/domains/lint/task-packs.ts`）：** 非 pack 的 Layer 0 薄入口（`orche`、`mgr`、`pm`、`pm-iteration`）的 `Closure` 列值由 `lead` 改为 `layer0`；`lead` 不再是合法 `Closure` 值，会报 `taskpack.inventory.malformed`。升级指引：将 `entry-inventory.md` 中 Layer 0 行的 `Closure` 列由 `lead` 改为 `layer0`（这些行仍不声明 `Closure:` 行；`Mode` 列不变）。
- **CLI `ALL_ROLES` 不再包含 `orchestrator` overlay（`packages/cli/src/constants.ts`）：** `ALL_ROLES` 现为 `[...CANONICAL_ROLE_IDS]`（仅 12 个规范叶角色），OpenCode primary overlay 键单独导出为 `ORCHESTRATOR_OVERLAY_KEY`（`"orchestrator"`）。升级指引：原先依赖 `ALL_ROLES` 包含 `"orchestrator"` 来读取 overlay 键的位置，改为导入 `ORCHESTRATOR_OVERLAY_KEY`（或显式写 `"orchestrator"` overlay 键）；仅将 `ALL_ROLES` 用于遍历叶角色。
- **旧版 V1 OpenCode slot 彻底清理：** 从 OpenCode 适配器及其文档（`packages/opencode-v2/README.md`）移除了 `isLegacyV1OwnedSlot` 与旧版 V1 npm（`@mstar-harness/opencode`）/ `morning-star@git+…` slot 自动剥离逻辑，仅保留 V2 npm owned slots。升级指引：V1 用户需手动从 `opencode.json` 中删除旧的 `@mstar-harness/opencode` 或 `morning-star@git+…` 条目（或迁移到 V2 `@mstar-harness/opencode-v2` 插件条目），不要再依赖适配器自动清理。

### Added

- 新增**验证分层读取**：先通过文本、转录、低分辨率媒体、窄页范围、表格单元格或时间窗口定位，再仅对争议、失败或拟判定区域在同一证据句柄上升级复核。
- 新增**逐单元格引用**：汇总、claim 与差异索引表中的每个事实或数值单元格都必须附可核验指针或显式 `unknown`/`missing`，禁止无源数字与静默补零。
- **Quick Notes 首屏摘要：** `mstar view` 现默认打开 Quick Notes 标签页，一屏概览待决事项、阻塞项与下一步行动，并通过次级 Full notes 标签页保留完整记录视图。
- **巡检报告模板：** `orche` 报告参考新增 Quick Notes 巡检摘要章节，要求每次巡检或阶段汇报包含决策、阻塞项、下一步行动与证据指针。

### Changed

- 在 `CONCEPTS.md` 新增**身份与入口术语表（Identity and entry vocabulary）**，明确 `identity`、`leaf role`、`seat`、`coordinator`、`delegating identity`（`DELEGATING_IDENTITIES`，替代已退役的 `LEAD_IDENTITIES`）、`Layer 0 / 2 / 3`（无 Layer 1）、`drt`、`pm-iteration`、`pm+orche`（仅作 caller identity，非 wire actor）、`orchestrator`（OpenCode primary overlay 别名）、`Blocked` 返回 `dispatcher` 以及 `plan-scoped issues`，并附退役术语对照表。
- 统一文档、规范与规则中的**入口与术语表述**：明确 `pm-iteration` 是选择 `pm` 身份的入口（非独立身份），`mgr` 为非交付编排 lead（退役 `middle-layer` / `middle-layer lead`；`Mode: middle-lead` 仍是合法的 `## Entry` machine mode 枚举值），`Blocked` 返回目标统一为 `dispatcher`，计划关联 issue 统一为 `plan-scoped issues`。
- 在 `INSTALL.md` 补充**各宿主默认入口与会话身份声明说明**（`OpenCode` 与 `Kimi Code` 默认 `orche`，`dsh` 根会话默认 `pm`，其余已支持宿主无自动加载；`MSTAR_SESSION_IDENTITY`、`dsh` `Config.dispatchBinding` 与非 `orche` 环境下的 `pm+orche` 复合 caller identity，以 `mstar-dispatch-gates` 为唯一权威），并在 `rules/mstar-entry.mdc` 明确 Cursor 回退路由（多会话/跨会话目标进入 `orche`，单计划/迭代交付进入 `pm` / `pm-iteration`）。
- 移除 `README.md`、`README_CN.md`、`docs/runtime-reference.md` 与 `docs/migration-6.0.md` 中的**硬编码宿主、技能、命令与斜杠入口数量**，并配套 Guard 22 术语 lint 与只降不升的 skill 预算收紧。
- **`roles dispatch` 接入派发矩阵：** `mstar roles dispatch` 现复用引擎 `DISPATCH_MATRIX` 与 `antiRecursionPrecheck`，拒绝退役或未知的 `execute_as` 目标（`dispatch.target.invalid`）、叶/`drt` caller（`dispatch.anti-recursion.zero-delegation`）、`mgr -> mgr`（`dispatch.anti-recursion.self-type`）以及未授权的 `pm -> mgr`（`dispatch.target.mgr-unauthorized`）；未设置 `MSTAR_SESSION_IDENTITY` 时保持普通 `pm` 预检语义。
- **`dsh` `agent_preset` 目标校验：** `dsh` 的 `subagent` / `subagent_fork` 调用现按 caller 校验 `agent_preset` / `agentPreset` 派发目标，`pm` 以普通 prompt 指向 `mgr` 会被拒绝，Assignment 的 `execute_as` 与 `agent_preset` 不一致时报 `dispatch.target-role-mismatch`。
- **`dsh` `workflow` / `ralph` caller 守卫：** `workflow` 与 `ralph` 在所有 `workflowGate` 模式（含 `off`）下、malformed args fail-open 之前拒绝叶角色、`drt` 及未绑定/不可解析 caller；合法 delegating caller 行为不变。
- **验证 open memo 恢复提示：** 当 open Steering Memo 缺少失败后 `on-track` 恢复记录时，`inspectVerification()` 会在 `resolve-memo` 命令后追加可执行的 `--reason "<reason>"` 占位符，照抄不再触发 `verify.recovery-invalid`；已有恢复记录的 memo 命令保持不变。
- **Doctor Kimi/DSH 目录探测：** `detectDoctorTargets()` 对 `kimi` 读取 `KIMI_CODE_HOME`（默认 `~/.kimi-code`），对 `dsh` 读取 `DSH_HOME`（默认 `~/.dsh`），环境变量未设置或为空时回落默认目录。
- **移除闲置配置与死测试：** 删除未使用的 `packages/opencode-v2/tsconfig.json` 与 CI 不运行的 `packages/cli/test/render-gate.test.ts`。
- **裁剪过期测试与测试环境隔离：** 裁剪退役的 `EXPLORE_NO_BRANCH` 用例，将 `fallbacks-advisory.spec.ts` 中的静默早退改为 `it.skipIf`，并在受影响测试文件顶层隔离 `MSTAR_SESSION_IDENTITY`、`MSTAR_PROCESS_LANG` 与 `HOME`，使测试在继承环境变量时仍可通过。
- **更正 `6.3.0` task-pack 更新日志条目：** `docs/specs/architecture/task-pack-loading.md` 与 `packages/engine/src/domains/lint/task-packs.ts` 已删除 `memory=relevant-only`、`taskpack.closure.memory-mode` 与 `orchestration` 卡片约束，不再属于“待引擎移除”。
- **SSOT 残留与死包装清理：** `packages/engine/src/domains/lint/lint.ts` 改为导入 `PLAN_VERIFICATION_CADENCES`；`packages/dsh/src/gates/catalog.ts` 改为导入 `@mstar-harness/engine/kernel` 的 `ISSUE_SEVERITIES`；`scripts/package-qoder-plugin.ts` 的禁用宿主正则改为派生自 `HOST_IDS`；删除 `packages/cli/src/adapters/shared-install.ts` 中的死包装 `validateProjectCommandSkillLinks()`，`packages/cli/test/shared-install.test.ts` 改为直调 `@mstar-harness/commands` 导出。
- **CI 动态化与脚本卫生：** `scripts/comment-gate-select.sh` 纳入 `hooks/src` 并继续排除顶层生成产物 `hooks/*.mjs`（新增 `scripts/comment-gate-select.test.ts`）；`.github/workflows/ci.yml` 的 `Test hooks` 改为动态发现 `hooks/*.test.mjs` 且为空时非零失败；更新 `scripts/prepare-release.ts` 中陈旧的 `packages:` 枚举注释。
- **技能分层与去重：** 将 `skills/mstar-verification/references/shared/{async-sidecar,evidence-contract}.md` 中的 `mgr`/PM 编排步骤迁至 `skills/mgr/references/async-shadow-verification.md` 并在原处保留指针；对 `skills/mstar-artifacts/` 执行有界去重（共 10 个文件、修改 7 个，由 `145,746` 降至 `135,923` 字节，减少 `9,823` 字节），完整保留规则、拒绝码与选项语义。
- **夹具清理：** 将 `packages/ui/design-system/prototype.html` 中的退役 actor `project-manager` 改为 `pm`（`check:snapshot` 校验 `snapshot.json` 保持最新），并将 `packages/opencode-v2/src/assets.test.ts` 中的退役权限项 `explore: allow` 替换为规范叶角色 `verifier: allow`。

### Fixed

- **`async-sidecar` 检查点恢复命令：** 缺失 `sidecar` 检查点时推荐的 `next[]` 命令现携带 `--base-observation <abs-path> --cp-observation <abs-path>`，替换为实际路径后可直接通过门禁。
- **`claude` 宿主识别：** `skills/mstar-host/SKILL.md` 与 `skills/mstar-host/references/hosts/claude.md` 的 `claude` 行与 `detectHost` 对齐（仅凭显式 `claude` identity）。
- **退役 `--pm-model` 拒绝提示：** `init` 现注册隐藏的 `--pm-model <model>` 参数并以 exit `1` 在 stderr 输出错误提示，指引改用 `--orche-model`（写入 `agents.orchestrator.model`），且不在 `init --help` 中暴露。
- **退役 `default_agent` doctor 告警：** `opencode-v2` doctor 现对 `default_agent` 为 `"project-manager"` 或 `"drt"` 输出告警，并建议改为 `"orchestrator"` 或 `"build"`。
- **测试环境隔离：** 为 `verification.test.ts` 的英文断言用例隔离 `MSTAR_PROCESS_LANG=en`，并将 `roles-corpus.test.ts` 的 `fakeHome` 改为临时目录，确保在 `process=zh` 配置及已安装宿主环境下通过。
- **`omp` 反递归文档同步：** 更新 `skills/mstar-host/SKILL.md` 与 `skills/mstar-host/references/capability-protocol.md`，明确 `omp` 同样基于 `ctx.agent` 中的 caller identity 执行 in-engine 反递归。
- **带前缀原型版本：** `mstar view` 现可从带前缀的原型文件名（如 `provider-model-picker-p1.html`）推断原型版本，将更新的磁盘原型视为更新版本，并在新原型到达时重新打开已由 owner 确认的审批。
- **过期审批重新审批：** 审批更新的原型版本时需显式指定被替代回执，并在保留历史决策记录的同时追加替代回执。
- **侧栏原型短徽章：** Web 视图侧栏改为显示简短的原型版本徽章，不再显示完整版本文本。
- **warning 回执配色：** 已决定的 `request-changes` 与 `request-revision` 回执使用 warning 配色，而非 success 配色。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.4.0**。

## [6.3.0] - 2026-12-24

### Breaking

- **Layer 0 身份是唯一的会话席位：** `@mstar-harness/engine` 现导出 `LAYER0_IDENTITIES = ["orche", "mgr", "pm", "drt"]`、`LEAD_IDENTITIES = ["orche", "mgr", "pm"]` 与 `COORDINATOR_SEAT = "pm"`；`ROLE_MAPPING` 只保留 12 个叶子角色（与 `agents/*.md`、宿主 agent 投影及 `CANONICAL_ROLE_IDS` 严格 1:1），移除 `LEAD_ROLE_ID` 与 `project-manager` 角色条目，并重新生成不含 `project-manager` 行的 `capability-declarations.json`。升级映射：用 `LAYER0_IDENTITIES` / `LEAD_IDENTITIES` / `COORDINATOR_SEAT` 取代 `LEAD_ROLE_ID`；角色 `project-manager` 改为 `pm`（交付）或 OpenCode primary overlay `orchestrator`。
- **Layer 0 薄入口与 PM 参考文件迁址：** `orche`、`mgr`、`pm`、`pm-iteration` 与 `drt` 统一使用 Layer 0 薄入口闭合；`orche` 退出 standalone task-pack 例外，`orche` / `mgr` 冷启动不再加载 `mstar-harness-core`。`skills/mstar-roles/references/project-manager*` 五个文件已彻底删除且不保留别名：`project-manager.md` -> `skills/pm/SKILL.md`，`acceptance.md` / `operating-contract.md` / `routing-and-dev-allocation.md` -> `skills/pm/references/`，`plan-management.md` -> `skills/mstar-artifacts/references/plan-management.md`。
- **wire actor 与运行时 clean cut `pm | mgr | orche`：** issue 与 milestone 写入接受 `--actor pm|mgr|orche`（写席位 `{pm, mgr, orche}`；Done 与生命周期协调归 `COORDINATOR_SEAT = "pm"`）；旧 `--actor project-manager` 以 `issue.scope-refused` 拒绝，并提示改用 `--actor pm` 重跑。workflow dispatch 与 `validation.impl.ts` 的 delegation 派生改按 Layer 0 身份，dsh 根会话默认读作协调者席位 `pm`（或在 `MSTAR_SESSION_IDENTITY` 为 Layer 0 身份时读取该值），OpenCode 模型键由 `agents.project-manager.model` 改为 `agents.orchestrator.model`。历史 SQLite 中 `actor` 列为 `project-manager` 的行保持只读且无需迁移。
- **文档、宿主 quirks 与 routing evals 对齐：** `AGENTS.md`、`docs/`、`packages/dsh/README*`（含配对哈希更新）、`skills/mstar-host/references/hosts/opencode.md`（在更新后的预算内恢复 OpenCode v2 与 Headless 条款）、`routing-evals.json`（Layer 0 路由迁移，并新增 `orche` / `mgr` / `pm` / `drt` 边界与 root/child 派发用例）及 `scripts/skill-eval` 活文案统一改用 Layer 0 入口与 `pm`；`docs/migration-6.0.md` 与 `docs/runtime-reference.md` 的 PM 活链接指向 `skills/pm/references/acceptance.md`。
- **OpenCode V2 默认入口**：插件现在只提供唯一的 primary overlay `orchestrator.md`（`id: orchestrator`、`name: Orchestrator`、`mode: primary`，加载 `orche` skill），并在 `opencode.json` 未显式设置 `default_agent` 时调用 `editor.default("orchestrator")`；旧的 `project-manager.md` 与 `drt.md` overlay 已移除。`pm`、`pm-iteration`、`mgr`、`drt` 通过原生 `Build` + `/skill:<name>` 进入。
- **CLI 模型覆盖清理**：`--pm-model` 替换为 `--orche-model`，写入 `agents.orchestrator.model`；`ALL_ROLES` 补齐 `orchestrator` 与 `code-reviewer`，`mstar doctor --target opencode` 会对已退役的 `agents.project-manager.model` 发出警告并提示改名为 `agents.orchestrator.model`。升级时请改配置键名，并更新仍传递 `--pm-model` 的脚本或文档。
- **宿主入口对齐**：Kimi `sessionStart.skill` 改为自动加载 `orche`；Codex、ZCode、omp manifest 移除残留的 `QA verification` 文案并把 `defaultPrompt` 指向 orchestrator 入口；Cursor plan-mode rule、session-context hooks 以及 OpenCode、Kimi、StepCode、ZCode、Qoder、Devin、omp 的宿主文档统一到 `orche` / `mgr` / `pm` / `drt` 入口。
- **OpenCode V2 smoke 覆盖**：smoke 脚本及其测试改为要求 `harness-agents/orchestrator.md` 与 canonical `architect` nested reference，不再依赖 `project-manager` 资产。

### Changed

- **新增 Layer 2 `mstar-delivery` 技能**，承载外部 forge/PR 交付契约：`skills/mstar-delivery/references/pr-delivery.md` 与 `skills/mstar-delivery/references/pr-description.md`，并在 `mstar-harness-core` 与 `docs/runtime-reference.md` 注册。
- **迁出共享交付契约**至各自归属技能：`workflow-close.md` 迁至 `mstar-artifacts/references/workflow-close.md`，`dispatch-and-assignment.md` 迁至 `mstar-dispatch-gates/references/dispatch-and-assignment.md`，`qc-and-residuals.md` 迁至 `mstar-review-qc/references/qc-and-residuals.md`。
- **彻底切换、不保留兼容层：** 删除 `skills/mstar-roles/references/project-manager/` 下的旧路径，并全量迁移 skills、engine、commands、测试、`AGENTS.md` 与 docs 中的 live 引用。升级映射：`project-manager/pr-delivery.md` -> `mstar-delivery/references/pr-delivery.md`，`project-manager/pr-description.md` -> `mstar-delivery/references/pr-description.md`，`project-manager/workflow-close.md` -> `mstar-artifacts/references/workflow-close.md`，`project-manager/dispatch-and-assignment.md` -> `mstar-dispatch-gates/references/dispatch-and-assignment.md`，`project-manager/qc-and-residuals.md` -> `mstar-review-qc/references/qc-and-residuals.md`。
- 将 **`PR_MERGE_POLICIES`**（来自 `@mstar-harness/engine/workflow`）和 **`MILESTONE_STATUSES`**（来自 `@mstar-harness/engine/kernel`）接入 `workflow.impl.ts` 和 `milestone.ts`，并在 `packages/ui/src/issue-vocabulary.generated.ts` 中投影 `MILESTONE_STATUS_VALUES`，使 `Milestones.tsx` 保持浏览器纯净并消除硬编码状态列表。
- 将能力声明的升级目标从 `role:pm` 迁移为技能目标 `pm`，限制 `role:<id>` 仅接受规范叶子角色，将 `CAPABILITY_ASSET_RESOLUTION.role` 修正为 `<rolesDir>/references/<id>.md`，并重新生成 `skills/mstar-roles/references/capability-declarations.json`。
- 从 `packages/engine/src/domains/lint/task-packs.ts` 移除废弃的 `orchestration` pack 语法（`memory=relevant-only`、`taskpack.closure.memory-mode` 与 `orchestration` 模式检查），并同步更新 `docs/specs/architecture/task-pack-loading.md`。
- 在 dsh 的 `rootSessionIdentity()` 中将 `MSTAR_SESSION_IDENTITY` 规范化为小写，并更新 `skills/mstar-host/references/hosts/claude.md` 以说明 `claude` 已纳入 CLI `HostId` 表及其 `$CLAUDE_PLUGIN_ROOT/skills/<skill>` 解析规则。
- **全叶角色零二次派发反递归门禁：** `antiRecursionPrecheck` 现通过 `normalizeAssignmentRole` 归一化 caller 与 `executeAs`，拒绝来自 `drt` 或任意规范叶角色（`CANONICAL_ROLE_IDS`）的任何非空 `executeAs`，返回 `dispatch.anti-recursion.zero-delegation` 与恢复指引；`orche`/`mgr`/`pm` 合法派发不受影响。
- **宿主运行时门禁对齐（`omp` / `opencode-v2`）：** `omp` `mstar-gates` 新增 `dispatch.target-role-mismatch` 交叉校验、通过 `ctx.agent` 启用反递归并向 `resolveHarnessDir` 传入 `ctx.cwd`；`coordinator.ts` 优先使用 `ctx.agent?.kind === "sub"`；`opencode-v2` `dispatch.ts` 对 `Build`/空 caller 按 `LAYER0_IDENTITIES` 优先级读取 `MSTAR_SESSION_IDENTITY`；同步更新 `omp` / `dsh` 文档与注释。
- **引擎单真源导出与能力声明清理：** 导出 `HOST_IDS`/`TOOL_SIGNALS`（新增 `"claude"`）、`PR_MERGE_POLICIES`（接入 `validateCompassFrontmatter`），区分 `PLAN_VERIFICATION_CADENCES` 与 `VERIFICATION_CADENCES`，导出 `PLAN_STATUSES`/`MILESTONE_STATUSES`/`QC_SEAT_IDS`，`ISSUE_WRITE_SEATS` 派生自 `LEAD_IDENTITIES`；删除 7 个死亡 PM trigger 与 2 条 `TRIGGER_IMPLICATIONS` 并重新生成 `capability-declarations.json`；移除 `mstar-coding-behavior` 死亡 standalone 豁免并同步 `hooks/mstar-write-gate.mjs`。
- **统一叶角色壳层为零二次派发（`agents/*.md`）：** 移除 10 个叶壳的 `explore: allow` 与 `agents/code-reviewer.md` 的 `scout: allow`，使全部 12 个叶壳统一为 `permission.task: { "*": deny }`；为 `agents/verifier.md` 补齐 `"mstar roles direct*"` 与 `"mstar-harness roles direct*"` bash 白名单；清除 `frontend-dev`、`fullstack-dev` 与 `fullstack-dev-2` 描述中的 `@` 前缀。
- **清理冲突豁免、修复断锚点并补全跨技能引用前缀：** 更新 `mstar-dispatch-gates/references/dispatch-and-assignment.md`、`mstar-harness-core/references/routing-and-long-task.md`、`mstar-roles/references/{frontend-dev,fullstack-dev-shared}.md` 与 `mstar-audit/references/command-entries/amazing-pr-review.md`，移除冲突的 `explore`、`Only pm` 与 issue capture 豁免；移除 `mstar-delivery/references/pr-delivery.md` 中冲突的 merge-ready 前 `--close-check` 要求、将 `pr-description.md` 修正为 `item 4`、修复 `mstar-phase-gates` 旧指针并将重复的 `visual`+`final` hotfix 排除段去重至 `verification.md`，修复多处断锚点（`audit-hard-rules.md`、`mstar-delivery/SKILL.md`、`mgr/references/adversarial-and-arena.md`、`frontend-dev.md`、`fullstack-dev-shared.md`、`ops-engineer.md`），并为改动技能中的裸露跨技能 `.md` 引用补齐显式技能前缀。
- **同步 `mstar-roles`、剥离仓内路径并对齐 Layer 0 入口：** 将 `skills/mstar-roles/SKILL.md` preset 表与 `capability-declarations.json` 对齐、移除重复的 QC 选座规则与 PM 专属 `acceptance.md` 链接；移除叶角色 `## Skill Preset` 中冲突的 `mstar-harness-core` 启动项；剥离 `overdesign-judge.md`、`deep-review-lenses.md` 与 `run-outcome.md` 中的仓内路径与历史计数；将 `prompt-engineer.md` 中虚构的 `AGENTS.md` `skill-creator` 要求改为 `mstar-skill-authoring`；移除 `pm/SKILL.md` 中已退役的 `delegation.jsonl` 与重复语言规则、对齐 `pm-iteration/SKILL.md` 与 `orche/references/{channel,report}.md`，并将 `status-and-residuals.md` 与 `mstar-knowledge/references/{capture-workflow,capture-and-maintain-entries}.md` 中已退役的 `/pm` 斜杠写法改为纯文本 `pm`。
- **去重 `mstar-artifacts`、`mstar-review-qc` 与 `mstar-verification`：** 在 `skills/mstar-artifacts/SKILL.md` 补齐 `plan-management.md`、`workflow-close.md` 与 `plan-quality-bar.md` 索引并将重复的 row-completion、seam S3 及目录发现规则收敛为单权威指针；消歧 `mstar-review-qc/SKILL.md` 中的 `report-template.md`、更新 `qc-and-residuals.md` 标题，并将 `--pr-bot` 席位选择规则统一收敛至 `mstar-review-qc` § 分派时机；在 `mstar-verification/references/shared/{async-sidecar,evidence-contract}.md` 将 Layer 0/2 编排权与门禁语义指向各自权威。
- **对齐 task-pack 规范与 Layer 0 ADR：** 在 `docs/specs/architecture/task-pack-loading.md` 中将 `memory=relevant-only`、`taskpack.closure.memory-mode` 与 `orchestration` 卡片约束如实标注为待引擎清理的遗留解析规则（与当前 `lintTaskPacks` 一致），并更新 `docs/adr/implemented/architecture/2026-12-24-layer0-identity-unification.md`，如实说明 `pm`/`pm-iteration` 冷启动加载 `mstar-harness-core`，而 `orche`/`mgr`/`drt` 保持零 core 冷启动。

### Fixed

- 将插件版本对齐与语料查找中已退役的 V1 `@mstar-harness/opencode` 引用切净至 `@mstar-harness/opencode-v2`；移除死代码 `opencodeAdapter.getDoctorWarnings`，向 `diagnoseOpencodeV2Host` 传入 `CANONICAL_ROLE_IDS`，完善退役 `agents["project-manager"]` 与 `agents.drt` 提示（修正为 `/skill:drt`），并将共享的 `validateProjectCommandSkillLinks`（由 `@mstar-harness/commands/lazy` 单真源导出）接入 `codex` 与 `agy` 项目级 doctor 检查。
- 修复 CLI/命令安全与恢复路径：`workflow.resume` 静态 argv（`--recover`）、`workflow.close --outcome` 帮助与 schema 对齐、`worktree.verify` 的 RE2 兼容 `nulFreeString` `.refine()`（避免非 RE2 的 `\u0000` JSON Schema `pattern` 导致 `agy` 等 Go/RE2 MCP 宿主初始化失败）、`mcp/server.ts`/`command.ts`/`fold.ts` 描述、`owning-skills.ts`（`pr` -> `mstar-delivery`、`worktree.cleanup` -> `mstar-branch-worktree`）、移除 6 个退役 `lazy.ts` token（附双向测试）、清理 `audit.ts` 死契约，并对齐 `zcode.ts`/`omp.ts`/`codex.ts`、`ROLE_GROUPS` 模型上限、纯懒加载 `isCoordinatorSeatCommandId` 路由派生、`web-view/locale.ts` 证据枚举及来自引擎的 `ISSUE_KINDS`/`ISSUE_SEVERITIES`（经 `generate-issue-vocabulary.ts` 投影至 `packages/ui` 以保持浏览器 bundle 纯净）。
- 更新 **`rules/mstar-entry.mdc`**、**`INSTALL.md`**、**`skills/mstar-host/**`** 及插件 README（`packages/opencode-v2/README.md`、`.qoder-plugin/README.md`、`.cursor-plugin/README.md`），与当前入口契约、CLI 参数及 11 个内置 `commands/` 命令（补齐 `/amazing-help`、`/amazing-impact-check`、`/amazing-perf-check`）保持一致。
- 移除已废弃的 `--yes` 安装参数示例、`/pm` 斜杠命令写法、StepCode 冷启动 `/skill:mstar-harness-core` 指示及不准确的 OpenCode 运行时 `config` 钩子 MCP 描述；补齐宿主入口说明（含 StepCode、dsh、Claude Code）并为 `mstar-host` 中的裸引用补全技能前缀。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.3.0**。

## [6.2.0] - 2026-12-23

### Added

- 在 `README.md` 和 `README_CN.md` 新增**审查工作台与过程文档语言**章节，包含中英文 `mstar view` 配图（`assets/view-approval*.png`、`assets/view-evidence*.png`）与可直接复制的命令，并在 `assets/README.md` 说明这 4 张合成截图的来源。
- 更新 `docs/commands.md`，补齐 `view serve --file`、`--target` 直传文件路径、规范 `/p/...` 聚焦深链、全 6 路由目标隔离、Focused Target Mode 规则、`--lang auto` 解析顺序，以及新增的**过程文档语言配置（`mstar harness config`）**参考章节。
- 在 `docs/runtime-reference.md` 补充一行指向 `mstar view` 和 `mstar harness config` 的链接。
- 新增 **Review Packet Workbench**（`mstar view serve`，或 MCP `mstar_view` 的 `action: serve`）：惰性加载的离线令牌鉴权审查服务，仅暴露 `notes`、`iterations` 与 `evidence` 三个根目录且不依赖 `store.db`。支持离线渲染 GFM Markdown、图片对比与按能力作用域沙箱隔离的 HTML 原型（`sandbox allow-scripts`），界面 chrome 支持完整 `zh`/`en` 切换（`--lang`）且决策原文保持逐字不变。默认绑定 `127.0.0.1` 与端口 `0`；`--bind tailscale|lan|<ip>` 选择指定接口并拒绝通配绑定，`--target <selector>` 按精确 bundle id、精确相对路径或唯一标题子串收窄目录，`--qr` 将工作台 URL 的终端二维码输出到 stderr，`--open`、`--read-only` 与 `--trust-proxy`（仅限回环代理来源）均为显式开启。
- 新增 **`mstar view decisions`**（`mstar_view` 的 `action: decisions`）：无需启动服务器即可直接从磁盘读取待决选择与决策历史；`--pending` 省略回执记录，`--bundle <id>` 使用与 `--target` 相同的选择器语法，`--harness <path>` 指定显式 harness 根目录。两个子命令及其帮助均来自唯一命令注册表。
- 新增 **仅追加（append-only）Owner 决策回执**至 `<bundle-dir>/owner-decisions.md`：经校验的决策（CSRF 令牌、精确且非 `null` 的 `Origin`、16 KiB 请求体上限与当前 `target_revision` 检查）以 `O_APPEND | O_NOFOLLOW` 追加可取代（supersede）旧记录的 YAML 代码块，绝不改写既有历史。当 `serve` 带有非空 `--target` 时，`POST /api/decisions` 仅写入所选 bundle，越界请求以 `view.target-out-of-scope`（HTTP `403`）拒绝；未预期的请求或决策 POST 处理失败返回 `view.internal-error`（HTTP `500`）。拒绝原始 `.json` 文件、敏感路径与越界/符号链接逃逸；工作台回执绝不写入 `store.db`，不代为执行 `verify` 解除 Steering Memo，也不改变 plan/workflow 状态。
- 更新**决策、回执与重载语义**：回执在规范 `decision_id` 旁持久化 `receipt_id: "OD-NNN"`，并在 API/CLI 记录中同时返回 `receiptId` 与 `decisionId`（缺少 `receipt_id` 的记录块读取时忽略）；同版本 **Revise** 与新版本重新批准都会取代该键最新有效回执（`supersedes` 指向先前 `decision_id`）；frontmatter 中 `kind: lock` / `type: lock` 渲染无选项卡片的 **Lock Direction** / **Request Revision** 操作。`GET /api/decisions` 保持 `decisions` 仅含待决项并新增 `allDecisions` 使已决定卡片在刷新后保留，而 `mstar view decisions` 保持 `{ decisions, records }` 结构。`--harness` 是显式 harness 根目录选择器（支持测试/自动化使用的隔离非 Git 根目录，仍仅限定三个视图根目录，绝非 `--dir` 浏览器）；类型化的 `owner-decision` 与 `update` SSE 通知使浏览器最多抑制一次自身追加产生的回执通知，不屏蔽外部更新。

### Changed

- 强制落实 **Pure-SDD 与验证证据边界**：`{SDD_DIR}/` 仅存放开发任务过程、diff、`review/` 评审包和可选单测命令日志；Goal/Verification 观测、截图（`captures/<scenario-id>.png`）与盲审报告统一存放在 `{HARNESS_DIR}/evidence/<workflow-id>/`。`mstar verify` 会以 `verify.invalid-input` 拒绝任何落在 `<harnessRoot>/sdd/` 内的观测或报告路径。
- 统一 **Base-first 验证模型**：在 `VerificationManifest`、`mstar verify`（`--base-status`、`--base-reason`）、`verify status` 与 `digest.md` 中新增 `base_status`（`captured | feature-absent | not-applicable`）与 `base_reason`；`visual` 表面缺少 Base 或未声明 `feature-absent` + reason 时，`verify packet` 硬拒绝 `verify.base-missing`，`async-sidecar` 同时拒绝未配对的单独 `--observation`；`verify record` 为 `sync-checkpoint` 与 `async-sidecar` 统一生成 `diff-index.md`。`plan done` Passive Workflow 语义保持不变。
- 升级 **`mstar view` 证据配对与绿地基线体验**：规范化跨 attempt 与包装目录（`base-<id>`、`cp<k>-<id>`、`att-<nnn>`、`captures/`、`screenshots/`）的场景键，保留 attempt 元数据并默认选中最新 attempt（多 attempt 时提供选择器），对 `baseStatus === "feature-absent"` 渲染本地化绿地基线卡片，并在 `Base ↔ CPk` 之外支持 `CP1 ↔ CP2` 视觉对比。
- 对齐相关规范技能（`mstar-conventions`、`mstar-verification`、`mstar-phase-gates`、`mstar-roles`、`mstar-sdd`、`mstar-use-cli`）与 `docs/commands.md`，全部保持在现有 Guard 14 预算内，并保留 Guard 17 判定词一致性与共享技能无宿主名约束。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.10（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.10。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.10。无需适配层改动。
- 将两处 dsh-llm-fallbacks 字面量（packages/dsh 开发依赖与 CLI 的 mstar.dshLlmFallbacks）从 0.9.2 升至 0.9.3。
- 为 `mstar-harness view serve` 新增**规范 `/p/<root>/<encoded-relPath>` deeplink**：带 `--target` 启动时输出规范 deeplink，`302` token 交换保留非 `token` 查询参数并剥离 `token`，`/` 在 `--target` 下重定向到规范包路径，工作台静态资源改为根相对路径（`/styles.css`、`/app.js`）。
- 扩展 **`--target` 并新增 `--file <subPath>`**：`--target` 支持直传 `{HARNESS_DIR}/{notes,iterations,evidence}/` 下的文件路径，`--file <subPath>` 定位包内文件并覆盖 `--target` 中的文件路径；缺少 `--target`、非法/越界路径或 `.json` 文件均在监听前拒绝并返回 `view.file-not-found`。
- 在 `--target` 下强制执行**全 6 路由目标隔离**（`/api/packets`、`GET /api/decisions`、`POST /api/decisions`、`/api/document`、`/view/*`、`/sandbox/*`），越界请求返回 `403 view.target-out-of-scope`，`/api/packets` 携带 `scope`，并按目标包范围过滤 `/api/events` SSE 通知。
- 上线**聚焦单包 UI 与 `zh` 系统元数据本地化**：目标模式与 `/p/...` 会话渲染当前审查包栏（Current-Packet Rail），通过 `history.replaceState` 同步文件切换，支持 `?decision=<id>` 聚焦与无 token 复制链接，`--target` 或 `?scope=locked` 下隐藏“返回全部”（全局未锁定 deeplink 保留），将证据元数据枚举本地化为 `<zh> (<raw>)`、`Steering Memo <id>` 标题本地化为 `方向备忘录 <id>`，同时保持作者原文零改写。
- 修复了**真实规模下的 packet 发现、排序与元数据**：独立带日期 Markdown 笔记（`notes/YYYY-MM-DD/<slug>.md`）与目录型笔记包一并索引；笔记、迭代、证据与“全部”均按提取日期、mtime、再按 relPath 降序从新到旧排列；嵌套 `.mstar` 测试/夹具子目录保持不被索引；智能入口优先展示 `digest.md` 等入口文档，packet 标题去除 H1 中的行内反引号，证据摘要在缺少顶层 verdict 时回退到最近一次 `attempts` 的判定结果。
- 落地了**决策清理与单一 frontmatter 卡片**：迭代包与独立笔记对 Owner 决策仅可浏览（不参与决策提取，`POST /api/decisions` 也会拒绝写入并在恢复提示中指向 `notes` 与 `evidence`）；无决策信号的 packet 不显示已决定徽标/圆点，也不渲染空 Decision Deck；Markdown 文档只通过客户端渲染一张 frontmatter 卡片，不再由引擎注入 HTML；`zh` 审批卡片的标题与提示改用结构化目标元数据本地化，不再匹配英文固定文案。
- 扩展了**侧边栏规模、导航与决策抽屉**：侧边栏按 20 条一批渲染并显示本地化计数，接近底部时自动加载，同时提供手动“加载更多”兜底；筛选条件变化时重置批量窗口，并自动纳入深链接、下一待决与 `j`/`k` 目标；`j`/`k` 只在筛选后的 packet 列表中移动；flex 高度约束让侧边栏、内容面板和抽屉正文各自内部滚动，回执与批注条目保持完整高度不被压缩。
- 改进了**文件分组、标签页与证据状态样式**：主要文件直接展示，过程/子目录文件归入默认折叠、可展开的本地区域；文件标签栏保持单行并可横向滚动；同名文件使用最短可区分的父路径后缀标签；`on-track`/`passed` 证据判定采用成功态配色。
- 将**原型视口默认值**设为 **`Fit (100%)`**（`width: 100%`），保留原有 `1440` / `768` / `390` 宽度预设与设备框预设不变，使原型在桌面与 390px 手机视口下自适应宽度而不产生强制横向溢出。
- 修正了 **`--bind lan` 地址选择**：挑选 LAN 绑定地址时排除 Tailscale RFC 6598（`100.64.0.0/10`）网段；`--bind tailscale` 仍严格只接受 IP，通配绑定继续被拒绝。
- 将 **`mstar-harness view serve --target <selector>`** 设为各技能默认主动向 Owner 提供预览与决策的入口，使用 Tailscale 或回环地址并以 Owner 语言提供服务；仅在 CLI 或端口不可用时回退为原始文件路径；Owner 决策仅作用于 `notes` 与 `evidence`。
- 在 `mstar-conventions`（`SKILL.md` 与 `references/path-resolution.md`）确立**双轨语言契约**：tracked 产物（代码、注释、commit、PR、tracked `docs/`/`specs/`/`adr/`/`knowledge/`）跟随 `.mstarc [language].tracked`（默认 `en`）；gitignored 过程产物（`{HARNESS_DIR}/**`）跟随 `process` 优先级（`--lang` > `MSTAR_PROCESS_LANG` > `{HARNESS_DIR}/config.ini` > `~/.mstar/config.ini` > `.mstarc [language].process` > `auto` 回落 Owner 语言）；机器键、枚举、路径、命令保持 ASCII。
- 将 `project-manager.md` 中旧的 `code/reports/commits default to English` 替换为双轨语言契约，并同步精炼 `leaf-executor-core.md`、`verifier.md`、`prototyper.md`、`qc-specialist-shared.md`、`mstar-prepare` 与 `mstar-verification`。
- 在 `orche` 的预交接 Anchor Bundle（`anchor-prepare.md`）与启动模板（`wish-handoff.md`）中透传 `process_lang`，并在 `scripts/orche-startup-contract.test.ts` 补齐契约断言。

### Fixed

- 修复主分支 CI 导出回归并重新平衡六个 CLI 测试分片：将最重的动态剩余文件移入 `test-cli-coordination` 与 `test-cli-ops-a`，保持每个测试文件恰好执行一次且作业名不变。
- 更新 `.github/workflows/ci.yml`，建模最慢分片约 178.9s，低于 322.55s 基线。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.2.0**。

## [6.1.2] - 2026-12-22

### Fixed

- 将**原生子代理优先（native subagent precedence）**规则从 `pm`/`pm-iteration` 扩展至 `mgr`，覆盖 `mstar-host/references/capability-protocol.md`、`orche/references/channel.md`、`orche/references/wish-handoff.md`、`mstar-verification/references/shared/async-sidecar.md`、`mgr/SKILL.md` 和 `mgr/references/async-shadow-verification.md`：有界 `drt` 席位优先使用宿主原生子代理工具，`orche/references/channel.md` 仅用于与 `orche`/`pm` 的汇报/纠偏以及无原生子代理时的外部会话回退。
- 在 `mstar-host/SKILL.md` 的 `omp` 检测行补充 `task_agent_batch` 信号说明。
- 修正 `mgr/references/async-shadow-verification.md` 中的派发示例为 `--role ops-engineer --trigger evidence-collection` / `--role verifier`（或 `--request-kind goal-verification`，取代易产生歧义的 `--role|--request-kind` 简写），并将 `async-sidecar.md` 与 `async-shadow-verification.md` 中的验证工作树追踪口径统一到 `mgr` 的 dispatch ledger（`manifest.json` 由 `mstar verify` 维护，`digest.md` 由其重新生成，均不得手改）。
- 在 `scripts/orche-startup-contract.test.ts` 中新增 `pm and mgr native subagent precedence contract` 回归测试。
- 在 `mstar doctor --target agy|codex`（global 与 project 作用域）中恢复活跃 agent shell 校验：将 `validateAgyAgentFile` / `validateAgyAgentFiles` 与 `validateCodexAgentFile` / `validateCodexAgentFiles` 收敛至 `packages/commands/src/host-health/` 并删除 CLI 侧孤立副本；缺失、符号链接、过期、非常规文件或（`agy`）缺少 `tools:` 声明的活跃 agent shell 会触发 `mstar-harness init --target <agy|codex> --scope <global|project>` 恢复提示。
- 在 `INSTALL.md` 补充说明：裸 `agy plugin install` 挂载的插件 `agents/*.md` 不含显式 `tools:`（只读回退），首次安装及插件更新增改 agent shell 后需运行 `mstar-harness init --target agy --scope <global|project>`。
- 澄清 `roles.validate` 与 `roles.direct` 的 `--roles-dir <dir>` 帮助文案：应传入包含 `SKILL.md` 与 `references/` 的 `mstar-roles` skill 目录，而非 `references/` 子目录。
- 删除 `roles.direct` 中不可达的 `--assignment` 与 `--request-kind` 重复守卫，统一由共享 admission 对所有 CLI 与 MCP 调用方执行互斥检查。
- 在 `packages/cli/AGENTS.md` 并发警告中补充点名 `bun run build` / `bun run cli:build`（与 `bun run --cwd ../engine build` 同为 engine dist 写入者）。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.1.2**。

## [6.1.1] - 2026-12-22

### Fixed

- 明确**原生子代理优先级**：当实时 schema（按当前宿主参考）暴露任一宿主原生子代理调用工具（如 `task`、`invoke_subagent`、`Agent`、`subagent`、`run_subagent`、`collaboration.spawn_agent` 等）时，`pm`/`pm-iteration` 优先用其派发叶节点（保留预设、工具边界与扩展钩子），覆盖通用外部复用器/终端提示（如 `herdr-core`/`hc` 或 `$HC_TERMINAL_ID`），并对齐回退链：无原生工具（或需独立长驻/跨机/跨会话运行）时使用外部载体，两者均不可用时返回 `Blocked`（除非本轮明确覆盖）（`mstar-host/SKILL.md`、`mstar-host/references/capability-protocol.md`）。
- 更新 `orche/references/channel.md` 与 `orche/references/wish-handoff.md`，明确 `pm` 无条件通过外部通道向 `orche`/`mgr` 汇报与纠偏，而非替代普通叶任务的原生子代理派发，并同步更新 `pm` 启动提示模板。
- 更新 **`scripts/orche-startup-contract.test.ts`**，对齐 `mstar-dispatch-gates` 中 `orche` 当前的仓库级 issue 捕获权限单元及 `orche/SKILL.md` 中的 `never silent` 启动签核措辞。
- 移除 `.github/workflows/ci.yml` 中全部六个 **`test-cli-*`** CI 分片在 `cli:build` 之前多余的 `engine:build` 与 `commands build` 步骤（`cli:build` 已先编译两者），并同步更新相邻构建链注释。
- 在 **`scripts/drift-lint.ts`** 中将 Guard 8 已读取的 **`sourceText`** 映射复用于 Guard 11（`runParagraphAnchoringGuard`），避免重复打开已跟踪的 skill 文件，并补充单元测试验证缓存文本复用与磁盘回退。
- 在 `scripts/package-qoder-plugin.ts` 的 **`qoderCapabilityProtocolLines()`** 第 1 槽位补充原生 subagent 优先条款，与宿主原生 `Agent` 优先于外部 mux/terminal 载体的规则保持一致。
- 在 `regression-promotion-loop.md` 补齐 Step 1 的 `--paginate` / `--since="<oldest-mergedAt>"` 边界、不可信数据与不回显密钥护栏，并将 Step 3 载体顺序与 `constraint-ladder.md` 对齐。
- 在 `mstar-audit/references/pr-review.md`（stderr 行首 4xx 判定与零匹配/未运行计数区分）、`mstar-audit/references/security-review.md`（`9a`–`9h` 子标签与 §13 指针）和 `mstar-review-qc/SKILL.md`（`mstar-artifacts` SSOT 指针）恢复简明说明。
- 对齐 `execute-gates.md` 的 `mstar-write-gate.mjs` 源码引用，在 `phase-1-prepare.md` 标注 `scripts/package-qoder-plugin.ts:146-147` 正则耦合，并补齐 `MSTAR_HOST_SESSION_ID`、`--confirm` `digest` 来源与 pinned `delivery.base_sha` 优先级的行内提示。
- 将 `mstar-collaboration/references/remote-provider.md` 中 `migration.output-exists` 的表述由字节一致更新为未改动（未覆盖且未比较）。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.1.1**。

## [6.1.0] - 2026-12-22

### Breaking

- **破坏性变更（彻底切换，无兼容别名）：** 将 `batchIssues` 从 `@mstar-harness/engine/issue` 迁移至 `@mstar-harness/engine/application/issue`，避免域间导入（`lint:engine-deps`）；`@mstar-harness/engine/issue` 现导出 `batchIssuesLocal` 供纯 `local`/`mirror` 调用方使用。请同步更新直接 SDK 导入。
- 新增基于共享 `remote_outbox_batches` / `remote_outbox` 账本的**远程 `issue batch` 准入**（同时支持 Linear 与 GitHub 绑定）：指向同一 issue 的操作按清单顺序折叠为一条 `issue-create` 或 `issue-replace` intent（`$<index>` 确定性解析为派生 `IssueRef`），准入时以 `enqueued`（`attempt_id: null`）冻结且不发放 permit；通过 `remote migrate-dispatch` 逐项派发（重放仅返回状态；`outbox-dispatch` 以 `reason: "batch-item"` 拒绝），通过 `remote migrate-receipt` 统一结算。
- 远程 `issue batch` 中的跨权威 `move` 以 `issue.scope-refused` 明确拒绝，指明条目索引并给出单条 `mstar issue move` 恢复指引；`local`/`mirror` 模式的单事务 `issue batch` 行为保持不变。
- 同步更新 `docs/specs/architecture/collaboration-authority.md`、`skills/mstar-collaboration/SKILL.md` 和 `skills/mstar-collaboration/references/remote-provider.md`。

### Added

- 新增 **GitHub Issues 宿主介导远程协作 provider**（`provider: "linear" | "github"`）：使用规范十进制数字 `GITHUB_ID` 标识与归一化小写 `owner`/`repo` slug，并将五项能力映射到 GitHub Issues（创世事件写入 issue body、追加只写评论、SHA-256 `head`/`parents`）。
- 新增 **v13 协作库 schema 迁移**（`collaboration-github-provider`）：扩展 `repository_binding.provider` 与 `remote_bindings.provider`，在 `remote_bindings` 中新增可空 GitHub 作用域列与 `audience_policy`，并以按 provider 互斥的 CHECK 约束和部分唯一索引保证一致性。
- 新增面向公开/非私有 GitHub 仓库的 **双声明 `public-opt-in` 门禁**：默认 `private-required`（拒绝 `remote.unsafe-fidelity`），须同时在 selector `binding.audiencePolicy` 与宿主 `scopeCheck.audiencePolicy` 声明 `"public-opt-in"`，并在 `remote status` 中持续展示 `audiencePolicy` 与 `privateAudience`。
- 新增受控宿主 GitHub fixture、端到端往返、跨权威交接 ID 校验与静态/运行时 provider 隔离测试，证明 `packages/engine` 与 `packages/cli` 中**零 GitHub token、客户端与出站传输**。真实 GitHub 权限与速率限制仍处于受控 fixture 证据边界之外，待单独授权的发布验收核验。
- 在 `skills/mgr/references/adversarial-and-arena.md` 中新增 **三项可选的 `mgr` 非交付编排模式**（严守 Layer 0 只读、不写 `store.db`、不批准合并与 `Done` 边界）：要求独立复跑的对抗式实跑验证、隔离草稿工作区中的隐藏评分标准盲测竞技场与择优嫁接（综合结果交由 `pm`/`drt` 实施），以及可选的追加式 TSV 决策轨迹（`start` 首行、公式前缀转义与收尾 `Attention` 审计）。
- 同步更新 `skills/mgr/SKILL.md`、`skills/mstar-man/SKILL.md`、`docs/runtime-reference.md`、`scripts/skill-budgets.manifest.json` 与 `ATTRIBUTION.md`（将 `interrogate`、`arena` 与 `show-me-your-work` 从 *Not adopted* 移入 `pstack` `aa9d1dfe` 来源清单）。
- 新增 **8 个随包辅助 skill**（`bro`、`ketchup`、`reframe`、`sharpen`、`teach`、`technical-writing`、`unslop`、`why`），以非运行时入口资产登记于 `mstar-harness-core/references/entry-inventory.md` 与 `docs/runtime-reference.md`（共 45 个 skill 目录）。
- 新增 **3 个 Layer 3 纯领域 skill 及其轻量直达命令包**：`mstar-man`（`/amazing-help`，状态感知只读手册与入口/skill/命令路由）、`mstar-blast-radius`（`/amazing-impact-check`，非 grep 变更爆炸半径与五阶安全实证梯）、`mstar-perf`（`/amazing-perf-check`，性能评测防伪清单、剖析取证与爬坡度量纪律），并纳入 `mstar-harness-core`、`docs/commands.md`、`docs/runtime-reference.md`、`README.md`、`README_CN.md` 与 `packages/omp/README.md` 索引。
- 在 `README.md` 与 `README_CN.md` 中新增 **Bundled auxiliary skills / 内置辅助技能** 小节（列出包含 `grill-me` 在内的全部 9 个独立零仪式辅助技能），并在 `mstar-prepare`、`mstar-roles`（`pr-description.md`）、`pm` 与 `orche`（`wish-handoff.md`）中补充最小可选入口指针。
- 向既有责任 skill 蒸馏工程与写作实践：`mstar-coding-behavior`（`references/engineering-disciplines.md`、约束注释复核、`mstar-perf` 证据指针）、`mstar-verification`（`references/execution/project-verify-harness.md`）、`mstar-skill-authoring`（消融盲测与 ITT 报告控制）、`mstar-roles`（`prototyper` 一次性原型纪律、`writing-specialist` Diátaxis/STE/风格指针）、`mstar-iteration`（`git patch-id` 核对）以及 `orche`（`ketchup` 摘要指针）。
- 在 `ATTRIBUTION.md` 中补充上游 `pstack`（`aa9d1dfe`，MIT，Copyright (c) 2026 Lauren Tan）来源与许可声明。

### Fixed

- **折叠建议代码块遵循 CommonMark 语义：** `pr review post` 中的 `withoutSuggestion()` 现匹配 3 个及以上反引号的 suggestion 起始围栏，在首个长度不少于起始围栏的裸围栏处闭合，并保留仅移除末尾块的保护，避免吞掉围栏后的正文；使用 4 个反引号包裹嵌套三反引号与空行的建议块仍可干净剥离。
- **核验可复用 lint 工作流身份校验：** `.github/workflows/lint.yml` 保留 `job.workflow_ref` / `job.workflow_sha`、空身份拒绝与同仓库跳过逻辑（`.github/` 中不存在 inspector 抑制机制）。
- **引用块围栏深度归一化：** Guard 10（`scripts/rule-duplication.ts`）改为比较归一化后的引用深度（围栏内 `>=`，闭合时 `===`），而非原始前缀字符串，正确处理不同空格写法与嵌套引用，避免围栏提前退出。
- **收紧叶节点 delegation 校验与可选字段报错：** `dispatch.ts` 拒绝叶节点 `delegation` 尾部自相矛盾的授权词；`document-schema.ts` 将空值或空映射的 `delegation` 报为 `document.frontmatter.invalid`，不再误报为缺失必填字段（`validation.impl.ts` 已按角色返回 `derivedDefaults.delegation`）。
- **显式空 marker-prefix 拒绝与 PR URL 校验收紧：** `pr checks` 对会发布标记的机器人（`mstar-inspector review`）拒绝显式空 `--marker-prefix` 并返回 `pr.checks.marker-prefix-required`，同时保留自定义无标记机器人的支持；`evaluatePrChecks` 保持一致；`merge-gate` 与 `checks` 共用收紧后的 `PR_URL_PATTERN`，拒绝路径穿越与非法 host/owner/repo 字符。
- **协作界面视觉打磨：** 对齐里程碑时间线圆点与分隔间距（去除冗余中点），将问题筛选栏包裹于 `PanelBody` 以补足水平内边距，恢复概览页双列残余网格，并为 `packages/ui` 中的宿主控件应用细线边框与激活态内嵌填充（涉及 `prototype.html`、样式表与页面；`DESIGN.md` 与 `snapshot.json` 已一致）。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.1.0**。

## [6.0.1] - 2026-12-21

### Changed

- **发布准备路径收口：** `AGENTS.md` 明确以 Release prep 工作流（`.github/workflows/release-prep.yml`）作为发布准备的标准路径，本地 `bun run release:prepare` 仅保留为离线/调试回退。
- **发布准备令牌与恢复：** Release prep 工作流在 checkout 与 PR 步骤接受可选的 `RELEASE_PREP_TOKEN` 密钥，未设置时回退到 `GITHUB_TOKEN`，并记录 bot 提交 PR 卡在 `action_required` 时的恢复方式。
- **`orche` 仓库级 issue 写入：** `orche` 可执行经明确授权的仓库级 `issue` 与 `milestone` 写入，而 Layer 2 计划级写入、执行存储行、分支、`Done` 与合并执行仍仅限 `project-manager`；协作技能矩阵与 ADR 记录该边界。
- **squash 合并本地分支清理：** 本地分支清理接受经核验的精确 tip PR 化身证据（`{branch, tip, base}` 且 `prMerged: true`），拒绝已移动、不匹配、缺失或未合并的证明；squash 证明的非祖先分支改用带期望 OID 的 `git update-ref -d` 删除，而非 `git branch -D`。
- **移除孤儿 UI 会话视图模型：** 删除未使用的 `packages/ui/src/view-model/session.ts` 模块及其根导出，不改变公开 UI API。
- **打包 git-guard hook：** `hooks/git-guard.mjs` 改为由 `hooks/src/git-guard.ts` 经 hook 构建生成，并复用其他 hook 源的 `emitHookStatus`，移除包装脚本中的重复特判。
- **文档与诊断措辞打磨：** 将 MCP 示例 action、tmux `kill-window` 与 Devin VM 隔离说明（英/中成对）、PM 验收 readback 引导语以及迭代计划行诊断措辞与已发布行为对齐。
- **最小派发键与 `drt` 精简：** 派发指引改为以最小意图键开头，`skills/drt/SKILL.md` 压缩至预算以内，并将请求类型与触发查表移至 `skills/drt/references/closure-and-request-kinds.md`。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.0.1**。

## [6.0.0] - 2026-12-21

### Changed

- **面向用户文档新增 Guard 20：** `scripts/drift-lint.ts` 现校验根与包 README、`INSTALL.md`、`CONCEPTS.md`、`docs/commands.md`、`docs/runtime-reference.md` 与 `docs/reusable-lint-workflow.md` 中的 `mstar` / `mstar-harness` / `npx @mstar-harness/cli` CLI 引用和 `mstar_*` MCP 名称，对照实时命令目录与工具配置，同时排除 `INSTALL.md` 的 5-series 退役命令表、迁移文档、归档/已否决 ADR 与 changelog。
- **修正 5.0 文档漂移以对齐 6.0：** 同步 `INSTALL.md`、`README.md`/`README_CN.md`、`CONCEPTS.md`、`docs/commands.md`、`docs/runtime-reference.md`、`docs/reusable-lint-workflow.md` 与 `packages/dsh` README 对：已退役 Codex 壳层、双席 QC、maintenance 工具配置、`host plugin`、`harness report`、仓库级协作、Qoder 四个 hook、3 页签纯协作面板、实时命令 id、`@v6` 可复用 lint 示例与刷新后的 README 配对哈希。
- **宿主参考拆分与 `pm-iteration` Boot 瘦身：** 将 `mstar-host` 宿主差异拆分为 `skills/mstar-host/references/hosts/` 下的分宿主文件以及 `enforcement-matrix.md`、`run-origin-disclosure.md`，并将冗长协议细节移至 `skills/mstar-host/references/capability-protocol.md`，在不丢失任何规则与不变量的前提下，使全部 12 个支持宿主（含 `dsh`、`omp`）的 `pm-iteration` Boot 字符数均 ≤ 42,700。
- **共享 doctor、Qoder 打包与校验门禁更新：** 统一跨宿主共享 doctor 检查，使 Qoder 插件打包投影与拆分后的 `mstar-host` 参考保持一致，将 drift-lint Guard 17 的 verify verdict 一致性检查扩展至 `anchor-prepare.md`，并清理废弃的 verify/discard 恢复分支与过期文案。
- **轻仪式文档与契约对齐：** 移除已退役的 frontmatter 字段要求（`PM Task Board coverage`、`Why batching is safe`）以及 `report-to-status` 硬门禁矛盾，统一为 `mstar-phase-gates` Red/Yellow 模型；将 `skills/**` 中的 `--status stopped` 全部替换为 `--outcome stopped`；对齐 `plan-quality-bar.md`、`docs/migration-6.0.md`、`docs/runtime-reference.md`、`docs/specs/architecture/store-authority.md` 与现行 RC7 ADR 对 `assertPlanAdmission` 及零投影协作视图的描述；将 compass `start_date` 标注为可选；明确仅当未解决 thread > 0 时才需两次确认；为 `verify record`/`verify status` 示例补齐 `[--plan <id>]`；修正 `CONCEPTS.md`（`host-gate-paths.ts` 路径、已退役文件时代文档与双席位 QC 表述）。

### 版本对齐

- 提升全部发布面（monorepo 根、@mstar-harness/cli、@mstar-harness/engine、@mstar-harness/commands、@mstar-harness/ui、@mstar-harness/opencode-v2、@mstar-harness/dsh、@mstar-harness/omp、Cursor 插件、Codex 插件、Kimi 插件、Devin 插件、ZCode 插件、omp 插件、Claude 插件、Antigravity 插件、Qoder 插件、StepCode 插件、Agent Plugins 清单、Claude marketplace 清单、ZCode marketplace 清单、StepCode marketplace 清单）：**→ 6.0.0**。

## [6.0.0-rc.7] - 2026-12-21

### Breaking

- **双席 QC（干净移除 `qc-specialist-3`）：** 全表面移除 `qc-specialist-3`（`qc3.md`）及其宿主角色壳，无别名或兼容层。两个 QC 席位职责重新分配：席位 1 `qc-specialist`（`Architecture, contracts, and maintainability risk`，`qc1`），席位 2 `qc-specialist-2`（`Security, correctness, concurrency, and reliability risk`，`qc2`，吸收 `concurrency`）。
- **Dual-review API 与 CLI 参数：** 将 `--tri` 重命名为 `--dual`、`assertTriIdentity` 重命名为 `assertDualIdentity`、`dispatch.tri-identity.invalid` 重命名为 `dispatch.dual-identity.invalid`，并将 DSH 只读扇出脚本 `mstar-qc-tri` 重命名为 `mstar-qc-dual`。Targeted re-review 上限收敛为 `N = 1–2` 席。
- **PR bot 感知的审查席位选择（`--pr-bot` / `prBotPresent`）：** L3 Plan QC 与正交三层防线对齐（`mstar verify` 行为盲审、opt-in L2 `code-reviewer`、PR bot 感知的 L3 `mstar review seats`）。传入 `--pr-bot` 且 `risks: []` 时，`mstar review seats` 返回 `seats: []`（0 本地 QC 席位）；声明风险仅追加对应 lens 席位（最多 1–2 席）；`--dual "<owner>: <reason>"` 在任意 `--pr-bot` 状态下均强制双席。

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.6（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.6。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.6，每个包只有一份。无需适配层改动。
- **Hook 目标解析加固：** 加固 `hooks/git-guard.mjs` 的目标解析逻辑（补充 `hooks/git-guard.test.mjs` 测试覆盖），并重建 `hooks/mstar-write-gate.mjs` 与 `hooks/session-context.mjs` 运行时 hook 打包产物。
- **宿主适配器、CLI `doctor` 与包对齐：** 从 `agy` 与 `codex` agent 文件生成逻辑中移除 `qc-specialist-3`，为 `agy` 补充与 `codex` 对齐的 `qa-engineer.md` 退役检测与备份逻辑，将已退役角色检查（`qa-engineer`、`product-manager`、`qc-specialist-3`）接入显式与裸自动检测 `doctor` 路径，将多目标裸 `doctor` 成功码对齐为 `doctor.ok`，为裸 `mstar doctor` 增加自动宿主检测，修复 `omp` pre-hook 提示，清理 `packages/dsh` 中未使用的 workflow-picker 客户端代码，并同步更新 `packages/dsh` 三语 README。
- **反漂移机器门禁与过期标签清理：** 在 `scripts/drift-lint.ts` 新增 Guard 17–19（附 `scripts/drift-lint.test.ts` 单元测试），分别校验 `VERIFICATION_VERDICTS` 在四个核心验证 skill 中的一致性、`skills/orche/references/carriers.md` 与 `README.md`/`README_CN.md` 的 `orche` 载体一致性，以及 `packages/*/src/` 与 `scripts/` 非测试源码中 `docs/adr/proposed/` 引用的有效性；将 `scripts/skill-eval/ablations.json` 中过期的 `tri-review N=3` 表述更新为 `risk-selected QC seats`。
- **`orche` 跨会话载体精简：** 将文档化的载体集合收敛为 6 个纯终端/运行时载体，并从跨会话载体列表与路由评估断言中移除 `dsh`。
- **`mstar verify` 与 RC7 QC skills 对齐：** 将相关 skill 指引与路由评估对齐至独立的 4 输入 async sidecar packet、用于实现前原型基线问题的 `prototype-drift` 判定及 RC7 QC 软着陆行为。
- **参考文档与术语表修正：** 更新 `docs/migration-6.0.md`（MCP 默认 runtime profile 隐藏 12 条维护命令；RC7 4 输入 `mstar verify` sidecar 与 `prototype-drift` 盲审）、`docs/product-review-rubric.md`（退役 fixed-cohort adoption 强制要求，明确为可选未校准参考量表）、`docs/commands.md`（`/amazing-wish` 默认省略可复用 Wish Prompt，仅在请求时输出）、`docs/runtime-reference.md`（12 个 subagent 角色壳 + `project-manager` = 13 个角色身份；将 passive workflow、红黄门禁与 `mstar verify` 长段拆分为结构化条目）以及 `CONCEPTS.md`（修复为 `packages/engine/src/kernel/document-schema.ts` 并以 `mstar store init|upgrade` 替换已移除的文件时代命令）。
- **验证运行时加固：** `evaluateVerificationGate` 在省略或缺失 `planFilePath`（`ENOENT`）时仍会扫描 `paths.steeringDir` 与可读 manifest memos，防止绕过 `coordination.steering-unresolved`。多计划迭代通过 `verify` 子命令的 `--plan` 按 `(workflowId, planId)` 隔离证据 manifest 与 Steering Memo，并改进 `withManifestLock` 重试与过期锁处理。`recordVerification` 对 `--base-observation` 与 `--cp-observation` 同时执行 `inspectObservationFile()`（含源码或 `diff --git` 时以 `verify.packet-contaminated` 拒绝），对 `--packet` 执行 trim 并强制限制在 `paths.packetsDir` 内。
- **恢复提示与工作流修复：** 修复 `iteration.ts`、`workflow.impl.ts`、`host-write-gate.ts` 中的非法或已废弃恢复提示；清理 `coordination-transitions.ts` 中的无效参数与死分支；修复 `execution-workflow.ts` 与 `execution-registration-request.ts` 的注册语法与告警透传。
- **死代码与残留清理：** 删除不再使用的 `projection.ts` 及 `store-read.ts` 中的相关测试与 `needsProjection` 管道；清理失效 ADR 引用、无用的 `.planboard*` CSS 以及过期的 UI/测试夹具文本。
- **核心工作流 CLI `--help` 选项说明与门禁：** 为 10 个核心工作流命令族（`plan`、`workflow`、`verify`、`review`、`iteration`、`roles`、`milestone`、`issue`、`sdd`、`pr`）的全部选项补齐可读 `help` 描述，避免 `--help` 回退打印原始驼峰键名；`scripts/lint-help-reachability.ts` 现强制校验这些命令族的选项具备非空且不等于原始键名的 `help` 文本。
- **保留门禁注册表不变量：** 保留 10 个本地文件/清单/监听写入命令（`sdd.workspace`、`sdd.task-brief`、`sdd.review-package`、`sdd.checkpoint`、`sdd.resume`、`verify.init`、`verify.record`、`verify.resolve-memo`、`audit.report`、`dashboard`）与 `verify.packet` 一并留在 `FILE_WRITERS`（`destructive-or-privileged`）中，未将其改为 `reversible-local-write`，以保持 `validateGateRegistry` 要求的审计回执不变量（`execution_operations` / `collaboration_operations`）。
- **轻仪式被动工作流（`plan.run`、`plan.done`、`workflow.close`）：** `assertPlanAdmission` 将非解析/仪式性 `lint.plan.*` 检查（Goal Contract 章节、验收表散文、原型/节奏散文及可选 frontmatter）降级为 `recovery.warnings[]` 提示，仅对不可读/不可解析文档、缺失或非法 `plan_id`、路径越界与红线边界保留硬拒绝。`plan.run` / `plan.done` 自动推导匹配的非保护工作区（提示 `plan.scope-derived`），`plan.prepare` 从 `--plan` 自动解析无歧义的 `--workflow`。`workflow.close` 新增内联 `--compound-outcome <created|updated|skipped>` 与 `--compound-reason <text>` 参数，缺省 `delivery.compound` 降级为 `delivery.compound-advisory` 提示，已合并但本地目录已删除的 worktree 在控制检出核验目标分支 Git 证明后软着陆为 `delivery.merge-unverified-locally`。
- **独立 plan 关闭语义与迭代分离：** 独立 `plan` 关闭诊断改为 `PLAN_DELIVERY_*` 错误码，不再复用迭代专属的 `PHASE6_*` 错误码或提示 `delivery-snapshot`。
- **拒绝恢复文案与 CLI 元数据修复：** 修复损坏的 `.workflowId)}`、已删除的 `delivery-anchors`、delivery worktree 注册误用的 `--purpose`、`workflow resume --status`（改为 `workflow close --outcome`）、不存在的 `--session`、`workflow.resume` 不可达三元分支、`publicResumeRefusal` 覆盖 `adopt: true` 证明拒绝 `next` 的问题，更新陈旧 `FAMILY_PURPOSE` 与 `execution-entries` 描述、循环引用的 `issue.show` 帮助、只读 `issue` 命令的 `Actor vocabulary`、残留的单一 `project-manager` actor 文案、`harness.init` `agentsTemplate` 中已退役的 `status.json` 及 `identity-supplies.ts` 中已删除的 `mstar_audit_validate`；在 `command-adapter.ts` 的 `renderCommandContract` 中合并同一字段的多条件 `CommandRequirement` 展示。
- **验证、角色、里程碑、罗盘与内核清理：** 在 `mstar verify` 中提取 `assertPrototypeRevisionMatches` 并新增 `prototype-drift` 判定用于实现前原型预检；通过共享 `effectiveDirectTriggers` 与 `isPrototyperNotesWrite` 为 `prototyper` 提供无分支 notes 写入路径；`milestone.*` 缺省自动生成 `--operation` UUID 并推导 `--expect-store`（保留显式 CAS）；迭代 compass 的 `start_date`/`end_date` 改为可选（提供时仍校验 `YYYY-MM-DD`）；提取共享 `BLOCKING_MOVE_PHASES_SQL` 常量，新增阻塞迁移与未决 outbox 的部分索引，限制仅存在性 outbox 查询，并删除无生产调用方的 `snapshot.json` 旧读取函数。
- **盲审验证与 ADR 对齐：** 将盲审产品验证指引统一至 `mstar verify`，取代 `2026-12-11` proposed ADR，并在 `docs/adr/` 沉淀轻仪式架构决策记录。
- **Skills、Assignment 契约与路由评估：** 清理 skill 文档中的内部矛盾、已退役的 Assignment 字段、串行轮换式流程及过时的 v5 评估断言；在路由评估套件中补齐 `mgr`（`middle-lead`）覆盖。
- **文档与规范同步：** 将 `docs/migration-6.0.md`、`docs/runtime-reference.md` 与 `docs/specs/**` 同步至当前运行时表面（含已退役执行态视图、双席 QC 与 `mstar verify`）。
- **`README.md`、`README_CN.md` 与 `AGENTS.md` 修正：** 将 OpenCode npm 徽章更新为 `@mstar-harness/opencode-v2`，移除不存在的 `/pm` 命令表述，对齐 `/amazing-pr-review` 直接参数（`[pr|branch|scope] [quick]`），将 dashboard 标签页列表更新为 `Overview`、`Issues` 与 `Milestones`，将过时的 lint workflow 版本号替换为匹配 `@v5` 的占位符，修复 `INSTALL.md` 升级锚点，并移除 `AGENTS.md` 中已退役的 `packages/opencode/` 引用（统一指向 `packages/opencode-v2/`）。
- 为 `orche` 新增 **Tern 与 tmux 载体**并统一到单一渠道契约：`$TMUX` 优先，否则使用 Tern 原生，不做混合载体回退；两者均覆盖检测、启动、驱动、观测与自有目标清理。
- 移除 **omp 作为 `orche` 载体**，保留 omp 宿主支持且仅通过外部渠道进行跨会话协作。
- 将双语 README 渠道表统一为 Tern、tmux、Herdr、Rex、Orca、dsh Agent Teams 与 Devin Cloud。

### Fixed

- 更新 **审查角色 shell**（`agents/code-reviewer.md`、`agents/qc-specialist*.md`）：将已删除的 v5 `qc validate-report` 与 `dispatch validate` 允许项替换为可用的 v6 `review validate-qc-report`、`roles dispatch` 与 `audit validate`（同时保留 `mstar` 与 `mstar-harness` 前缀）。
- 加固 **`hooks/git-guard.mjs`**：对每条 `commit`/`push` 调用自身的 `-C` 目录独立执行默认分支保护，并拦截 `git checkout .` / `git checkout HEAD .`（及 `<treeish> .` / `./`）丢弃工作区变更，保留正常分支切换与既有三键 stdout 拒绝协议。
- 更新 **`hooks/src/session-context.ts`**：对无 `store.db` 的 `.mstar/` 目录干净地报告为独立/无 store 工作区（不再向 stderr 输出 `store.not-initialized`），并补充 Layer 3 独立 skill 加载说明；提取零引擎依赖的纯 Node 标准库辅助模块 **`hooks/src/_shared.ts`** 并重新构建 `hooks/*.mjs`。
- 清理根 **`tsconfig.json`** 中已退役且不存在的 v1 `packages/opencode` 与 `tools/**/*.ts` 条目。
- 更新 **`@mstar-harness/omp`**（`goal-verification.ts`）以识别 `{NOTES_DIR}/YYYY-MM-DD/<slug>/goal-contract.md` 下已确认的 Layer 3 `mstar-prepare` Anchor Bundle，并移除 `coordinator-identity.ts` 中过期的 SDK 版本号描述。
- 将 **`@mstar-harness/opencode-v2`**（`AGENTS.md`）和 **`@mstar-harness/dsh`**（`system-prompt.ts`）的入口说明与 Layer 3 独立 skill 按需加载对齐；清理 `coordinator-seat.ts` 中过时的重复打包注释。
- 在 **`@mstar-harness/dsh`**（`dispatch-core.ts`、`_shared.ts`）中允许经授权的 **`mgr` 子会话**派发叶席位，同时对 `drt`、孙会话、非 subagent 及不可解析会话保持 fail-closed（`dispatch.anti-recursion.empty-binding`），并拒绝 `mgr -> mgr` 递归（`dispatch.anti-recursion.self-type`）。
- 在 **`@mstar-harness/dsh`**（`role-persona.ts`、`agent-flow.ts`）中补齐席位启动/挂载失败的可见诊断与未解决续接记录，避免预设校验、角色门禁降级或激活异常被静默吞掉。

### Removed

- 从 `@mstar-harness/ui` 退役全部 6 个执行态视图（`Runtime`、`Workflows`、`WorkflowDetail`、`Iterations`、`IterationDetail`、`Focus`）、对应 view-model、导出与语言包键。
- 移除 `Overview` 上失真的执行投影新鲜度警告横幅。
- 将独立 `mstar dashboard` 与 DSH 面板精简为 3 个协作标签页（`Overview`、`Issues`、`Milestones`），退役的 URL hash 统一规范化回 `#overview`，并移除 `/api/runtime`、`/api/workflows`、`/api/iterations` 及其详情路由。
- 将 engine `DashboardView` 精简为 `overview`、`issues`、`issue-detail`、`issue-flow` 与 `milestones`，解除对执行存储的依赖（移除废弃的 `gateStepOf`、`Leases.worktreePath` 投影及罗盘日历投影）。
- 同步更新 `packages/ui/design-system/prototype.html`、`packages/ui/design-system/snapshot.json`、`DESIGN.md` 与 `packages/ui/scripts/responsive-sweep.sh` 至 3 标签页纯协作基线。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-rc.7**。

## [6.0.0-rc.6] - 2026-12-21

### Added

- 为 `orche` 新增一等 **Orca 跨会话支持**：`host-orca` 解析到唯一的 channel 契约（`skills/orche/references/channel.md`），补齐双平面拉起/驱动/观测/清理规则及 `agy`->`antigravity` 映射，并同步更新 `dispatch.md`、task-pack 规范、启动契约测试与路由评测用例。
- 调整中英文 `README.md` / `README_CN.md` 宿主矩阵中的外部渠道列为 `External` / `外部渠道`，并新增独立的跨会话 `orche` 渠道表，涵盖 Orca、Rex、Herdr、dsh Agent Teams、omp `agent://` 与 Devin 云端。
- 为 `orche` 新增一等 **Rex 跨会话支持**：`host-rex` 解析到唯一的 channel 契约，中英文 README 宿主矩阵现已在全部 12 个宿主上统一标注 `herdr` / `rex`。
- 新增 **Rex OSC 7501 状态上报**，覆盖 CLI 与 hooks，分别使用 `id=mstar` 和 `id=mstar/hook`，且不改变 stdout、JSON 信封、权限决策或退出码。
- 新增基于文件系统的**验证运行时**（`verify init`、`packet`、`record`、`resolve-memo`、`status`，MCP 工具 `mstar_verify`），证据落在 `<harness>/evidence/<workflow-id>/` 下；提供最小必填参数与智能默认值（自动解析计划路径、Git HEAD SHA、内联 `--observation-text`、可选 `--report` 与 `--summary`），将污染检测拆分为硬拒绝与软告警，支持不可变验证记录、自动 Steering Memo、ad-hoc 软着陆初始化与非席位叶节点可达。
- 在 `plan.done` 新增 **Steering Memo 门禁**：仅在存在未关闭 Memo 时以 `coordination.steering-unresolved` 拒绝，未完成的验证节奏缺口以结构化 `recovery.warnings`（`verification.incomplete`）软着陆；并在 `plan.prepare` 对声明 `sync-checkpoint` 或 `async-sidecar` 的计划返回 `verification.cadence-active` 提示告警。
- 为 `mstar verify init`、`mstar verify packet`、`mstar verify record`（以及对应的 MCP `mstar_verify` 工具）新增可选的 `--prototype-revision <rev>` 与 `--prototype-file <abs-path>` 锚点参数，使独立验证工作区无需 plan 文件或 `store.db` 即可绑定原型基线。
- 在验证 manifest 中持久化 `prototype_file`（读取旧 manifest 时默认补为 `null`）；在未提供 plan 或显式 revision 而传入 `--prototype-file` 时将 `prototype_revision` 默认为 `ad-hoc`，并在 `digest.md`、`verify.packet` 输出与 `verify.status` 顶层输出中暴露这两个字段。
- 在盲验 packet 中新增仅含指针信息的 `## Prototype Baseline` 小节而不内联原始原型内容，补齐原型参数校验（`command.invalid-input` / `verify.invalid-input`），并在 revision 冲突时返回 `verify.manifest-conflict` 及对应恢复说明。

### Changed

- 将 **`mstar-prepare`** 解耦为 Layer 3 纯领域方法（`Lifecycle-independent`），将上游 Anchor Bundle 构筑（`{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`）与下游 `pm` / `pm-iteration` 计划锁定绑定分离。
- 新增可选的 **`orche` `anchor`** 交接前阶段（`skills/orche/references/anchor-prepare.md`）：自适应三段式 `wish -> [anchor/prototype] -> handoff`，内置启发式 `prototyper` 自动推荐（UI/多轨体验类推荐原型；纯文档/内部重构跳过）与双层编排（`orche` 直派受限 `drt` `prototyper` 写入 gitignore 的 `{NOTES_DIR}`，或委派 `mgr` 执行复杂多屏原型加盲审 `verifier` 预检）。
- 将 **`pm` / `pm-iteration`** 调整为继承或自建模式：收到 Owner 确认的上游 Anchor Bundle 时直接按引用继承 `goal_contract_revision` 与 `prototype_revision` 而不再重复访谈；无上游 Anchor 时仍内联执行 `mstar-prepare`。
- 在 `mstar-use-cli`、`mstar-verification` 与 `docs/runtime-reference.md` 中同步 **`mstar verify`** 独立原型锚点契约（`--prototype-revision`、`--prototype-file`、`status`/`digest.md` 展示 `prototype_file`、`## Prototype Baseline` 不内联源码、计划冲突拒绝 `verify.manifest-conflict`）；新增 ADR `docs/adr/implemented/process/2026-12-21-anchor-prepare-and-orche-prototyper.md`，并用 4 条 anchor/prepare 回归用例替换 4 条冗余 `pm-iteration` 路由评测用例。
- 将生命周期技能、CLI 参考与运行时参考对齐 **Passive Workflow** 的 Red/Yellow 分级：仅安全/合并/存储完整性边界、`verify.packet-contaminated` 与 `coordination.steering-unresolved` 硬拒绝；本地 QC/PM Acceptance 报告、plan 质量 lint、compass 表头、缺失 checkpoints 与 squash 落地后的 `workflow close` 一律以 advisory `recovery.warnings[]` 软着陆。
- 为 `mgr`/`drt` 的 Steering Memo 闭环记录无需 workflow/plan 的独立 `mstar verify`（`--goal`/`--goal-file`，`packet`/`record` 惰性自动初始化）与内联 `mstar roles direct --role|--request-kind`。
- 新增三条路由评测用例（独立 verify 搭配 Steering Memo、Yellow 软着陆对比 Red Steering Memo 拒绝、passive 快乐路径）、Passive Workflow 实现 ADR，并更新 `docs/runtime-reference.md`。
- **Layer 3 纯领域方法收口：** 将 `mstar-collaboration`、`mstar-pr-loop`、`mstar-conventions` 与 `mstar-use-cli` 升级为 `Lifecycle-independent (Layer 3 pure domain method)`，同步更新 `mstar-prepare` 简介以覆盖上游 Anchor Bundle 与下游锁 plan 绑定，更新 `mstar-harness-core`（合并重复的 `mstar-collaboration` 索引行）、`mgr` 与 `docs/runtime-reference.md`，并新增 ADR 记录 Layer 2/Layer 3 边界（明确 `mstar-branch-worktree` 与 `mstar-review-qc` 保留在 Layer 2）。
- **仓库级 issue 写入席位对齐：** 文档化并对齐 `assertIssueWriteSeat` 至 Layer 0 授权 lead 席位（`project-manager` 与 `mgr`），用于仓库级 `mstar issue` / `mstar milestone assign` 写入；Layer 2 计划内 `mstar plan issue-add` / `issue-close`（`issueWriteSeat`）仍仅限 `project-manager`，继续拒绝叶席位、`drt` 与 `orche`。
- 在 `mstar-wish`、`orche`、`mstar-phase-gates`、`mstar-prepare` 与 `mstar-roles` 中新增**启发式 `Verification Topology` 默认建议**（按风险调整）与**单会话 `sync-checkpoint` 降级路径**（保持 `task-packs.ts` 不相交 closure token，同时在 `wish`/`handoff` 中明确指引加载 `orche/references/dispatch.md`）。
- 引入 **两阶段 `plan(locked) -> mgr` 激活握手**（`mgr` 支持 `awaiting-lock` 启动），并在验证、SDD、迭代、角色与 CLI 技能中接入轻量易用的 `mstar verify init|packet|record|resolve-memo|status`（MCP `mstar_verify`，非 seat；`record` 支持省略 `--report`/`--cp-sha`，`packet` 对边界信号仅告警，`resolve-memo` 兼容仅磁盘 memo 并自动绑定最新恢复尝试，`status` 为软 lint）、`plan prepare` 提示 `code: "verification.cadence-active"` 以及软着陆 `plan done` 契约（未完成验证走 `recovery.warnings` `code: "verification.incomplete"`；仅未处置 Steering Memo 触发硬拒绝 `coordination.steering-unresolved`）。
- 清除 `mstar-verification/references/shared/async-sidecar.md` 中过时的 `"adds no engine/CLI command"` 声明，补充 6 条 routing-eval 用例，更新 `docs/runtime-reference.md`（runtime MCP id 数更新为 `85`），并新增 ADR `docs/adr/implemented/process/2026-12-20-verification-runtime-and-orche-activation.md`。
- 将工作流启动与推进调整为**低仪式被动账本**：`plan run` 与 `iteration run` 自动绑定当前会话并在可安全推导时自动准备特性工作区；`workflow resume --reason` 可直接用于首次绑定运行中的工作流；`plan progress` 在省略 `evidence_paths` 时默认为空数组 `[]`；`plan done` 支持从 `Todo`、`InProgress` 或 `InReview` 直接完成且 `--file` 可选；`roles.direct` 支持内联 `--role` 与 `--request-kind`，无需创建临时 Assignment 文件（`--assignment` 仍保持权威）。
- 在计划准入与完成阶段实施**红/黄门禁分层**：`lint.plan-quality.*` 与缺失或不完美的 QC、PM 验收及前序层发布记录改为返回真实 `recovery.warnings[]`（`completion.qc-advisory`、`completion.acceptance-advisory`、`completion.layer-advisory`），而安全红线（`coordination.steering-unresolved`、路径包含约束、原子写锁、存储完整性与授权身份）继续保持硬拒绝。
- 使已完成关闭 `workflow close` **兼容 squash 合并**：当本地 Git 证明无法匹配已解析目标分支上的 squash 或完成后合入时，关闭改为成功并返回包含目标分支与观测 HEAD SHA 的 `delivery.merge-unverified-locally` 警告，同时移除过时的迭代 `merge` 载荷恢复文案，仅在引擎支持标志为真时保留快照修复提示。
- 为 `plan status`（`derived.git`、`derived.evidence`、`derived.sdd`）与 `workflow status`（`derived.git`、`derived.evidence`、`derived.sdd_plan_ids`）新增**只读被动派生信号**，零存储/文件写入，缺失或不可读时返回 `null`/空集合。
- 精简 `README.md` 与 `README_CN.md` 中「安装」章节下的 12 宿主能力矩阵（移除重复的安装方式列，改为紧凑 emoji 指示与图例），并将各宿主快速安装拆分为独立的 `CLI` 与原生安装子行。
- 新增仓库社交预览 PNG，并在 `assets/README.md` 中记录。
- 更新 dsh 详情页，展示对应的中英文架构主视觉 SVG。
- 使 **`mstar verify` 可独立运行**：`verify init` 无需 `--plan` 即可初始化 ad-hoc 工作区，并在独立/ad-hoc 工作区持久化 `--goal <text>` / `--goal-file <abs-path>`；`verify.packet` / `verify.record` 在无 manifest 时延迟自动初始化 ad-hoc 工作区，且仅在延迟自动初始化时持久化 Goal Contract（已有工作区不会重写 Goal Contract），无需计划文件或 `store.db`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-rc.6**。

## [6.0.0-rc.5] - 2026-12-19

### Added

- **不可逆命令守卫（`hooks/git-guard.mjs`）** —— 确定性拦截破坏性 git（`git reset --hard`、`git checkout -- <path>`、`git restore`、`git stash drop`/`clear`、`git clean -f`）、PR 合并（`gh pr merge`、`gh api .../merge`）与包发布（`npm publish`、`bun publish`）命令，提供明确恢复提示与显式逃生口（`MSTAR_ALLOW_DESTRUCTIVE_GIT=1`、`MSTAR_ALLOW_PR_MERGE=1`、`MSTAR_ALLOW_PUBLISH=1`、`MSTAR_BRANCH_GUARD=off`）。
- **可选验证资产防篡改锁（`hooks/src/mstar-write-gate.ts`）** —— 拦截针对 `MSTAR_LOCKED_PATHS` 或 `.mstar/locked-paths.json` 声明路径的 `Write`/`Edit` 修改（跨符号链接、大小写折叠与跨工作树规范化，包含清单自保护与损坏清单 fail-closed；默认关闭，支持 `MSTAR_WRITE_GATE=off` 退出）。
- **自治模式 `Stop` 自动纠偏回退钩子（`hooks/src/mstar-verify-stop.ts` → `hooks/mstar-verify-stop.mjs`）** —— 已接入 `hooks/hooks.json` 与 `scripts/build-zcode-hooks.ts`：本地交互会话默认静默退出 `0`，仅在 `CLAUDE_CODE_REMOTE=true`、`MSTAR_AUTONOMOUS_STOP=1` 或存在 `.mstar-autonomous-stop` 时执行 `scripts/check.sh`（支持 `MSTAR_AUTONOMOUS_STOP=0|off` 熔断开关）；第 1–3 次失败返回 `exit 2` 与受限 stderr 尾部（`<= 80` 行 / `<= 8000` 字节），第 4 次触发按工作树+会话隔离的熔断器并以 `exit 0` + 单行 JSON `systemMessage` 释放。
- **快速校验脚本与仓库级评审兜底** —— 新增可执行且支持全新克隆的 `scripts/check.sh`、保护治理/钩子/脚本与预算清单的 `.github/CODEOWNERS`，以及明确定义失败标准、`file:line` 证据、CI 已检跳过清单与 `nit <= 5` 上限的根 `REVIEW.md`。
- **路由评测覆盖非实现者直接加载：** 新增一个路由评测用例，断言 View 为 `@prompt-engineer` 的 `drt` 单元不会将 `mstar-coding-behavior` 作为纪律预设加载，并将评测卡中的评测语料上限更新为 31 个用例。

### Changed

- 精简 `mstar-audit/references/pr-review.md` 与 `mstar-audit/references/security-review.md`，收紧审查指引并与 `REVIEW.md` 的非阻断 `nit <= 5` 上限对齐，修正 `Recurrences` 拼写与 `security-review.md` §13 的 `§9k`/`§11` 限流指针，并同步下调 `scripts/skill-budgets.manifest.json` 上限。
- 精简并去喊话化 `mstar-review-qc/SKILL.md` 与 `mstar-review-qc/references/review-responsibility-boundaries.md`，以简明原因说明替代施压式表述，将超长行拆分为 600 码点以内；保留全部引擎检查（`mstar review seats`、`mstar review validate-qc-report`、`mstar roles dispatch`）、protected controls、截断语义（`Truncated coverage:` ≠ `Unconfirmed`）与 `mstar-collaboration` Issue capture 指针，并下调 `scripts/skill-budgets.manifest.json` 上限。
- 新增 `mstar-knowledge/references/regression-promotion-loop.md`，定义只读的 50-PR 重复缺陷回归提升提案流程（聚类 `>= 2` 次的缺陷类别、按 `constraint-ladder.md` 选择最强载体、编辑前需维护者确认），并在不放宽上限的前提下自 `mstar-knowledge/SKILL.md` § References 链接。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.2（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.2。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.2，每个包只有一份。无需适配层改动。
- 将 **Assignment frontmatter schema** 精简为 30 键最小意图 kernel（2 个始终必填、6 个条件必填、1 个派生默认 `delegation`、21 个活跃可选），移除 34 个零消费冗余 ceremony 键（现拒绝为 `document.frontmatter.unknown`），并由 `mstar roles dispatch` 输出派生默认值（`delegation`、`acceptance_gate`、`findings_cleanup`、`who_runs_this_turn`）。
- 新增确定性只读 **`mstar pr checks`** 结算探针（`pr.checks`、MCP `mstar_pr` `action: "checks"`、引擎 `evaluatePrChecks`），将必过 CI、review bot check-run、带标记总评、锚定行评论数与可选空增量继承统一绑定到当前 head SHA。
- 将 `mstar-roles`（`dispatch-and-assignment.md`、`pr-delivery.md`）、`mstar-sdd`、`mstar-dispatch-gates` 与 `mstar-use-cli` 同步到最小 Assignment kernel 与 `mstar pr checks`，并相应下调 skill 预算上限。
- **Guard 9/14 反超长行门禁（`scripts/skill-budgets.ts`、`scripts/drift-lint.ts`）**：在行数与字符上限之外，为 skill Markdown 文件增加默认 `600` 码点单行上限，对存量超限文件启用逐文件 `maxLineChars` 防回退棘轮，并在 Guard 14 中禁止脱离目标文件单独放宽 `maxChars` 或 `maxLineChars`。
- **Guard 10 常规大小写英文与中文规则去重（`scripts/rule-duplication.ts`）**：在代码块外识别大小写不敏感的英文义务词（`never`、`must`、`must not`、`forbidden`、`prohibited`、`do not`）、大写 `HARD` 及中文义务词（`禁止`/`不得`/`必须`/`严禁`/`绝不`/`切勿`/`不可`）的跨文件重复；以规范指针替换重复副本，并移除 `mstar-skill-authoring/references/agent-text-ablation.md` 中过时的 `hasRuleSignal` 盲区说明。
- **对齐 `pm` / `pm-iteration` / `orche` 交接与 `PM Execution Boundary`**：移除 `pm` 与 `pm-iteration` 上一刀切禁止线程内编辑的旧表述，使有界 `facts-in-context` 的 lead 内编辑遵循 `mstar-roles/references/project-manager.md` § `PM Execution Boundary` 保留控制，同时保持 `orche` 严禁编辑产品代码、产品分支、`store.db` plan 行与 `Done` 的边界。
- **显式 opt-in 的 Owner 委托 `orche` PR Merge Supervision & Sign-Off**：同步更新 `orche`、`mstar-dispatch-gates`、`mstar-harness-core/references/entry-contract.md`、`mstar-roles/references/project-manager/pr-delivery.md`、`AGENTS.md` 与启动契约测试——`orche` 默认拒绝 PR merge 签核，仅在监督/巡检启动时显式询问人类 Owner 并记录 opt-in 委托后，方可针对确切 PR 与当前 head SHA 签发 PR Merge Sign-Off，且所有确定性合并门禁（required CI、挂载 review bot 达标、`mstar pr merge-gate`）仍强制不可绕过。
- **收敛 `mstar-pr-loop` 默认轮数与 `nit` 上限**：将 `mstar-pr-loop` 默认轮数预算设为 `max_rounds = 3`（支持显式覆盖，耗尽即以简洁摘要与恢复路径停止为 Blocked），并对齐 `REVIEW.md` 每轮非阻塞 `nit <= 5` 的上限。
- **推荐 `orche` 入口** —— README 推荐用 `orche` 驱动非平凡工作；功能/需求类提示先产出只读 Wish Report 并停下等待 Owner 决定，无需字面 `wish` 关键字。
- **语义化 wish 优先路由** —— `orche` 按语义分类请求：功能/变更/需求/目标类提示先执行 `wish` 并在 Wish Report 后停下；要求 `orche` 实现或规划的请求被拒绝并路由到相应归属；批准/验收类请求不拒绝。
- **泛化 `mstar-wish` 描述** —— 该方法可全局匹配功能/需求/目标分析类提示，不限于 `orche` 内。
- **路由评测覆盖** —— skills-routing-eval 用例覆盖无关键字 wish 优先路径、协调类请求跳过 wish，以及既有拒绝语义。
- **改动 package 代码的 plan 须在 plan QC 前于集成分支完成受影响包的类型检查：** `execute-gates`、plan 质量标准、plan 模板与 SDD after-all-tasks 步骤现要求运行受影响包自带的 `typecheck`/`typecheck:src` 脚本（无则先备好生成的前置产物再在各受影响包内运行 `bunx tsc --noEmit`；仅在前置产物之后实际调用 `tsc` 的 package build 等效），并在 plan 或 task report 记录精确命令与结果；范围仅限 package 代码改动，不要求全仓测试套件。
- 更新 `mstar-phase-gates`、`mstar-artifacts` 与 `mstar-sdd` 指引；未改动 package 脚本。
- 围绕 Morning Star 6.0 的 Goal + Checkpoints + Verification 理念重写 `README.md` 与 `README_CN.md`，新增含 Claude Code 的 12 宿主能力支持矩阵，突出 `orche` 主入口，采用肯定式表达，并精简 CLI、MCP 与 CI Lint 章节指向 `docs/reusable-lint-workflow.md`。
- 新增双主题架构图 `assets/hero.svg` 与 `assets/hero.zh.svg`，并重绘 Morning Star 6.0 工作流图 `assets/workflow.*`（Archify JSON、HTML 与独立双主题 SVG）。
- 将 `.github/workflows/lint.yml` 中的注释文档引用更新为指向 `docs/reusable-lint-workflow.md`。
- 在 `INSTALL.md` 新增 `Claude Code` 章节（保留待实测边界），并对齐 `skills/orche/references/channel.md` 中通过 `herdr`/`herdr-core` 驱动的终端 CLI 目标映射。
- 精简并去除 `mstar-roles`（`operating-contract.md`、`pr-delivery.md`、`leaf-executor-core.md`）与 `mstar-iteration`（`phase-1-prepare.md`、`phase-2-worktree-lease.md`、`phase-3-iteration-close.md`）参考文档中的施压式重复表述，改为简明理由规则、可执行钩子/检查指针与短行排版，同时完整保留引擎固定标题、冻结 host-hook 标记、恢复路径与 Qoder 打包锚点。
- 在 `mstar-prepare` 与 `mstar-phase-gates` 中补齐非平凡行为/功能变更的 **Acceptance-Tests-First + Tamper-Lock**（`MSTAR_LOCKED_PATHS` / `.mstar/locked-paths.json` 配合 `.github/CODEOWNERS`）与自主模式 `Stop` 校验钩子契约（`mstar-verify-stop.ts` + `scripts/check.sh`，trivial/docs-only 任务豁免），将 `quick-judgment-checklist.md` 精简为 12 项 PM 语义检查并指向引擎门禁命令，同时修正过期的 `mstar iteration next` 参数形式为 `--iteration <id>`。
- 在 `mstar-host/references/host-quirks.md` 新增 **Local vs Cloud / Hook-Less Enforcement Matrix**（`mstar-host/SKILL.md` 仅留宿主无关指针），补充 `agy` 自定义代理 `model: inherit` 覆盖参数的行为说明，将 `plan-mode-bridge.md` 与 `PM Execution Boundary` 对齐，并收紧已精简文件在 `scripts/skill-budgets.manifest.json` 中的上限。
- 同步**架构规范、运行时文档、现行 ADR 及新增 ADR**，覆盖确定性 Hook 兜底、Skill 语料防作弊门禁、`orche` 可选委托 PR 合并签批、30 键精简 `ASSIGNMENT_SCHEMA` 内核与 `pr.checks` 结算探针：
  - 更新 `docs/specs/architecture/object-first-command-surface.md`（22 个族共 116 条定义、新增 `pr.checks` 及 leaf seat 可达性）、`docs/specs/architecture/task-pack-loading.md`（Guard 9 的 `maxLines`/`maxChars`/`maxLineChars` 与 `DEFAULT_MAX_LINE_CHARS = 600` 以及 Guard 14 的基线源码检查）、`docs/specs/architecture/overview.md`（`hooks/`、`scripts/check.sh`、`.github/CODEOWNERS`、`REVIEW.md` 及分层宿主门禁）、`docs/runtime-reference.md`（`orche` 可选委托签批、80 个 runtime MCP 工具 ID 及 ZCode CLI 内置 Hooks）、`docs/commands.md`（`orchestration` 模式签批边界）与 `INSTALL.md`（四个 ZCode CLI 门禁及 `hooks/` 文件清单）。
  - 就地刷新 `docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md`、`docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md` 与 `docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md`。
  - 新增四份已实施 ADR：`2026-12-19-setup-era-deterministic-hook-backstops.md`、`2026-12-19-skill-corpus-anti-gaming-guards.md`、`2026-12-19-orche-delegated-pr-merge-signoff.md` 与 `2026-12-19-minimal-assignment-kernel-and-pr-checks-probe.md`。

### Fixed

- **终态收养改为放弃调用方自己的 ACTIVE coordinator 行：** 未注册工作流头部的当前 epoch ACTIVE coordinator 行若就是发起收养的会话，其自动生成的结算不再被当作自我结算而拒绝。收养会把调用方自己的行作为放弃予以撤销，不会虚假声明仍在调用的会话已停止；其余被寻址的 ACTIVE 持有者仍需停止/重载证明，而显式提供并把调用方自身声明为已停止的证明仍会被拒绝。`mstar workflow resume --adopt` 现可由绑定该工作流的 coordinator 自身完成，且不留下任何 ACTIVE coordinator 行。显式证明若把调用方声明为已停止仍会被拒绝，其恢复提示会给出省略 --attestation 或移除调用方的修正方式。
- **issue-sync ingest 在缺少请求哈希时仍检查标签收敛：** 不确定的 push 会保留账本的标签归属但清空 `lastRequestHash`；当远端仍带有过期或缺失的 mstar 所属标签时，ingest 现改为报告 drift，而不是将其关联。当账本未保留 kind 标签时，ingest 回退到当前本地 kind 标签并同样进行检查。首次 ingest 在没有账本行且所属标签尚未收敛时不会写入任何关联记录。
- **知识校验通过共享读取器拒绝畸形 frontmatter：** `mstar lint --type knowledge` 与 `--type compound` 现使用与文档发现相同的文档读取器和模式规则解析围栏 frontmatter，因此制表符缩进等被解析器拒绝的写法会以 `document.frontmatter.invalid` 被拒绝，不再通过；既有的标签非法等模式诊断仍会报告。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-rc.5**。

## [6.0.0-rc.4] - 2026-12-18

### Changed

- **Wish Report 默认输出：** `wish` 默认返回决策就绪的 Wish Report（证据、约束、问题存在性挑战、三种方案、指标/证伪包、候选轨道切分预览与待决事项），单体重用型 Wish Prompt 仅通过既有 closure token 按需生成。
- **中心辐射式 handoff：** `handoff` 对单轨道输出 `<slug>-lead-design.md`，多轨道输出日期目录 `<slug>/` 下的 `00-overview.md` 与自包含 `track-<id>-<slug>.md`，并提供 shell 安全的 Launch Prompt Template，内含宿主解析的技能加载方式、委派边界、绝对路径指针与护栏。
- **已核实的 `omp` 入口文档：** `mstar-host/references/host-quirks.md` 记录 `/skill:pm` / `/skill:pm-iteration`、位置参数自动展开及纯文本 `skill://pm` 回退，并区分源码/二进制证据与未执行的真实模型回合。
- **对齐的 `pm`/`mgr` 触发描述：** 两个技能的描述改为明确的 `Use when...` 触发契约，覆盖 `orche` 的 `wish`/`handoff` 启动与仅委派的中层行为。
- **CLI/commands 预发布前清理：** OpenCode adapter 现改用 V2 doctor warning（`getOpencodeDoctorWarningsV2`），并删除已无引用的 V1 OpenCode host-health 模块。
- 从 `CliSyntax`、命令准入、CLI 注册及全部命令定义中移除空的 `cli.aliases` 管道。
- 移除 `packages/cli/src`、`packages/commands/src`、`packages/opencode-v2/src` 中已删除包/roadmap 的过期文本以及真正同义反复或过期的注释，并修复失效的 `fixture-navigation` 注释指针。
- **清理 DSH 与共享 UI 的过时注释及已退役路线图示例。** 移除 `packages/dsh/src` 中复述代码的辅助注释，修正旧文件时代措辞与引擎状态目录中已退役的 `store migrate` 恢复提示，删除未使用的详情 `id` 属性；在 `packages/ui/design-system/prototype.html` 中将路线图示例替换为里程碑看板示例并移除过时的路线图文案键，修正 IssueDetail/进度条/图表等过时注释，同时重新生成原型快照并保持 `DESIGN.md` 同步。
- 将七个超大的 `mstar-*` `SKILL.md`（`mstar-dispatch-gates`、`mstar-branch-worktree`、`mstar-iteration`、`mstar-phase-gates`、`mstar-knowledge`、`mstar-audit`、`mstar-sdd`）通过把详细矩阵与流程移入 `references/` 压缩到每个 10 KB 以下，并同步降低 `scripts/skill-budgets.manifest.json` 中对应上限。
- 修复 `scripts/` 中未解析的注释指针及过时的 `packages/judgment` / OpenCode v1 引用，保留历史知识记录的显式基线行并缩减 `scripts/version-pin-baseline.json` 中的活跃文档行，同时保留不可变 ADR 与 migration-5.0 历史。
- 将 `docs/commands.md`、`docs/runtime-reference.md`、store/collaboration authority specs 及相关 `mstar-*` skill references 对齐到 6.0 store/CLI clean cut（移除 file-era migration、activation、retirement 与 `--discard-legacy` 动词），并增加 version-pin baseline 行的缺失文件检查。

### Removed

- **移除 5.0 前的文件时代 store 迁移机制：** 删除遗留 register 迁移模块、文件时代的 `store migrate` / `store activate` / `store retire` / `store init --discard-legacy` 命令及其恢复/拒绝路径；保留在线的 store 初始化、升级、备份和协作流程，文件时代输入按 `docs/migration-6.0.md` 迁移到已发布的 5.x 桥接版本。
- **移除退役兼容接缝：** 删除 `@mstar-harness/opencode` v1 插件检测、`assignment.presence.*` 违规别名、无生产方的 `plan-path.conflicting-declaration` 拒绝码，并通过共享的 `declaresWriteIntent` 引擎导出对写意图校验去重。
- **清理过期注释与恢复文案：** 修正归档 ADR 指针，移除引擎与 hooks 中的孤立和同义反复注释，修复版本钉扫描器的死标志与文档示例，并重建打包 hooks。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-rc.4**。

## [6.0.0-rc.3] - 2026-12-18

### Breaking

- **将 6.0.0 命令目录收敛为对象优先 id 并移除退役参数。** `workflow-note.append` 合并为 `workflow.note`，delivery anchors 与 compass 修复合并为 `workflow.config`，`status.findings-cleanup` 合并为 `plan.findings-cleanup`，`status.tech-debt` 合并为 `issue.tech-debt`，`run.origin` 合并为 `session.origin`，`planboard.check` 合并为 `iteration.planboard`，`dispatch.validate` 合并为 `roles.dispatch`，`qc.validate-report` 合并为 `review.validate-qc-report`，`plugin.validate` 合并为 `host.plugin`，`report` 合并为 `harness.report`，`compound.validate` / `design-md.validate` / `skill.lint` 合并为 `lint --type compound|design-md|skill`；`--branch-source`、`status.validate --path`、`plan.prepare --acceptance-gate` 与 `session.run --role` 已删除，`status.validate` 不再输出 CAS token。
- **清理 CLI/MCP 传输面。** MCP 不再发布 `mstar_store`，单动作折叠工具无需 `action` 字段即可直接接收字段，通用拒绝文案不再提及 `mstar_plan_bind`，删除失效的 `defaultHarness`、过时的 `FAMILY_PURPOSE` / `ROOT_FREE_COMMANDS` 条目以及已退役的 `mstar project` 兼容分支；`doctor` 仅接受 OpenCode V2 配置，`init --yes` 作为未知参数被拒绝，`milestone list` 返回单层 data 并限制已解决 issue 数量，`issue.list` 的恢复提示指向读取路由。
- **完成引擎历史兼容清理。** 移除 5.0 之前的 collaboration cutover 命令与机制、`withCatalogRelocationLaneHeld`、`"projects"` 存储根、已退役的移动交接字段与历史读取容忍（仅保留 ADR 2026-11-11 明确承认的兼容项），恢复文案改为受支持路由，`projection_*` 保持不变。
- **统一各宿主写入门禁。** OpenCode V2、ZCode hooks、omp 与 dsh 现均调用 `@mstar-harness/engine/workflow` 共享的 `evaluateHostWriteGate`，同时保留各宿主的拒绝通道与文案。
- **清空拒绝/帮助 lint 豁免表。** 拒绝质量与帮助可达性 lint 的问题均已从源头修复，两份 allowlist 均为空；变更行注释棘轮以及 ascii/hash/dsh/gate-registry/engine-deps/drift 门禁全部通过。
- **彻底移除已退役的 `packages/judgment`**：源码、测试、`docs/judgment.md`、CLI judgment 测试、`mstarc` 的 `jev_mode`/`jev_transport` 解析、`judgment.cancelled` 分支、CI 构建/测试任务与根脚本均已删除。
- **清理引擎运行时 SQLite/存储兼容层**：`collaboration-remote` 不再通过 `pragma_table_info` 探测旧列，也不再输出 `normalizedFromLegacy`；v12 远程/移动/迁移线契约移除 `projectMoves`，将 `repository-replace.project` 改为里程碑列表；执行态快照拒绝退役的 `control_worktree_path`/`legacy_metadata` 成员而不再静默归一化。
- **简化 `store.db` DDL 与备份计数**：基础 schema 移除退役的 `legacy` 初始 authority 状态、`dsh_ledger_events.legacy_*` 列与 `roadmap`/`projects` projection 来源值；`store-backup` 改为统计真实执行表而非不存在的协作表。
- **新 6.0 协作库直接使用干净的 v12 基线 DDL**，不再重放 v1→v12 的建删阶梯；v11→v12 升级路径仍将保留的 outbox 请求改写为当前事件形态。
- **从 `@mstar-harness/engine/workflow` 导出统一 `evaluateHostWriteGate`**，集中处理写入/编辑的 authority 与协调文档校验决策；SDD 上下文门禁要求 plan front matter 声明 `main_worktree_branch`。
- **修复恢复提示**：status/execution-store/path-check/store-migrate 的指引改为指向受支持的 `store init --discard-legacy` 或 `docs/migration-6.0.md` 的版本中立桥接流程，不再指引已退役的 `store migrate --out`/`harness_dir`/rc 固定版本。
- **移除 OpenCode V1（`packages/opencode`）与 `--opencode-generation`。** `mstar init --target opencode` / `doctor` 不再接受代际参数；OpenCode 适配器只写入 V2 配置面（`plugins`、`agents.<role>.model`、`mcp.servers`）。`@mstar-harness/opencode-v2` 包名保持不变，其 SDK 引用对齐到 `2.5.1`；`project-manager` shell 精简为一行 `Use the pm skill.` 并通过 `entry-contract.md` 启动，同时删除失效的 `Work mode: lead` 资产加载分支。
- **dsh 的引擎 peer 依赖随发布版本同步。** `packages/dsh/package.json` 的 `peerDependencies["@mstar-harness/engine"]` 与根依赖一同纳入发布版本校验和提升。
- **Qoder 插件打包自包含。** 以 `mstar workflow resume --workflow <id>` 替换已退役的 `mstar plan bind` 投影；`.qoder-plugin/mcp.json` 改为 `npx -y @mstar-harness/cli@<version> mcp` 并纳入发布 surface 校验；不再打包孤立的 `skills/orche/references/channel.md`（各技能投影内联 Qoder 的通道边界）。
- **dsh 与 omp 接缝清理。** dsh PR 席位提示改为 `mstar review budget`，派发驻留校验只认 `Main worktree branch`、不再回退 `branch.base`，engine-status catalog 移除陈旧的 `MstarHarnessProject` 包装，工具准入记录更新为当前 `workflow.resume` 主接口，并修正过时注释与清单措辞。omp 删除 108 行 §2.0.2 懒加载 dispatch 门禁兼容层、重复的 `harness-*` 镜像与 `dist/` 副本，以及已退役工具引用。
- **Agent 与规则权限对齐 6.0 入口契约。** `agents/code-reviewer.md` 增加 `.mstar/reviews/**` 写权限，`agents/qc-specialist*.md` 与 `agents/code-reviewer.md` 移除退役的 `.agents/`、`.worktrees/` 路径，agy 只读席位仅保留 `read_file`，Cursor 规则移除 `/pm`、`store upgrade` 导入与一律 core-first 加载，`hooks/hooks.json` 描述现行权威拒绝语义。
- **`orche` 拥有独立的 `orchestration` 顶层 Mode。** 原 `direct · coordination` pack mode 无别名移除。`orche` 新增多 PM 并行多 worktree 派发策略与目标驱动的 Checkpoint & Sidecar Manager（`mgr`）推荐矩阵（`final` / `sync-checkpoint` / `async-sidecar` / `external-e2e`），落于 `skills/orche/references/dispatch.md`；`entry-contract.md`、`entry-inventory.md`、task-pack 校验与 `docs/commands.md` 同步新 Mode。
- **仓库协作技能合并为 `mstar-collaboration`。** `mstar-project-governance`、`mstar-issue-mirror` 与 `mstar-remote-collaboration` 合并为一个技能，细节归入 `references/linear-mirror.md` 与 `references/remote-provider.md`；删除无效的 `migration-source-shapes.md`，并同步 owning-skill 映射。
- **文档与技能全面对齐 6.0 契约。** 清理过时的 `store.db` 承载 issue 说法、硬编码 release candidate 字符串、`Durable Roadmap` 措辞、OpenCode v1 引用、本地溯源泄露与失效包路径；`mstar-host` 增加 `claude` 插件面说明；归档退役的 dashboard-projects ADR；同步 specs、迁移指南与命令参考至仓库级协作模型。
- **skill budgets 在行数上限之外新增逐文件字符上限。** `scripts/skill-budgets.ts` 与 `scripts/skill-budgets.manifest.json` 增加 `maxChars` 检查，并在 Guard 9 中报告 `over-chars` 且补充测试，防止把新内容硬塞进既有行。

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.0（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.0。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.0，每个包只有一份。无需适配层改动。
- 将两处 dsh-llm-fallbacks 字面量（packages/dsh 开发依赖与 CLI 的 mstar.dshLlmFallbacks）从 0.9.0 升至 0.9.2。0.9.1 与 0.9.2 仅把插件的 @deepseek-ai/dsh-* peer 面升到 0.3.0-rc.2 与 0.3.0-rc.3，与本仓库的 rc.3 线一致，无源码改动。
- **恢复设计系统单一事实。** `DESIGN.md` 的颜色角色与 `radius-full` 现已与 `packages/ui/src/styles/tokens.css` 一致，Rule 1 的表述不再与已记录的色阶例外相矛盾；删除了约 2,400 行日志式与旧 project 时代叙述，只保留规范性的 token、布局与无障碍契约。
- **产品布局容器化。** `packages/ui/src/styles/product.css` 将产品布局的视口查询替换为原型的不具名 `@container` 断点，窗口头部 chrome 断点按 `DESIGN.md` 保留为视口查询；删除死代码 `Tabs` 组件、遗留 `.rm-project-*` 规则与原型中残留的 Projects 列，并由原型重新生成 `design-system/snapshot.json`。
- **两宿主共用一套 collaboration 缺口辅助函数。** `collaborationGap` 与 `requiredCollaborationRefusal` 迁入 `@mstar-harness/ui`，CLI 与 dsh 面板共用同一实现；移除 dashboard 的旧版 envelope 归一化与已退役的 project 选择器拒绝垫片。
- **Dashboard 资产生成器归属 `@mstar-harness/commands`。** `build-web` 生成器、辅助模块与测试迁入 `packages/commands/src/dashboard/`，CLI 脚本改为委托该包，不再由 commands 反向调用 CLI 脚本；清理了源码中残留的本地计划 ID 与旧 project 时代注释。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-rc.3**。

## [6.0.0-rc.2] - 2026-12-17

### Breaking

- **四层正交技能 OS 与四身份执行层级。** 新增 `mgr` 中层 Lead 负责持久多 `drt` 非交付编排，将 `orche` 重写为顶层跨会话总控，把 `pm` / `pm-iteration` 收窄到软件交付生命周期，`drt` 保持单席位叶执行。`mstar-dispatch-gates` 以单张四行身份 × 权限矩阵取代 "Shadow Orchestrator" 例外与 PM-only 补丁。
- **单一跨会话通道契约。** 将重复的 `herdr-core` / `herdr` / `omp` / `dsh` 载体手册合并为 `orche/references/channel.md`；退役 `orche-with-wish`（`wish`/`handoff` 阶段并入 `orche/references/wish-handoff.md`）；内联 `On dsh:` 补丁收回 `mstar-host`；`grill-me` 显式归类为随包辅助 skill。
- **统一验证声明。** 以 `verification_surface`（`visual` | `behavioral` | `none`）× `verification_cadence`（`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`）取代 `ui_verification_mode`、`## Evidence Surface` 与 `## Goal Checkpoints`；调度术语改名为 `Rescheduling trigger`，验证术语统一为 `Verification Checkpoint`；`mstar-e2e` 承担 `external-e2e` 方法，异步 sidecar 编排归 `mgr`。
- **纯领域方法按层规则识别。** 生命周期无关 skill 声明 `Lifecycle-independent (Layer 3 pure domain method)`；engine 加载顺序 lint 识别该标记而非硬编码四名豁免表。移除 `mstar-audit` / `mstar-e2e` 的 lead-vs-direct 权限 carve-out，skill description 总长度缩减超过 25%，`mstar-branch-worktree` / `mstar-knowledge` 细则下沉 references。`mstar-coding-behavior` 行上限仅因 Layer 3 Load Order 声明从 76 提高到 80。
- **仓库成为唯一的 collaboration scope。** 删除 `mstar project` 命令族、project 行、看板 `--project <projectId>` 选项、project 查询参数与 project 详情路由，且不提供别名。请改用仓库级 `mstar issue` 与 `mstar milestone` 命令。
- **Collaboration schema v12 采用可审计的确定性升级。** 备份并验证 collaboration 数据后，运行 `mstar store upgrade --operator <name> --harness <absolute-control-root>`。升级把 project milestone 合并为仓库级 `milestones`，最多保留一个可选的 Linear binding，删除 `issues.project_id` 与 `issue_moves.destination_project`，并在 receipt 中记录碰撞映射、重命名与归档 project 行。多个有效 binding、未终结 move、重复 sync ledger、缺失 occurrence/reference 或不安全的 remote cache 重写都会在 DDL 前拒绝，并给出具名恢复路径。
- **Linear 镜像可选，且每个仓库最多绑定一个项目。** 使用 `mstar store collaboration bind` 绑定、`mstar store collaboration show` 查看；没有 binding 时 local/mirror issue 与 milestone 仍可正常使用。已有 binding 的仓库不能改绑到另一个 remote project。remote selector 必须使用 version 2 的单个 `binding` 对象；version 1 与 `projects` 数组已退役。
- **本地研究改用 dated notes。** 使用 `{NOTES_DIR}/YYYY-MM-DD/<slug>.md`（默认 `{HARNESS_DIR}/notes/`，可通过 `.mstarc` `notes_dir` 覆盖），不再使用 `{PROJECT_DIR}/<id>/references/`。notes 仍为 Git 忽略、create-only，且不属于任何数据库、schema 或 gate 权威。
- **file-era residual register 有受支持的升级前桥梁。** 6.0.0-rc.2 不再提供 `projects/<id>/residuals.json` 的 live reader 或自动发现。仍持有这些文件的仓库必须先运行 5.x / 6.0.0-rc.1 的 `mstar store migrate` 流程再升级。rc.2 仍可用 `mstar store migrate --apply --manifest <path>` 应用已审查的 manifest。

### Added

- 在 `skills/mstar-verification/references/shared/async-sidecar.md` 新增 **async shadow-worktree 验证 sidecar 契约**，定义 Primary PM / `mgr` / Collector / 只读 Verifier 的权限边界、锁 plan 前的 `verification_cadence: async-sidecar` 与 `## Async Verification` 声明、自持 validation worktree 与证据根生命周期、四输入盲 diff 验证、Steering Memo disposition 门禁、Owner digest 以及可选只读巡逻。
- 新增 `mgr` 中层 Lead 工作负载 `skills/mgr/references/async-shadow-verification.md`（由 `skills/mgr/SKILL.md` 管理），包含新 immutable Base/CP 触发采集、完成后刷新摘要、异常退出先只读检查再恢复或报告的规则；四层切分后不再存在独立的 orchestrator 入口文件。
- 在 `mstar-artifacts/templates/plan.main.md`、`plan-quality-bar.md`、`mstar-prepare` 与 `mstar-phase-gates` 中加入 `async-sidecar` cadence 的 plan 门禁，并在 `mstar-verification`、共享证据契约、PM 路由与验收、verifier 指南及 `worktree-cleanup` 中加入指针。
- 在 verifier 与验收指南中加入 Steering Memo 的 PM disposition 拒绝门禁（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）、四输入盲 diff 包与四种返回状态，并在 `worktree-cleanup` 中增加 validation 检出生命周期行。
- 更新 `scripts/skill-budgets.manifest.json` 登记新增参考文件；Layer 0 四身份矩阵直接授权 `mgr` 派发 product-read-only Collector 与全新只读 Verifier，无需遗留例外；捕获 attempt 仍按 `cp_sha` + `attempt_id` 不可变、仅追加。

### Changed

- 将 `@deepseek-ai/dsh-*` peer 与 devDependency 通道从 `0.3.0-rc.2` 升到 `0.3.0-rc.3`，根 `package.json` 的 `@deepseek-ai/dsh-client-ui-plugin-manager` override 同步到 `0.3.0-rc.3`；cordis 迁到 rc.3 cohort 的 `~4.2.1` peer 范围，schemastery 迁到 `^3.20.1`，与 `dsh-*@0.3.0-rc.3` 的声明一致。
- `dsh-llm-fallbacks` 两处 pin（`packages/dsh` devDependency 与 CLI `mstar.dshLlmFallbacks`）保持 `0.9.0`，其已发布 peer 范围 `^0.3.0-rc.1` 接受 `0.3.0-rc.3`；更新的 `0.9.1` 已发布且同样兼容，pin 不变。
- rc.3 的 user-question 超时、working-directory/tool-registry 可选配置、Chat preset 工具收窄与 CUA 默认值均不触达本包，无需源码或测试组合适配；走廊知识页记录了 rc.3 这一跳。
- **Wish 到 `orche` 的交接指引。** `/amazing-wish` 返回报告与可复用 Wish Prompt 后，`mstar-wish`、可复用 wish prompt、`orche` 与 `/amazing-wish` 现在都给出去向指引：跨会话交给 `orche`（`handoff` 阶段：保存 lead design 并拉起/巡检独立 `pm` 或 `mgr` 会话），本会话直接实施交给 `pm`（单 plan/热修）或 `pm-iteration`（多 plan 迭代）。`orche` 的 description 也已补入 `wish` 与 `handoff` 触发语义。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-rc.2**。

## [6.0.0-rc.1] - 2026-12-16

### Breaking

- 移除 dsh 原生 `mstar_audit_validate` 工具（改用共享的 `mstar audit validate <report>` 命令，也可经折叠 `mstar_audit` action `validate` 调用）。新增 `mstar audit validate <report> [--list violations|secrets] [--offset <n>]` —— 共享的评审报告凭据校验器，覆盖 CLI、折叠的 `mstar_audit` MCP 家族（action `validate`）与命令 schema；干净报告返回零计数，发现凭据时返回 `audit.validate.secrets-found` 与有界分页及 `page.nextOffset` 取回句柄（凭据行只含 `line` 与 `type`），报告缺失/不可读时以 `audit.validate.report-missing` / `audit.validate.report-unreadable` 拒绝。
- dsh 的 audit 写意图门现经 kernel 入口消费共享校验器（凭据扫描不变），dsh 表面只保留两个边界工具（`mstar_plan_bind`、`mstar_execution_clear`）。
- 工具准入清单、规格与检查器测试已按退役记录更新 —— 不再有 `pending-retirement` 条目。
- 同步更新 `mstar-host` host-quirks 的 dsh 条目，指向共享的 `mstar audit validate <report>` 命令。

### Added

- 新增 5.x → 6.0 迁移指南（`docs/migration-6.0.md`），覆盖 GA 范围内的破坏性与行为变更：对象优先命令面、运行时与完整 MCP 工具 profile、lead/直接入口与任务包、完成范围评审与 `review_risks`、可见运行限制与 `MSTAR_RUN_CAPACITY`、dsh 审计校验迁移到 `mstar audit validate`、omp 扩展精简与 `goal-verification`，以及 Goal Contract、原型基线与盲产品评审。
- 在 `README.md`、`README_CN.md` 与 `INSTALL.md` 中新增指向迁移指南的最小配对链接。

### Changed

- 将零仪式意图内核 ADR 与模型校准维护 ADR 迁入 `docs/adr/implemented/`，并记录交付证据。
- 记录 Alpha 4/5 遥测：每成功任务中位数 41,904 与 41,863 tokens 对比历史基线 61,718，提案期的 `baseline / 10` 与 `baseline / 5` 阈值均未达到；数字 token 目标改为静态闭包/schema 收缩、零成功率/安全回退与剔除环境底噪后的开销跟踪，GitHub #1083 推迟到里程碑 `6.1`。
- 在维护 ADR 中补充宿主事件流可观测性边界：宿主暴露父子归因时要求 `childTokens`，否则显式 `null` 加原因并用 `subagentCalls`/`reviewCalls` 代理；身份或成本不可观测时不得声称固定模型或节省 token。
- `mstar dispatch validate` 现通过引擎 `decideDelegation` 校验 Assignment 声明的委托决策（`delegation_reasons`、`delegation_reason`、`delegation_isolated`、`delegation_unit`）并回传校验后的决策；未声明这些键的 Assignment 行为不变。
- Assignment front matter 新增可选 `review_risks` / `review_handoffs` 键：`mstar dispatch validate` 对 `sdd` 轮执行 review selection（`sdd` Assignment 必须声明 `review_risks`，可写 `none`），`mstar review seats` 在省略 `--risks` / `--handoffs` 时回退读取同一 front matter。
- `mstar sdd resume` 未传 `--task-review` 时按每条 progress ledger 行自身的 review clause 判定，混合 ledger 不再把已完成单元报成缺口；显式 `--task-review selected` 只保留已 review 的行，显式 `--task-review none` 只保留 `review mode: none` 的行。
- 同步更新 `mstar-roles`、`mstar-dispatch-gates` 与 `mstar-use-cli` 中关于新 dispatch 字段的引用说明。
- `mstar iteration push-check` 新增可选 `--pr <n>`：指定后扫描该 PR 每个 commit 上仍未完成的 `mstar-inspector*` check-runs，并以 `iteration.push-check.inspector-active`（逐条列出 `{sha, name, status}`）或 `iteration.push-check.pr-unreadable` 拒绝，而不是放行；未指定 `--pr` 时保持调用方布尔判定与原有 data keys 不变。
- 非终态 workflow discard 的修复指引现携带可直接运行的 `mstar workflow close --workflow <id> --reason <text>` argv，`workflow-close` 引用改为现行的 `mstar iteration next --iteration <id> …` 关闭探针。
- 同步更新 `mstar-roles`（project-manager `pr-delivery`）与 `mstar-use-cli` 中关于 `--pr` 扫描的引用说明。
- 新增产品评审评分标准（`docs/product-review-rubric.md`）（修订 `r1`，五个分别报告的维度与可观察的 0–4 锚点）和盲审评分记录（`docs/product-review-rating-record.md`）模板，仅作为文档存在：不附带评审服务、评分依赖、store 行、命令，也不作自动完成、产品方向或合并门禁。尚未记录人工评分锚点集或评审者-人工一致率，因此凡无已记录一致性的评分均报告为 `uncalibrated`。
- 更新目标驱动交付 ADR（`docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md`）状态说明：Goal Contract、原型基线、独立盲产品评审阶段及评分标准/评分记录模板已交付，人工锚点校准与固定队列采用证据仍待完成；该记录保持 `proposed`。
- 同步技能与 Assignment 模板文案至已交付的评审契约：`mstar-sdd` 的逐轮 `resume` 评审默认值、`mstar-use-cli` `review seats` 的 Assignment front-matter `review_risks`/`review_handoffs` 回退、`mstar-harness-core` 的 `host-context-window` 运行限制行，以及 canonical Assignment Template 中的可选 delegation 与评审选择键（`sdd` 必须声明 `review_risks`，可为 `none`）。
- `mstar sdd exec` 现从 `MSTAR_RUN_CAPACITY`（`{limitId, remaining, unit, measurementSource}`）读取宿主发布的剩余容量：合法值在 run context 中报告（`run.context.capacity.supported: true`），剩余量小于等于零时把该 run 归类为 `host-context-window` 下的 `capped`；未设置时保留 unsupported 披露，非法值在任何子进程启动前以 `sdd.exec.run-capacity-invalid` 拒绝。
- omp coordinator 扩展在 shell 调用上按宿主 context 用量发布 `MSTAR_RUN_CAPACITY`（无合法读数则不加前缀；`MSTAR_RUN_ORIGIN` 在 omp 上仍为 unsupported）。
- `RUN_LIMITS` 条目现声明 `observableOutcome` 与 `enforcement`（`engine` 或 `external`）；目录新增 `host-context-window`、`pr-review-tier-caps` 与 `skill-eval-unit-timeout`（只引用 owning 符号，不复制阈值），`dispatch validate` 在 `runLimits` 中投影新字段；`limitRecord` 拒绝外部强制执行的 id。
- 同步更新 `mstar-harness-core` 的 run-outcome 引用与 `mstar-host` host-quirks 的 omp 行。
- **恢复与评审契约：** `mstar sdd resume --help` 现统一说明省略 `--task-review` 时的逐行策略并与实现一致；标量 `review_risks: none` 与 `review_handoffs: none` 通过校验；同时含 `review mode: none` 与非空 `review:` 指针的进度行在省略、`selected`、`none` 三种策略下均不再计为完成，恢复检查将其列为缺口。
- **委托校验：** 显式空数组 `delegation_reasons: []` 现以 `assignment.field.delegation-reasons-empty` 拒绝并给出指定恢复方式，不再静默落入委托决策。
- **push-check 覆盖：** `iteration push-check --pr` 测试夹具现覆盖包装后的 `gh api check-runs` 响应（`{ check_runs: [...] }`），在无网络下同时验证干净扫描与活跃评审拦截两种裁定。
- **执行观测结构变更：** 仪表盘执行观测现仅发布 `{ asOf }`，不再发布 `storeId`、`epoch` 与 `revision`，不可用形态保持 `{ asOf: null, code }`；CLI 分页读取一致性比较协作身份与修订号、文档令牌、投影状态及执行不可用代码，但不比较逐页执行时间戳。
- **文档溯源：** `docs/specs/tooling/model-cohort-evidence.md` 的 Alpha 4/5 遥测现按观测来源类别记录，保留所有已记录数值与限制，不再在受跟踪文本中引用本地临时运行目录路径。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-rc.1**。

## [6.0.0-alpha.5] - 2026-12-16

### Added

- 新增可选启用的高风险**飞行中目标检查点**：plan 或迭代可在高风险转折边界声明 `## Goal Checkpoints`，由生产方运行探针并记录事实观察，PM 将干净盲包交只读 `verifier` Checkpoint Pulse 判定，按 `on-track` / `impl-drift` / `goal-or-assumption-break` / `evidence-missing` 路由恢复；未声明该节则保持原连续流程不变。
- 在 `mstar-verification` § Goal checkpoints 写入唯一权威契约，并通过精简指针接入 prepare、phase-gate、plan-quality、plan-template、routing、verifier、acceptance、SDD 与 iteration 指引；`Rescheduling checkpoint` 保持纯调度用途，并以已实施 ADR 记录采用可选启用「Pivot to Ambitious」政策的决策。
- **@mstar-harness/omp** 新增可选的 `goal-verification` 扩展：为 `verifier` agent 的 `before_subagent_spawn` 返回 `note`，说明已配置候选模型的模型族状态（不同模型族或 `cross-family unavailable`），并原样回显已配置的 `event.patterns` 作为 `model`（omp 19.6 在同时返回 `model` 时保留 `note`）；它不会选择不同模型、返回 `block`/`reason` 或覆盖原生 verifier 配置。
- 开启原生插件设置 `prepareSlow`（默认 `false`）后，顶层会话加载 `mstar-prepare` 时切换到 `@slow` 一次，并在计划 Goal Contract 被 owner 确认后恢复原模型一次；手动切换模型会取消待恢复状态，失败场景静默处理，不发送 notice、advisory 或自动续轮。
- 同步更新 omp README、host quirks 与 bundle-smoke 覆盖，匹配三扩展面。
- **重写交付快照恢复：** `mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>`（按需附带 `--expect <revision>` 与 `--operation <id>`）可恢复其已接受交付快照被验收后重写工作替换的运行中迭代，记录经证明已落地的层及 `delivery.snapshot_rewrite` 溯源信息，并让 `workflow close --outcome completed` 随后成功完成。默认的 `delivery-snapshot` 路径仍保持严格后继约束；关闭拒绝、`next[]` 与恢复提示仅在引擎证明可适用时才给出该恢复方式，而 CLI 帮助与 schema 始终公开无值的 `--accept-rewritten` 选项。

### Changed

- **Bounded lead execution 与 context-partitioned delegation 策略（#1090）：** `project-manager.md` § PM Execution Boundary 现为 stay-in-lead / must-dispatch 决策及 `DelegationDecision` 记录契约（`project-manager/dispatch-and-assignment.md`）、protected controls、PM Acceptance 的单一规则表；受影响 skill 参考文件（`mstar-dispatch-gates`、`mstar-iteration`、`mstar-sdd`、`mstar-pr-loop` 与 `project-manager/operating-contract.md`）中一刀切禁止 lead 实现的表述改为限定语境的单句交叉引用，同时保留 PM-only dispatch、anti-recursion、worktree isolation、protected controls 与 PM Acceptance。
- **@mstar-harness/omp** 在本次变更中收敛为最小双扩展面：`coordinator.js`（`mstar_coordinator` 工具及宿主会话 id / leaf 席位 shell 注入）与 `mcp-identity.js`。删除旧的 Phase-2 编排扩展（含后台 advisory / 额外轮次消息）和旧 iteration 模型 handoff 状态机（其工具、自身插件设置、notice 与 readiness 模块）；`mstar-gates.js` 与 `mcp-identity.js` 行为保持不变。
- 同步更新工具准入 manifest 与规范、gate-registry selector、插件 README、host quirks 与知识文档引用，匹配该次双扩展收敛面。
- **PR 交付 churn 防护（#1210）：** `pr-delivery.md` 现禁止未经人类 owner 明确批准关闭并重开 / 另开替代 PR，要求跨 commit 的 check-runs Push gate，定义 bot 原地恢复 3-step 协议与超过 20 分钟 STOP/Blocked 升级界限，并在首次 `gh pr create` 前加入 pre-PR local gate。
- **skill-eval review/sub-agent 调用观测（schema 4）：** `runner.ts` 导出 `AGENT_CALL_SHAPES`（在宿主 sub-agent item 形态经真实事件流验证前保持为空），按声明的宿主形态逐报告单元统计 `delegation.reviewCalls` / `subagentCalls`；未声明宿主保持 `null` 并给出原因，共享同一 item 身份的 started/completed 只计一次，usage 子成本仍为 `null`，`RUNNER_SCHEMA_VERSION` 4 拒绝旧状态与报告而非迁移或伪造零值。`compare` 增加 `reviewCalls` / `subagentCalls` 差值并汇总 delegation 计数；README 与工具规格同步记录该计量契约。
- **QC tri re-review 仅在显式 `--tri` override 下启用：** `mstar-review-qc` 与 `plan-files-and-reports` 现明确 plan QC 默认单席 `qc-specialist`（或声明的 risk lens 席位），完整三席波次仅在显式 `--tri "<owner>: <reason>"` override 时使用；targeted re-review 在当前波次报告原位更新，完整 tri 波次使用新的 `-rev2` bundle 名称。
- **可见运行限制与恢复披露（#1091）：** `mstar-harness-core/references/run-outcome.md` 现提供五 limit 事实表（owner、purpose、measurement source、observable outcome 映射与 recovery，引用 owning 符号而不复述数字阈值）及 `mstar sdd resume` unsupported/拒绝条件摘要；`mstar-host` 记录 per-host 的 run-origin/elapsed/remaining 能力与 host-session resume 状态，不宣称未验证的 runtime 接线；`mstar-sdd`、`mstar-iteration`、PM dispatch 参考与 `mstar-review-qc` 交叉指向 `capped`/`timed_out`、checkpoint/resume、继承 origin 与 unsupported 披露。为披露表上调 `host-quirks.md` 行数上限。
- **逐动作严格输入契约：** 每个 `issue.*` 动作在 CLI 帮助、`schema` 与 MCP `acceptedFields` 中只发布并接纳自身消费的字段；`plan issue-add` 与 `plan issue-close` 同样只发布消费字段。直接调用 `executeCommand` 现在会在处理函数执行前以 `unrecognized_keys` 用法诊断拒绝未声明的顶层字段。
- **已有绑定的 plan 动作叶子席位一致性：** 持有既有协调者绑定的 CLI 叶子 shell 可正常执行 `plan prepare`、`plan progress`、`plan issue-add` 与 `plan issue-close`。仅协调者可用入口（`plan run`、`plan done`、`workflow` 写入、`iteration run`、`session run`、`worktree register`）仍在任何存储写入前拒绝叶子，MCP/dsh 席位一致性保持不变。
- **工作流入口与 L1 按记录的主工作树驻留分支校验：** CLI `mstar worktree verify --entry` 与 L1 解析器通过共享的 plan frontmatter 读取器解析已记录的 plan `main_worktree_branch` 声明。`branch.base` 为 `origin/main` 且主工作树位于记录分支时可正常通过；主工作树被切换或分离时以 `worktree.main.residency-switched` 拒绝；在该解析器中声明缺失、不可读、格式错误或相互冲突时分别以 `worktree.main.declaration-{missing,unreadable,malformed,conflicting}` 拒绝。独立 plan 在该解析器中也必须声明该字段，`--main-branch` 仍仅覆盖 L1，交付工作树检查保持不变。SDD（`packages/engine/src/domains/workflow/sdd.ts:1168`）与 dsh gate（`packages/dsh/src/gates/dispatch-worktree.ts:202-205`）在此变更之外仍保留现有的 `branch.base` 回退。同时覆盖重复项 I-001509。

### Fixed

- **`pr.review.post` 在提交前拒绝已移动的 PR head：** 发布计划形成后、任何 receipt 写入前，命令会第二次解析 PR head。若 head 已越过计划中的 commit，则以 `pr.review.post.head-advanced`（details 为 `pr`、`inspHead`、`currentHead`）拒绝并给出指向当前 head 的恢复命令；不发送 POST、不留下 pending receipt，因此按当前 head 重跑可干净发布。422 折叠重试仍重新发布已校验的 head，不做二次解析；replay-head、未知结果与防重复行为保持不变（I-001471）。
- **审计出的失败边界补充并发证明：** 新增确定性测试覆盖双协调者 + leaf 的绑定竞争（仅一个 owner，败者 `execution.stale-token`，leaf `coordination.leaf-seat`，仅一条 session 行与一条 operation receipt）、两个并发终态 discard（仅一次删除与一条 receipt，败者 `workflow.discard-unknown`）以及两个并发 `review prepare` 命中同一目标路径（仅一个 worktree，败者 `prreview.setup.worktree-add-failed`，无孤儿 worktree）。
- **移除 workflow 命令构建器中不可达的 `workflow.cleanup.discard` 需求元数据；** 已发布的 `workflow cleanup` 定义、输入 schema、帮助与 `workflow.cleanup-*` 拒绝码保持不变（I-001465）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-alpha.5**。

## [6.0.0-alpha.4] - 2026-12-15

### Added

- 新增**全表面可执行 `next[]` 导航**：所有 live 命令的 `ok` 与 `refused` 结果现在都会发布由状态推导的后续 argv，或给出不虚构 argv 的终态拒绝原因。
- 新增 **lazy CLI 一致性**：懒加载的 CLI 命令族与规范目录应用同一套分类导航策略，并保留生产者自有的 `next[]`。
- 新增**由状态推导的拒绝恢复**：缺少生产者导航的 refused 结果通过恢复注册表根据实际 code 与 details 推导可执行 argv，不再使用静态默认值。
- 新增**fixture 验证的终态原因**：结构上不可达的结果会记录具体的源码观察，并和已执行的后续命令一起在全表面 fixture 矩阵中验证。
- 新增 **MCP 工具档位**选择：`mstar mcp --profile <runtime|full>`。默认 `runtime` 连接发布叶子与协调单元实际调用的执行面，包含 `status.validate` 与 `lint`；`full` 追加十条维护类命令（`status.findings-cleanup`、`status.tech-debt`、`planboard.check`、`issue-sync.*`、`design-md.validate`、`skill.lint`、`roles.validate`、`plugin.validate`）。仍被发布的工具里被隐藏的 action 会以 `<id>.profile-hidden` 拒绝，并给出重连恢复方式；整族都被隐藏的工具不再发布，可用 `mstar schema --family <family>` 发现。
- 未写 `--profile` 的宿主启动配置继承默认档位，随包仓库的宿主配置无需修改。OpenCode 插件的 `config` 钩子在刷新固定的 CLI 版本时会保留操作者追加的参数（`--profile full`、`--profile=full`），与 CLI 安装器的 `pinServer` 规则一致。
- `store.*` 在两个档位下都仅限 CLI；宿主自带的原生工具不受该参数影响。
- 新增 **`orche-with-wish`** skill —— 一个按需加载、单席位的 skill，没有自己的斜杠命令。尚无 Wish Prompt 时运行 Wish 方法并返回报告与可复用 Wish Prompt；已有 Wish Prompt 时把主推设计落盘为项目参考，并通过 `orche` 与 `herdr-core` 把 Wish Prompt 交给 PM agent 会话。只有调用、Wish Prompt 与会话都未指明 HC Agent 时才询问；项目目录、cwd、会话名与通道优先从工作区发现。
- 该 skill 位于 **`skills/orche-with-wish/`**（`wish` / `handoff` token 分别打开 `references/wish.md` 与 `references/handoff.md`），并保留 handoff 的 `dry-run` 无写入预览；它不是 task pack，也不是命令。
- 新增**结构化拒绝恢复注册表与可执行矩阵**。生命周期和非生命周期前置条件现在发布合法 argv 或类型化恢复动作；CI 执行每个已登记的 code/context 行，并拒绝未驱动、仅散文或语法非法的恢复。
- 新增**可执行的操作风险门禁注册表**。每个 elevated 命令都声明真实守卫与恢复注册；CI 校验实时目录、授权边界和离线恢复证明。普通读取保持无仪式。
- 新增**拒绝恢复**与**命令风险分级**两篇架构规格，覆盖可区分产生上下文、原因标记、类型化终态动作、生成式恢复矩阵、三级操作风险、dashboard 服务分类及门禁注册表校验义务。
- 更新智能体导航文档，补充全表面结果分类并链接两篇新规格；修订拟议中的零仪式 ADR，将全表面 `next[]` 导航与风险门禁注册表记为已交付切片，同时保留剩余任务包、host 配置、GitHub 适配器与 token 目标为未完成状态。

### Changed

- 新增显式的 **`prose` direct request kind**：`mstar roles direct --request-kind prose` 以 `prose` 能力事实绑定 `writing-specialist`。
- 为 `code-reviewer` 新增 **`mstar-prose`** 的按需任务能力，仅在 `prose` 事实上加载；审计与评审轮次未请求 prose 时不会加载。
- 在角色 hub 与 audit 参考中记录 prose 入口；精简 `mstar-prose` 重复的席位列表、workflow/evidence 重叠，并合并 review/ADR 规则条目。
- 用单个 `pm-iteration` skill 入口取代三个迭代主导斜杠命令 `/iteration-start`、`/iteration-drive` 与 `/iteration-loop`，这些命令退役且没有别名；安装时会清理托管遗留链接。主导入口现在恰好是两个 skill：处理单个 plan 或 hotfix 的 `pm`，以及处理迭代的 `pm-iteration`。`pm-iteration` 按状态与意图路由 —— 恢复已锁定的活跃迭代；仅在显式选择自主模式或给出 `scale`（`S`/`M`/`L`/`XL`，默认 `M`）时运行自主 Phase 1；否则运行交互式 Phase 1，锁定后由用户选择继续或停止。`pm` 停在迭代范围并指向 `pm-iteration`。八个直接的 `amazing-*` / `codebase-*` 命令不变。
- lint 包与评估夹具中的升级 token 改为 `pm-iteration`，omp model-handoff 武装匹配 `/skill:pm-iteration`；路由与 skill-eval 夹具、根文档、架构规格和包 README 均已改为两个入口的模型。
- 将维护用路由评估 skill 重命名为 `.agents/skills/skills-routing-eval/`，并以精简的三入口卡片取代 23 KB 手册，覆盖 lead（`pm` + `pm-iteration`）、direct（`drt` + `/amazing-*`/`/codebase-*` packs）与 coordination（`orche`）路由、场景集评分、`scripts/skill-eval` 分工以及验证/退出条件。
- 将 `assets/routing-evals.json` 精简为对齐 lead/direct/coordination 入口的 30 条模式感知场景（含 `pm-iteration` 模式路由）；QC 默认单席 `qc-specialist`，三审仅在显式 `--tri` override 时出现。
- 同步更新 `AGENTS.md`、`.markdownlint-cli2.jsonc`、`scripts/drift-lint.ts`、`scripts/drift-lint.test.ts` 与 `scripts/skill-eval/README.md` 中的硬路径引用。
- 将 `/codebase-comment-cleanup`、`/codebase-arch-governance`、`/codebase-skills-improve` 迁移为有界命令行式任务包：每个路由改为声明 Mode/View/Authority/Escalation 加一行 `Closure:`，每张卡片保留其可写门禁——`dry-run` 不写任何内容、AC 列表先于首次编辑发布，issue 捕获、生命周期行、plan 文件与合并留在包外。
- 新增三个按 token 触发的细节引用 `references/direct/comment-cleanup.md`（`classify`）、`architecture-governance.md`（`batch`）与 `agent-text-ablation.md`（`method`），各小于 4,096 字节，并登记到 skill 预算清单。
- 收口 entry inventory：每个 direct 行现在都是有界包，`drt` 登记为唯一的 `tracked exception`，其闭包在运行时由 `mstar-roles/references/capability-declarations.json` 选取；已退休的 `drt` Closure 值现在产生 `taskpack.inventory.untracked` 发现，而不再是过渡行。

### Fixed

- 维护用 routing-eval 的引用从已移除的 `.cursor/` 目录改指向 `.agents/skills/skills-routing-eval/`：skill 元数据、仓库指引、markdownlint glob、drift-lint retired-stage 扫描与 skill-eval 文档同步新位置；删除过期的 `.cursor/LOCAL-VALIDATION.md` version-pin 基线行。
- 新增**守卫反事实与清理安全覆盖**：受控守卫声明其证明的事实，自比较和绝对洁净度退化形态可被 lint 检测；交付验证清理改用路径级基线和独立有界预算，继续保护外部改动与新产生的不可达提交。
- 新增 **`mstar workflow status --close-check`** 只读合并后关闭检查，保留全部 `PHASE6_*` 违规事实并发布合法恢复步骤。关闭流程文档改用已发布命令；已退役的 `iteration gate` 与 `iteration next --phase 6 --workflow` 仍返回用法拒绝。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-alpha.4**。

## [6.0.0-alpha.3] - 2026-12-14

### Added

- 提交本仓库自己生成的 **`corpus-discovery` seed**：在 `da395f99` 的临时 detached clone 中运行 `mstar harness init`，只把生成的 `.agents/skills/corpus-discovery/SKILL.md` 复制回来，仓库因此自己践行它发布的读侧检索契约。该 seed 作为普通 Git 文件跟踪、位于 `.mstar/` 之外，且 `writeIfAbsent` 保证后续 scaffold 不会覆盖它。
- 新增**不依赖插件的 `corpus-discovery` 检索技能**：scaffold 现在通过 `writeIfAbsent` 在仓库主 worktree 根写入 `.agents/skills/corpus-discovery/SKILL.md`，因此没有安装 Morning Star 的仓库也能让编码 agent 用纯文件与 Git 读取定位并应用其 knowledge、specs、ADR 与 `CONCEPTS.md` 内容。正文为静态文本、识别 `.mstarc`、限制在 40–60 行且小于 2.5 KB，并且只做检索——不依赖 CLI、store 或插件，也不复制任何书写 schema 或模板。
- 在 `docs/specs/architecture/document-corpus.md` 记录该 seeded 读侧契约、非书写边界与证据有界的宿主支持；`mstar-knowledge` Capture 的 Discoverability 步骤把 seeded 技能视为额外的免插件可读路径——仅当活跃宿主已观察到项目 `.agents/skills` 加载时才满足，否则仍在用户同意下提议最小 root 指令指针。
- 在 `store-authority.md` 敲定**按 workflow 的 coordinator 席位**：`execution_sessions` 按 `workflow_id` 独占，`bindExecutionSession` 以信封码 `execution.session-unavailable` 拒绝并把记录的席位原因放在 `details.recoveryFacts`（有记录持有者时同时给出其身份与 epoch），不需要席位的活走 `direct` 模式（`mstar roles direct --role <role-id>`）。同时写明实际 SQLite 并发契约（按调用方 `busy_timeout`、WAL 前代际检查、WAL/`synchronous=FULL`/`foreign_keys=ON`、`BEGIN IMMEDIATE`），并记录 `mstar worktree verify --control-clean` 是忽略 `.mstar/**` 与 linked checkout 改动的仓库级 main-worktree 判定。
- 在 `mstar-host/references/host-quirks.md` 与 `docs/specs/architecture/overview.md` 的宿主层中记录**各宿主 headless 面与其断言命令**（`omp`、`opencode`、`codex`）：不存在单独的 headless 入口路径，会话用 `mstar doctor --target <host>`、`mstar host skill-root --host <host> --skill <name>` 与 `mstar roles direct --role <id> --host <host>` 断言已安装的面，print-mode 实际加载明确标注为未验证。
- 在 `mstar-dispatch-gates` 发布 **leaf 可执行命令契约**：无 coordinator 席位的 leaf 可执行全集减去 `isSeatDefinition` 集，因此 `workflow-note.append` 刻意 CLI 放行、MCP/dsh 拒绝；该契约由命令语料测试钉住，新增 coordinator 动词不会悄悄进入 leaf 可达集。
- omp 插件 doctor 的 `SKILL_SMOKE` 对齐已发布的 `drt` 入口技能；受治理文档（`packages/omp/README.md`、`skills/mstar-host/references/host-quirks.md`、`INSTALL.md`）中的标量宿主版本改为指向对应 `package.json` manifest 的引用。
- 为三个受治理的书面文档面新增**版本钉住规则** `lint.specs.version-pin`、`lint.adr.version-pin` 与 `lint.markdown.version-pin`：叙述性文档应指向持有该版本的 manifest（`package.json#engines`、`rust-toolchain.toml` / `Cargo.toml#rust-version`、`go.mod`、`pyproject.toml`），而不是复制精确版本、caret/tilde 区间、发布线、已解析补丁版本或工具链下限。仅归档 ADR 历史（`archived-adr`）与带 `version-pin-exempt: observed-environment` 标记的文档豁免，且两者都以提示形式上报而非静默丢弃。四类上下文刻意排除——`§`/条款引用、标准自身编号（`WCAG`、`RFC`、`ISO`）、手工编号标题的首个编号、以及文档自身的 `version` 字段——精度来自上下文识别而非放宽基线。规则复用既有 ADR、specs、Markdown 单遍扫描，不新增第二遍遍历。
- 新增显式遗留迁移集 `scripts/version-pin-baseline.json`：每条既有声明一行 `{ file, line, claim, category }`，按仓库相对文件、声明文本与类别匹配。行号只记录不作身份，因此句子移位仍保留状态，而声明改动即视为新增；同一文档重复自身已记录的声明文本会被放行，这是不以行号作身份的既定代价。lint 把这些行报为 `version-pin-migration` 提示并放行，集合之外的声明仍失败。迁移一条声明就在同一次变更里删掉对应行，因此集合只会收缩——绝不静默赦免。
- 在 CI 中接入**纯文档语料 lint** 步骤，通过 workspace CLI 运行 `adr`、`specs` 与 `markdown`（不使用已发布的 npm 版本，也不新增 Rust 或产物构建）。`markdown` 分支只接受一个目录，因此 CI 分别运行 `docs`、`skills` 与 `packages`；根目录单文件（`README.md`、`INSTALL.md`、`AGENTS.md`、`DESIGN.md`）不在门禁内，其基线行作为有据可查的审计快照。并在 `mstar-doc-corpus`、`mstar-use-cli/references/checks-and-lints.md`、`docs/specs/architecture/document-corpus.md` 与 `docs/reusable-lint-workflow.md` 中记录规则码、豁免类别与迁移姿态（含消费方 `checks: adr,specs,markdown` 用法）。

### Changed

- 在 `skills/mstar-branch-worktree/references/worktree-cleanup.md` 记录**检出生命周期**：source、review、final-tree、fix、propagation、delivery、close 七类检出的创建者/记录归属/阶段触发/存活期/恢复口径清单，并把 K/P/R 职责映射写清为映射，而不是新的分支前缀。
- 同一 reference 记录**公开调用与其边界**——`mstar worktree register` 的记录/reactivate/释放、`mstar plan prepare --protect-worktree-path` / `--unprotect-worktree-path`、`mstar worktree cleanup`——连同正常循环检查点、撤回/恢复顺序、recorded-checkout 保留规则 4 及其机器码，以及操作者必知的五条限制。把不存在的 `cleanup.refuse.facts-changed` 引用替换为实际发布的 `worktree.cleanup.refused` 过期租约拒绝，并让 `mstar-iteration`、`mstar-branch-worktree` 的 call site 指回这个唯一正文。
- 将 `@deepseek-ai/dsh-*` peer 与 devDependency 通道从 `0.3.0-rc.1` 升到 `0.3.0-rc.2`，根 `package.json` 的 `@deepseek-ai/dsh-client-ui-plugin-manager` override 同步到 `0.3.0-rc.2`；cordis（`~4.2.0`）与 schemastery（`^3.20.0`）本次不变。
- `dsh-llm-fallbacks` 两处 pin（`packages/dsh` devDependency 与 CLI `mstar.dshLlmFallbacks`）保持 `0.9.0`，其已发布 peer 范围 `^0.3.0-rc.1` 接受 `0.3.0-rc.2`。
- rc.2 的 CUA bundle 退役、新增 `cua-mcp` profile 与 `agent-loop.agents` 放宽均不触达本包，无需源码或测试组合适配。

### Fixed

- 按已记录的逐表清单执行 discard：workflow cleanup/discard 现在同时删除 workflow 键下的 `dsh_ledger_events`、`dsh_accepted_identities`、`dsh_scan_bounds` 主机态行以及 `projection_plans`/`projection_leases` 读投影，并且只删 `prepared` 状态的 `execution_collaboration_intents` 行——`confirmed`/`declined` 行保留为跨授权重放历史，已在 `store-authority.md` 写明。
- 记录终态交付修复为何不需要激活证明：该修复不结束任何生命周期，在这里写 `ActivationAttestation` 会把空停机列表当成真的停过；来源由操作回执、coordinator 身份与正的头版本 CAS 共同构成，单元测试断言不解析任何证明路径。
- 把 `workflow.resume`/`workflow.cleanup`/`workflow.evidence` 中复述帮助文案的断言换成 flag 与 schema 行为断言，close 套件不再钉住面向用户的措辞。
- 被清理会话的证明 `host` 改为从调用方自身身份来源推导，历史行记录 `unknown`，不再硬编码 `local`。
- `discarded.receipts` 改为取清理删除本身的影响行数，去掉对无索引 `execution_operations` 的一次多余删除前 `count(*)` 扫描。
- 对已进入终态、但仍留有 ACTIVE `execution_registry` 行的 header，`workflow.discard-not-terminal` 拒绝现在给出「重放该终态自身的 close」作为可执行的下一步；非终态 header 仍指向生命周期 close。
- `mstar workflow cleanup --reason` 对纯空白值按用法错误处理（exit 2，`command.invalid-input`），真实理由仍正常通过。
- 单个无法读取的语料文档不再让 dashboard 的 workflow 与 iteration 视图整体拒绝：发现阶段把失败隔离到该文档自身，iteration 列表照常返回其余条目，只有指向该文档的详情页报告 `store.read-corpus-unavailable`。workflow 列表由投影支撑，因此继续返回其保留的 `stale` 代际——从未发布过时则返回不带行的 `unavailable`——而不是拒绝。`overview` 与 `runtime` 仍然完全不读取文档，`documentToken` 覆盖存活文档并包含每处隔离失败的一条指纹。

### Removed

- 删除 `packages/ui` 测试树中 `--noUnusedLocals --noUnusedParameters` 仍报告的死绑定：`src/screens/landing.test.tsx` 与 `src/view-model/screens.test.ts` 中从未读取的 `iteration` fixture 辅助函数（连同其 `IterationDTO` 导入），以及 `primitives.test.tsx` 视口配色规则中未使用的逐组件循环变量——该规则现在对唯一一张生成的组件样式表断言一次。未改任何生产代码、公开导出或原有覆盖行为。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-alpha.3**。

## [6.0.0-alpha.2] - 2026-12-14

### Breaking

- **托管执行现在要求可达的 engine。** engine 缺失归档 skill `mstar-engine-legacy` 已删除，同时移除其按名豁免加载、以对话追踪代替执行的回退路径，以及手工 `.mstarc` 路径解析。两种缺失按此顺序保持区分：没有可达 engine 的主机完全没有托管执行路径，因此先让它可达 —— host hook 内的 engine import 满足托管可用性但本身不带 CLI，所以引导还需要一种可执行启动形式：已安装的 `mstar-harness`、`npx @mstar-harness/cli`，或 `node node_modules/@mstar-harness/cli/dist/mstar-harness.js`，且不要求全局安装 —— 然后才运行引导梯子（`mstar harness init`、`mstar store init`，存在历史输入时改用 `store init --discard-legacy` 或已评审的 register 迁移），因为在此期间没有任何 check 能运行并抛出拒绝；已经具备可达 engine 但没有 ACTIVE store 的主机则由 `store.not-initialized` 拒绝，其恢复路径就是同一个梯子。持久化数据迁移、协作车道的 `store upgrade` 与 5.0 运行手册保持不变。
- **重要的 engine 导出移除。** `LEGACY_ARCHIVE_SKILL`、`mergeLegacyArchiveReferences` 与 `collectLegacyArchiveReferenceTexts` 随其支撑的按名加载豁免及该豁免所服务的归档 lint 规则一并从 `@mstar-harness/engine/lint` 在本次发布中移除，陈旧的导入会在构建期失败，而不会读到已删除的 skill。
- **策略被正式取代。** 2026-11-10 skill 语料勘误中把归档保留为仅入站边界的条目，由 `docs/adr/implemented/architecture/2026-12-14-engine-required-legacy-retirement.md` 取代；勘误记录、归档 ADR 与已组装 changelog 字节不变。ablation 清单与路由 fixture 改为断言 engine-required 契约，且不主张任何实测 token 节省。
- **产品能力并入 Project Manager。** `project-manager` 直接负责 PRD、用户故事、优先级、用户/市场调研综合与 DESIGN.md 设计意图输入；产品与市场调研移出必须委派清单，`architect` 规范文档仍需委派。Phase 1 编辑链变为可选 `architect` 轮次加最后必经的 `writing-specialist` 轮次。
- **移除 `product-manager` 角色。** 其注册、生成的能力行、四套宿主 shell、CLI `ALL_ROLES`/strategic 组成员、Codex 适配器名字、OMP specialist 条目与预算行一并删除；规范角色清单为一个 lead 加十三个 leaf 角色。`verifier` 仍保留独立只读挑战。
- **`/amazing-wish` 改为 View `none`。** 它作为无角色的独立只读 task pack 解析，`entry-contract.md` 明确 `View: none` 同时覆盖此类 pack 与协调入口。
- **识别得到的已安装 shell 安全退役。** Codex 与 Agy 安装器只在既有备份步骤之后删除可识别的旧 `product-manager` shell；被定制、外来、符号链接或其他无法确定的文件予以保留并报告可用的手工恢复方式，不改动全局配置。

### Added

- **新增显式的选择器观测撤回。** 已记录 `collaboration-selector-observation.json` 的检出，在规范 origin 不再发布 `refs/heads/mstar-collaboration-authority` 之后会一直以 `collaboration.stale-binding` 拒绝，此前没有受支持的退出方式。现在 CLI 专用的 `mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>` 可以清除它：实时查询必须证明 origin 可达且该 ref 不存在，观测必须属于本仓库，且只创建不覆盖的回执在第一次删除之前先行发布，因此证据比它所述的文件更长久。选择器仍在发布、origin 不可达、观测属于其他仓库、绑定格式损坏、缓存仍存在未结算的 outbox 意图，都会以 `collaboration.withdrawal-refused` 拒绝且不删除任何东西；v3 远程绑定只在该缓存被证明零未结算意图后退役，v2 绑定则保留。
- **模式与观测覆盖的措辞已与代码一致。** 协作权威规范与边界知识现已说明：与已发布选择器比较的是**解析后的模式**（声明值或 `local` 默认值），并且第一次探测之后的确认失败仍会记录它看到的 commit。
- 新增 `mstar-verification`，分离证据采集与独立评判，提供浏览器、桌面、终端验证实践及可选分项打分。
- 现有执行角色和 verifier 已接入新方法；旧视觉评判引用与内嵌采集手册已退役，计划采集、E2E 授权和 PM 验收门禁仍归原所有者。

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.6.0（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.6.0，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.6.0。无需适配层改动。19.6.0 移除了 `read` 工具的 `rev` 参数；本包未使用该参数。

### Removed

- **从 `@mstar-harness/engine/workflow` 移除无调用方的 v1 执行导入器。** 6.0.0 起 `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / 重复与 compass 拒绝相关导出连同其 `migrate.ts` 模块、测试与 `migrate-real` fixture 树一并删除；执行状态从不被导入，因此没有任何路径依赖它们。legacy 执行输入（`status.json` 与 workflow 快照）通过 `mstar store init --discard-legacy` 退役，register 数据走 `mstar store migrate`、`mstar store activate` 与 `mstar store retire`。`mstar store upgrade` 不是执行面：它推进已准入的较旧 collaboration 车道的 schema 阶梯，在该 scope 尚未发布车道时发布车道，且从不导入或升级执行状态。`NOTES_LEDGER_FILE` 迁入其唯一消费方 `execution-ledgers.ts`，仍从同一包路径导出。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-alpha.2**。

## [6.0.0-alpha.1] - 2026-12-13

### Added

- 明确 PM 验收中的盲测产品核查路径：中立的三个输入包（已确认 Goal Contract 及版本、适用原型版本或 `N/A`、逐条准则证据并显式标注 `missing`）、单独记录的审查者资格，以及对不可用、受污染或截断证据的披露。自我评估或操作者反馈不能替代该证据，盲审本身也不新增、移除或改变 QC 席位。
- 新增按需触发的 `mstar-feedback` skill：针对一个已完成、失败或中断的任务请求反馈，得到逐条标注已观测、推导或未观测的脱敏 Markdown 预览，并可按需保存为新的本地文件。该 skill 不预加载、不在后台采集、也不发布任何内容。

### Changed

- **PM 验收的持久摘要**：主 plan 的 `## PM Acceptance Summary` 现在记录逐目标/准则的来源链（`目标条目 → AC → 任务 → 证据记录`），包括声明的证据类型、结果、适用修订与覆盖/缺口；争议结论仍绑定原始修订；独立审查覆盖连同原因记录——`missing`、`truncated`、无人工评分的 `abstained` 与 `cross-family-unavailable`（审查者限制记为 `cross-family: unavailable`）属于未解决，同一证据上存在人工评分则记为 `human-rated` 并引用该评分，视为已覆盖；证据为 `missing` 的准则仍然未达成。复用证据保留其来源与同一验收决定；这些状态的语义、对准则的后果与恢复仍归 `mstar-roles/references/project-manager/acceptance.md` § Coverage and stopping 所有。

### Fixed

- 修正 6.0.0-alpha.0 归档 model-cohort-evidence 记录的相对链接，使其从归档目录正确指向 `docs/specs/tooling/model-cohort-evidence.md`，消除 Guard 8 的 markdown 链接诊断。

### Removed

- 删除 engine、judgment、omp、opencode 包测试中未使用的绑定（由 `--noUnusedLocals --noUnusedParameters` 类型检查发现）：engine 十一个测试文件中的失效 import 与解构槽位，零调用的 `localLauncher`、`scratchDir`、`coordinationOf`/`operation` helper，以及未使用的 `models` 绑定（保留 `createExtensionModelQuery` 调用）；另删除 `scripts/lint-engine-deps.ts` 中未使用的 `dirname` 导入。其余调用点保持不变，属纯删除，测试行为与期望不变。
- 删除 hooks 入口与 OpenCode V2 测试中未使用的声明（由 `tsc --noUnusedLocals --noUnusedParameters` 发现）：`hooks/src/mstar-write-gate.ts` 从未使用的 `resolveHarnessDir` 导入、`hooks/src/store-cutover.test.ts` 中失效的 `ENFORCEMENT_LINE` 常量、`assets.test.ts` 中未使用的 `PermissionRule`/`ProjectedAgent` 类型导入、`gates/dispatch-gate.test.ts` 中零调用的 `dispatchBefore` 导入，以及 `entry.test.ts` 中被后者覆盖的重复 `session`/`tool` stub（运行时本就以后者为准）。纯删除，hook 行为、测试行为与期望均不变。
- 删除 release 与 lint 脚本中未使用的声明（由 `tsc --noUnusedLocals --noUnusedParameters` 发现）：`reachableHelpers` 从未读取的 `sf` 参数与 `values` 未使用的 `scope` 参数（调用点已同步）、失效的 `recoveryText` helper、未使用的 `DEFAULT_VERSION_PATH`/`canonicalJson`/`relative`/`TurnMetrics` 导入、过期的 `GROUPED_FINAL` 与 `REFUSAL` 常量，以及 skill-eval runner 测试中未使用的 `manifest` 解构。纯删除，脚本输出、测试行为与期望均不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-alpha.1**。

## [6.0.0-alpha.0] - 2026-12-13

### Breaking

- **计划准入要求已确认的原型 revision：** `visual-e2e` 或 `unit-lint` 的 plan、以及任何以 `screenshot/video` 判定 criterion 的 plan，现须声明 `prototype_revision` 与 `prototype_confirmation: owner-confirmed`；每条视觉 criterion 写明该 revision，非视觉 criterion 保持 `N/A`；plan 在任何模式下（包括 `N/A`）声明 `prototype_revision` 时，同样须声明 `prototype_confirmation: owner-confirmed`。缺少声明或确认、criterion 写错 revision、或非视觉 criterion 写了 revision 均拒绝锁 plan；原型确认只批准设计基线，不构成实现或合并授权。
- **双基线证据记录：** task report 的 `Scenario:` 块现须包含 `Criterion`、`Contract revision`、`Prototype revision`、`Contract result` 与 `Prototype result`，两个结果只能取 `match | mismatch | missing`，`Artifact: missing` 时两个结果都写 `missing`。只有在传入 plan 时（`mstar lint <report> --type report --plan <plan-file> --profile mstar`），report lint 才把块内 revision 与 plan 声明的 `goal_contract_revision`、`prototype_revision` 对比，写出双方取值并拒绝过期记录；仅对 `visual-e2e` 的 plan，plan 未声明 `prototype_revision`、或声明的 `prototype_revision` 未经 owner 确认时直接拒绝该块，不再跳过该对比；`unit-lint` 或 `N/A` 的 plan 传入 `--plan` 时不对 `Scenario:` 块提出记录要求，因为这类 plan 可带原型设计基线却从不取证；不给 `--plan` 时只校验结构。块内标签大小写不敏感（`scenario:`、`contract revision:` 等），并按常量拼写归一并存储，因此大小写不同的重复字段仍算同一字段；显式传入空的 `--plan` 属用法拒绝，写明须给非空 plan 路径与 `--type report`，而不是静默退回只校验结构；HTML 注释不构成记录，既不能补全、重复或开启记录，其出现在围栏代码块内时也只是示例文本；围栏代码块不构成记录，也不会遮蔽其后的可见记录；缩进示例仅在段落起始处才是代码，作为段落续行或列表项时属于正文，其中的字段行会被读取。
- **原型 revision 成为验收基线：** ADR criterion 15 的两处 iteration 引用与 PM 验收流程现要求最终视觉与行为证据同时对照已确认的原型 revision 和 Goal Contract。只匹配一方即为验收 finding；原型后续变更只把该对照的结果重置为 `missing`，不影响 criterion；人工评分不能替代具名结果。
- plan 模板与全部共享 plan renderer（engine、CLI、dsh、omp 测试支持）都带上这两个原型声明：视觉或行为 fixture 自动产出，其他 fixture 仅在显式要求时产出；模板的取证清单要求每个 scenario 记录五个双基线字段。
- **评测用例显式选择**：`executeManifest` 新增可选 `caseIds`，将一次运行收窄到所选 `split` 内的指定用例。省略时保持整 split 选择；提供时归一化为有序身份，写入调度状态、发布为 `report.request.caseIds`，并进入比对身份。
- 空选择、未知用例、重复用例或跨 split 选择在 spawn 与状态写入前以 exit 2 拒绝；续跑时选择不一致会被拒绝，不会在同一运行目录混入两份证据。
- **既有运行目录与报告不再可用**：调度状态/报告 schema 升为 `RUNNER_SCHEMA_VERSION` 3，schema 2 的 `scheduler/state.json` 或 `report.json` 会带版本与恢复方式（新建运行目录）被拒绝，不做迁移。

### Added

- `INSTALL.md` 新增 **5.x → 6.x 命令对照**（`#upgrading-from-5x`）：每个退役 id 旁列出当前形态——`harness init`、`harness paths`（`--check`）、`plan status|done|run`、`session run`、workflow 注册改由 `plan run` / `iteration run` 承担、`iteration run|next|push-check`、`review *` 配 `pr review post`、`audit report` / `audit scan <kind>`、`worktree verify`；并给出升级前规则（先用 5.x CLI 完成在途工作、停会话、为 control store 自备恢复副本）与升级后的只读检查。两份根 README 都指向该节。
- 面向用户的文档移除退役命令 id：`INSTALL.md`、`packages/opencode/README.md` 与 `packages/dsh` 中英 README 现指 `harness init`（而非 `harness scaffold`）与 `mstar harness paths`（而非 `path resolve` / `path.resolve`）、原生 `mstar_plan_bind` 工具（而非 `plan bind`）、`mstar audit report` 与 `report` / `scan` 家族动作（而非 `audit scaffold`）、`plan status` / `plan done` / `workflow status`（而非 `plan show` / `plan complete` / `mstar status` / `roadmap show`）以及 `plan run` / `iteration run`（而非 `workflow register` / `workflow phase` / `iteration register`）。dsh 配对哈希已重新记录。
- **计划准入的 Goal Contract**：plan 模板与 Prepare 门禁现要求正文一个 `## Goal Contract` 覆盖六个必需部分（Goal、Target users、Expected behavior change、Non-goals、Success signals、Assumptions），其中五个由 owner 确认，并在 front matter 声明 `goal_contract_revision`、`goal_contract_confirmed_revision`、`goal_contract_confirmation` 与 `goal_contract_confirmed_at`；契约不完整或过期即拒绝锁 plan。
- 各共享 plan renderer（engine、CLI、dsh、omp 测试支持）默认产出完整且 owner 已确认的契约，fixture 仍可显式替换或移除。
- Goal Contract 的每个部分忽略四空格或制表符缩进的代码：缩进示例不算满足，可见契约旁的缩进副本不构成重复章节，缩进列表文本仍可填充该部分。
- `iteration run` 的裸 compass 选择器对应两个候选：harness 相对条目与规范的 `iterations/<id>/delivery-compass.md`。两个候选都可读时以歧义拒绝；只有根级文件可读时选中它；仅当根级条目不是可读文件时才选中规范 compass。不可读候选仍拒绝，而不会重放注册 receipt。
- **plan 模板中的 criterion 与任务溯源**：plan 模板新增六列 `## Acceptance Criteria` 表格（`ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition`）及一条合成示例行，并在每个 task 块中加入 `Satisfies:` 槽位；plan 因此写明每条 criterion 对应的已确认契约 revision、goal item，以及每个 task 满足哪些 criterion。
- plan quality bar 与 Prepare 门禁同步记录该溯源：每条 criterion 重复 plan 的契约 revision、至少关联一个已枚举的 goal item 且只声明一个 evidence type（`test`、`trace`、`screenshot/video`、`manual checklist`）；未溯源的 criterion、无 criterion 覆盖的 goal item、非法 evidence type 或缺少 `Satisfies` 的 task 均拒绝锁 plan。
- 各共享 plan renderer（engine、CLI、dsh、omp 测试支持）默认产出带溯源的表格与 goal item，使注册与准入测试覆盖真实形态。
- **目标驱动交付的 proposed ADR**：`docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md` 定义以目标为契约、以原型为基线、独立盲评的交付方式：冻结的 Goal Contract、从目标到证据的追溯链、已确认原型作为验收基线，以及为 PM Acceptance 提供参考的跨模型家族盲评。该记录仅是决策，运行时行为没有变化。
- **新增 Prototyper 角色，负责体验探索。** 它尝试多种用户旅程、构建一次性原型并提取设计系统与测试输入，然后把结果交给实现，而不编写生产代码。用 `mstar roles direct --request-kind prototype` 选择。
- **新增只读 Verifier 角色，负责目标判断。** 它独立质疑原型、实现和证据是否满足用户初衷，覆盖目标契合度、原型保真度和证据充分性，但不接管 PM 验收、QC、代码评审或测试执行。派发时以 `edit`、`bash` 与嵌套 `task` 均拒绝的权限注册，伪装成可写角色的派发会被拒绝；用 `mstar roles direct --request-kind goal-verification` 选择，OpenCode V2 通过文档化的「资源到效果」权限映射投影同一组拒绝。
- **路由、能力声明与各宿主 agent 外壳同步覆盖两个角色。** PM 把体验探索与设计交接和实现分开路由并保留验收权；角色能力包、宿主 agent 外壳（`agents/`、`agy/`、`codex/`）、CLI 适配器与 routing-eval 语料都列出这两个角色。
- **ACTIVE 迭代可核对追加已评审的 plan 行。** 对已注册 compass 新增 plan 的既有迭代重跑 `mstar iteration run` 时，命令在评估 phase gate 之前只把缺失行原子追加为 `Todo` 并封存输入，既有行、receipt 与输入钉保持不变。
- 同一 compass 与 `--operation` 的精确重试不追加任何行；已提交 operation id 下意图改变以 `execution.operation-conflict` 拒绝并需新的 `--operation`。异源、重复、不可读或准入不合格的行会整批拒绝且不产生部分追加。追加行仍只能经 `plan prepare` / `plan progress` / `plan done` 以真实证据推进到 `Done`。
- **记录模型队列证据**：新增固定配置的测量记录，覆盖 `core-entry-thinning` 与 `completion-scoped-review` 两组对比，包含执行身份、固定 ref、队列用例、三次交错重复、精确失败断言、使用量归集覆盖与采纳结论（[`docs/specs/tooling/model-cohort-evidence.md`](../../docs/specs/tooling/model-cohort-evidence.md)）。
- **两份归属 ADR 保持 `proposed`**：model-calibrated maintenance 记录已引用真实可归集的队列，但子代理与重试成本未知，成本标准仍未满足；zero-ceremony 记录写明 arm 总量证据不支持 token 目标、per-success 中位数标准仍未测量、core 队列未达成功率目标、`/amazing-wish` 降幅仍未测量，并记录 review 队列成功率保持而实测 token 上升。
- 不作采纳或省 token 声明：core 候选新增一个 held-out 保护性风险未通过单元，review 候选在两个边界上都提高了实测 token。
- **Plan/workflow 执行入口**：`plan run`、`plan status`、`plan done`、`workflow status`、`workflow resume`、`workflow close` 与 `workflow cleanup` 组合既有注册、完成、绑定/恢复、关闭与丢弃 seam。结果只发布 id、状态、证据句柄与 `next[]`，不再发布传输 token。
- `plan run` 从已 lint 的计划文档派生计划身份，并从计划自身声明派生交付锚点与 report-only 完成策略；缺少必需事实时在任何写入前拒绝。计划已被其他 workflow 占用时拒绝，不再为同一目标创建第二个 workflow。
- 计划文档已被删除时，携带非法显式交付参数（`--delivery-kind`、`--branch-base`、`--branch-work`、`--branch-target`、`--completion-policy`）的重试以同一 `--operation` id 返回 `coordination.invalid-input` 拒绝，既不再报内部错误，也不误报文档缺失。
- `workflow status` 与 `plan status` 是 leaf 可读的只读动作；其余新增 workflow 动作与 coordinator-only 的 `plan run`/`plan done` 在 CLI、MCP、dsh 上均于任何 store 写入前拒绝 leaf。
- `plan done` 将实现完成与交付完成作为两个独立事实报告，并从 workflow 的终态关闭收据读取交付完成。
- 旧 id（`workflow register`、`plan show`、`plan complete`、`plan bind`、`session recover`、`workflow reopen`、`workflow adopt-terminal`、`status workflow-close`、`workflow discard`）在独立切换前保持可调用，不添加别名或兼容 shim。
- **对象优先的 iteration 与 worktree 入口。** `mstar iteration run` 对新 iteration 从其评审过的 compass 注册（workflow id、分支锚点与 Todo 行均由 compass 及其 plan 文档派生），对已存在的 iteration，只有其绑定的协调者才能记录注册 phase gate 证明且接受的迁移，未绑定的调用者会收到指向 bind 的拒绝（只有意图完全相同的注册重试会重放其已提交 receipt，Prepare 阶段省略 operation id 的再次运行只读取该 receipt；任何 phase 写入都需要绑定并自带 operation id，compass 事实在 scope、terminal、mode 与 plan 行证明通过后、注册提交之前原子写回，提交被拒时恢复原文）；`iteration status`、`iteration next`、`iteration push-check` 是只读、leaf 可达的投影且不发布 CAS token；`session run` 保持已验证绑定的启动语义；`worktree register` 以单入口、模式选择、仅协调者的动作组合既有的 delivery-worktree 与 operation-checkout 注册缝合，绝不创建或删除 worktree（`--reason` 在两种模式下都必填，并随操作记录）。被取代的 id 在切换前保持发布，但不提供 alias 或 shim。
- CLI、MCP、`schema` 与 dsh 发布同一组六个定义；协调者席位规则及其 dsh 镜像在 `iteration run`、`session run`、`worktree register` 上于写入前拒绝 leaf，三个读取入口保持可达。
- 更新 `mstar-use-cli` 任务索引与 MCP family 用途文本。
- 已删除 compass 的重试只在其目录项确实不存在时重放：目标存在但不是可读文件（目录、非预期符号链接或悬空符号链接）一律返回 usage 错误 `iteration.run.compass-not-found`（exit 2）。
- 新增对象优先的**评审流程**入口：`review run`、`review prepare`、`review size`、`review seat-prompt`、`review budget`、`review tally`、`review report-path` 与 `review verify`。`review run` 只会创建或复用一份 run 记录，pr/branch 材料只准备一次；它从不发布、合并或等待模型。
- 新增 **`pr review post`**：在 PR 对象上显式发布已准备好的评审；`pr merge-gate` 仍是只读的线程检查。两个族都在既有的 `mstar_review`、`mstar_pr` 工具上发布动作，按动作收窄的 schema 会拒绝兄弟动作的字段。
- `pr review post` 按载荷与 forge 目标保持同一个发布身份：已完成的回执让同一 checkout 内任意目录、任一拼写的重放直接返回，不再产生第二条评审；没有已完成回执时，发送前先查询 forge 自身的评审列表，未知结果同样先对账，或通过显式的 `--replay <present|absent>` 由操作者确认（供无法列出评审的 provider 使用）。
- `review run` 在准备材料之前先证明记录目录**可写**（无法入账时回收本次创建的材料），拒绝未选中模式的字段与无共同祖先的区间，记录**已固定**的比较两端（含旧的符号区间）使 `review size` 分类同一快照，按自身 run 目录校验记录，并能从 run 目录为旧记录重新推导根目录与日期；`review prepare` 的相对 `--path` 锚定已准入的 workspace，默认目标在上一个 detached worktree 保留时仍可选到空闲路径。
- **`mstar_store` 为每个 store 命令发布一个 CLI-only 动作**：`store.*` 基础操作与 collaboration、remote-outbox 各动词都以具名拒绝（`<id>.cli-only`）返回该命令自身的 shell 调用，不再让整个家族从 MCP 消失。传输资格是逐命令的显式声明，重命名或新增 store 命令都不会悄悄改变它。协作语义未变。
- 现行 `pr-review.*` 命令在独立切换前保持可调用；不引入别名或兼容层。
- 新增对象优先的**脚手架与审计动作**：`harness init`、`harness paths`（解析路径，或用 `--check` 校验归属）、`audit report`、`audit scan <secret-scan|supply-chain>`、`worktree verify`。旧 id 在 cutover 前仍可调用。
- 收窄本组输入为实际消费字段：`doctor` 不再发布未使用的 `--output`；`audit scan` 必须显式指定 kind，并拒绝属于其他动作的字段。
- CLI help、MCP 发现、技能引用与恢复文本改指新动作。

### Changed

- **降低核心启动负载。** `mstar-harness-core` 入口保留生命周期、Done 权限、授权摘要与专题索引；交付、merge、capture 细则改为指向权威契约。run outcome、验证边界、路由与长任务细则改为按动作加载，核心语义不变。
- **dsh 0.3.0-rc.1 升级**：宿主插件的 peer 版本线从 `0.2.3-alpha.4` 整体升到 `0.3.0-rc.1`，cordis 从 `~4.2.0-alpha.3` 升到 `~4.2.0`，schemastery 从 `^3.20.0-alpha.3` 升到 `^3.20.0`，并刷新 `bun.lock`；根 `dsh-client-ui-plugin-manager` override 随版本线更新。本包声明的每个 `@deepseek-ai/dsh-*` peer 在 npm 上都存在 `0.3.0-rc.1`。`@deepseek-ai/dsh-session-projection` 现在注入 `sessionData`，因此两个手写测试组合都在它之前挂载真实的 `@deepseek-ai/dsh-session-data-persisted` provider（仅测试用的 devDependency）；缺少该 provider 时投影行不会激活，`ctx.tools` 保持 undefined。exec-host 改名、投影 checkpoint 移除与 agent-preset 语义变更均未触及本包消费的接口面。
- **dsh-llm-fallbacks 0.9.0**：`packages/dsh` 的 devDependency 与 CLI 的 `dshLlmFallbacks` 钉版本从 `0.9.0-alpha.1` 升级；其 peer 与 rc.1 版本线一致（cordis `^4.2.0`、`dsh-*` `^0.3.0-rc.1`、schemastery `^3.20.0`、react `^19.3.1`），且本包消费的 `FallbacksService`、`presetRoles` 与 seed 类型面未变。
- 将 **object-first 命令面 ADR** 提升至 `docs/adr/implemented/architecture/`，并新增 `docs/specs/architecture/object-first-command-surface.md`，描述已交付的目录、八个 Plan/Workflow 日常入口、逐动作准入、seat 划分、每族一个 MCP 工具以及 CLI-only 传输拒绝。
- 入站 ADR 链接现指向 implemented 记录；保留的 `status.validate`/`status.findings-cleanup`、`workflow config`/`note` 后续项、`review seats` 与未变更的 collaboration 动词均明确记为延后前身。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.11**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.11，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.11。无需适配层改动。19.4.11 的 coding-agent 破坏性变更涉及 `disabledExtensions` 跨配置层合并，以及 SDK 的 `cfgDisabledExtensions` 只读 getter；本包未使用。dsh-llm-fallbacks 两处手写字面量保持 main 上已有的 0.9.0-alpha.1；npm 稳定版 latest 仍是 0.8.11，本次不把该预发布 pin 降级。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.5.1（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.5.1，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.5.1。无需适配层改动。19.5.0 移除了 StreamOptions.relocateDemotedReasoning、替换了 prompt-cache-prewarm 兼容轴，并移除了 getSessionOwnersDir()；本包未使用这些接口。dsh-llm-fallbacks 不受本次 omp 升级影响；同一次发布中的 dsh 0.3.0-rc.1 升级会把它升到 0.9.0。
- **proposed ADR 状态与已交付证据对齐**：zero-ceremony intent kernel 现区分已交付的引擎域拆分、completion-scoped review、run 资源结果与工具准入切片，并列出仍未完成的工作；model-calibrated maintenance 记录标明协议已交付、真实可归因对比仍缺失；object-first command surface 明确目前仅设计已合并。
- **删除一份重复提案**：过时的 proposed direct-role capability-packs 记录已删除，同主题的已实现记录保持唯一决策归属。
- **宿主插件与 MCP 使用同一发行版本。** 受管启动配置改用与插件同版的 CLI，不再跟随注册表默认版本。`init` 安装已发布的 omp 插件，不再链接源码目录；更新 OpenCode 受管配置时保留自定义启动命令。`doctor --target omp` 会报告插件与 CLI 的版本差异。插件较新时，`doctor` 建议安装同版 CLI；插件尚未发布时，建议使用同一份源码构建的 CLI。
- **Review 契约文档与已合并的选择逻辑对齐**：per-task L2 由具名 handoff 或 protected risk 选择，plan QC 默认对集成交付物单席，full tri re-review 写入新波次（`qcN-rev2.md`、`qc-consolidated-rev2.md`）且不扩大范围。运行时行为不变。
- 更新 `mstar-sdd`、`mstar-review-qc`、`mstar-artifacts` 的 review bundle 命名、PM QC reference，以及 proposed zero-ceremony ADR 的基线表述。
- **screenshot/video 判据只属于 `visual-e2e`。** criterion 声明 evidence type `screenshot/video` 时，若 `ui_verification_mode` 不是 owner 确认的 `visual-e2e`，plan 锁现在以 `lint.plan.prototype.mode` 拒绝，并报出实际模式与修复方式；`unit-lint` 与 `N/A` 可保留已确认的 prototype 声明作为设计基线，但其判据保持 `N/A`，也不承担任何 capture。
- phase-gate、task-handoff 与 acceptance 策略明确了该模式边界：只有 `visual-e2e` 承担本地 capture task、其 scenario 记录与 acceptance 复读。
- **单计划与迭代共用开发准备流程。** PM 在实现前通过 `mstar-prepare` 展示方案，检查验收判据能否识别错误结果。单计划可以用行为示例，迭代内各计划复用共同原型，变更时只重新确认受影响的决策。

### Fixed

- **当评审通过的交付线在首次接受快照之后继续前进时，现在可以修复迭代记录的接受收尾快照。** `mstar workflow delivery-snapshot --workflow <id> --head-ref <ref> --head-sha <sha> --reason <text>` 只替换 `delivery.accepted_floor`，并在记录的交付 checkout 中证明：替换提交存在于该 checkout、严格派生于已记录的接受快照，且已同时包含在当前交付线与解析出的交付目标中。过期、外来、未合并或非派生的替换都会被拒绝且不改变记录状态；修复后的快照可解除既有收尾证明的阻塞。
- **同树 close successor 可记录。** 已完整落地的迭代在不改变树的情况下推进交付历史时，现在可记录其 close delta：`delivery_close` 接受与 base 同树的 distinct successor commit，而 equal-base、缺失 predecessor、head 移动、非 detached checkout 与 result 不含 base 的拒绝保持不变。终端 close 以四条路线之一证明整链：ancestor tip；fork 之后（含 fork 提交）target first-parent 上携带 tip 精确树的非 merge 提交——其中 fork 提交本身仅当它位于该 first-parent 线上才计入，经 merge 的 side branch 可达永不计入；tip 树等于当前 target 且 target 是其 ancestor；或 target 严格包含 accepted 快照且 tip 携带该快照。每条非 ancestor 路线还要求 accepted 快照的内容在 target tip 上——从 pinned `delivery.base_sha`（否则解析 `branch.base`；移动 ref 已含 accepted 时直接拒绝，仅在无可用 base 时回退 delivery fork 再 `accepted^..accepted`；已声明但不可解析的 pin 以 `PHASE6_DELIVERY_MERGE_UNPROVEN` 直接拒绝而不回退）到 accepted 的每个变更路径同 blob/mode、删除路径缺失，并按字面 pathspec 读取——因此无关 target 变更可关闭，而丢弃交付路径或删除更早层路径仍被拒绝，且无需 squash。记录 successor 独立于落地，且本身从不完成 workflow。
- **指南文本与已移除路线一致。** 指南说明退役的 status/persist 路线已被干净移除（解析器或输入 schema 以 exit `2`、`command.invalid-input` 拒绝），并把捕获/处置指向 `mstar plan issue-add` / `mstar plan issue-close` 或未限定作用域的 `mstar issue` 路线。
- **audit report 选择器只有一条契约。** 指南删除旧版括注，只陈述一条规则：`--dir` 与 `--level` / `--round` / `--reviews-dir` 互斥；不给 `--dir` 时这些选择器推导运行目录。

### Removed

- 删除 `packages/ui` 中**五个无人读取的一行类型别名**：`src/view-model/status.ts` 的 `SeverityLiteral`、`DispositionLiteral`、`IssueKindLiteral`，以及 `src/index.ts` 的 `MsScheme`、`MsTone`（仅被 `MsTone` 使用的 `Tone` 导入一并移除）。对 harness、inspector、factory 三仓做全树符号扫描，只剩定义；类型在编译期擦除，行为不变。另删除 `milestoneStatusTone` 正式文档注释上方一条重复的单行 JSDoc。
- 从发布面移除全部被取代的 object-first id：`plan show|complete|bind`、`session recover`、`workflow register|reopen|adopt-terminal|lifecycle|discard|checkout|delivery-worktree|phase|execution-policy`、`status workflow-close|archive-residuals|backlog-register|backlog-close`、`iteration register|gate|push-cadence`、`pr-review` 家族、`harness scaffold`、`path resolve|check`、`audit scaffold|secret-scan|supply-chain`、`worktree check` 以及 `migrate` 存根。CLI help、MCP 发现、`schema`、skills、commands、hooks、原生注册与恢复文本现统一指向 `plan run|status|done`、`workflow resume|close|status|cleanup`、`worktree register`、`iteration run|next|push-check`、`review *`、`pr review post`、`harness init|paths`、`audit report|scan` 与 `worktree verify`。
- `status.validate` 与 `status.findings-cleanup` 保留到各自的延后证明完成；`workflow.delivery-anchors`、`workflow.compass-ref` 与 `workflow-note.append` 继续保留。Collaboration 的 id、语义与数据不变。
- **`/orche` 命令退役。** `orche` 现为仅 skill 的协调入口：其 `SKILL.md` 同时是入口与任务卡，不再保留重复的命令文档，`commands/` 为十一项。
- 修正入口契约：把 `orche` 登记为 skill 形态 direct 入口，并把 standalone 启动描述为「一张归属任务卡 + Closure 选中的资产」；同步 `drt` 的 loader 豁免、运行时文档与 orche ADR。
- 精简直接受影响的入口 skill：缩短 `orche`、`pm`、`mstar-harness-core` 的 description，并统一为单一冲突优先级阶梯。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 6.0.0-alpha.0**。

## [5.6.0] - 2026-12-10

### Added

- 为 `/amazing-audit` 增加 `prompt` 与 `harness` 范围，用于审计目标模型适配：共享假设、来源、组件分类、保留/测量动作、建议改动和验证交接。新增条件性 PR `model-fit` lens，以及审计 finding 报告中可选、经过凭证脱敏的 `proposedDiff` 字段。审计仍为只读，不调用模型。
- 新增**对象优先的 Agent 命令面**提案，以输入、过程、验收作为命令准入标准；Execution 簿记自动化，Issue、Milestone、Project 与 Collaboration 数据生命周期命令继续对模型可见。
- 补充逐命令处置与迁移契约，覆盖注册、进度、完成、审查提交、合并检查和协作恢复。
- 新增独立 **`orche`** 入口（`/orche`，Mode `direct · coordination`）：解析宿主自带通道，定位单个目标 Agent，发送一条有界消息并回报答复——`sent` / `delivered` / `answered` / `blocked` 状态仅在宿主自身响应或可观测状态支持的范围内声明，超时先检查再重试，目标输出视为不可信数据，编排记忆不作为发送许可或项目事实。该卡片是逻辑指引：精确机制与可观测性由当前宿主的实时工具决定，不假设统一 carrier 或回执格式。
- 提供三份宿主通道参考——`omp`（`agent://`）、`herdr-core`（`hc`）、`dsh`（`send_message` / Agent Teams）——精确机制交由各自 carrier，并附具名「缺少通道」拒绝与恢复路径。只安装该包的项目即可解析卡片与其参考页，无需 CLI、引擎或仓库语料。
- 新增两份合并后的 ADR，以证据驱动 harness 精简。zero-ceremony intent kernel 覆盖完成物级审查、按上下文边界委派、可见且可恢复的资源限制，以及通用能力工具；另一份 ADR 规定按模型实测采纳改动。这些记录用于指导后续实现，不改变运行时行为，也不声称已获得实测收益。
- 新增**如实的运行资源上限与可恢复运行**：lead 与子 run 共享一个 run origin，`capped` / `timed_out` / `interrupted` 与已完成、质量失败明确区分，每个强制 limit 说明其 owner、purpose、测量来源与恢复方式，恢复 checkpoint 记录已验证单元，resume 跳过这些单元而不盲目重放未结算的 operation。
- 新增 `mstar run origin`、`mstar sdd checkpoint`、`mstar sdd resume`；`dispatch validate` 报告约束该 Assignment 的 limit。
- **恢复边界守住已有证据**：ledger 存在但不可读时，resume、checkpoint 与成对启动都以同一 `resume.ledger-unreadable` 阻断，并指明恢复可读后重试的 `progress.md`；settled 保留该 attempt 启动时的 run origin，只有记录过的 started 才能 settle，`review mode: none` 行需 `--task-review none` 才算验证（成对启动同样如此），缺少非空 `review:` 指针的 `review clean` 行保持未完成，每个计划同一时间只有一个 in-flight unit，陈旧转换锁由单一独占 claim 回收。
- `mstar sdd exec --task <n> --operation <id>` 在 spawn 前记录 unit attempt、正常退出后 settle，被取消或被信号终止的启动因此留下待核对的 operation；未给出该对时结果声明不可恢复。`dispatch validate` 拒绝宽于 12 次文件打开或 10 分钟的 review `budget`，并把被拒绝的声明投影为未声明；run 时钟落后于共享 origin 时以具名 `sdd.exec.run-clock-invalid` 保留子进程自身结果。
- 新增四份角色启动简化提案 ADR：Direct 角色能力包、一行宿主 Agent 绑定、独立三方案建议契约，以及 `orche` 纯沟通入口。
- 为 `skill-eval` 引入**模型标定消融契约**：声明式 `EvaluationProfile`（观测模型/宿主、effort 与请求设置、用量口径、resume 与工具加载能力）与单 finding `AblationSpec`（源失败、固定基线提交、完成判据、回滚、held-out 边界、复评负责人），cohort 必须包含长任务、当前硬失败，以及每个被移除检查对应的失败哨兵。
- `prepare` 接受该文档并校验（语料成员、语料定义 held-out 时要求与之一致），将其基线 pin、模型与用量口径与 prepare 配置记录的对应事实对齐（矛盾时以具名恢复方式拒绝），写入 `manifest.json`，仅在存在时纳入 `configHash`，既有 manifest 仍可校验。
- 报告按 unit id 发布 protected-risk **非通过** unit（`fail`、`unverified`、`infrastructure_error` 与 `pending` 均计入，只有被证明的 pass 才算清除保护）、cap 结果、包含用量口径/resume/工具加载的声明 finding，以及子代理成本限制：用量事件不含父子归属，子成本保持 `null` 而不推断。
- `compareRunDirectories` 拒绝把两个 finding 或两个 profile（模型、宿主、effort、请求设置、用量口径、resume、工具加载）当作同一实验，为每个指标标注 static/observed，拒绝 denominator 缺少 `pendingUnits` 或 unit 行缺少 `caseId`、`caseSplit`、正整数 `repeat` 的报告，抽样披露基于完整记录的重复次数，用结果形状区分 refusal 与身份不匹配，并拒绝 mixed 或 divergent 的 held-out 边界。
- 在 testing ADR 记录采纳/回滚流程与模型/宿主复评触发条件；在真实模型证据出现前保持 proposed。
- 新增**专用工具准入门禁**：`scripts/tool-admission.manifest.json` 记录每个宿主注册工具的通用原语、理由、受控面、持有者和证据，`lint:tool-admission` 将每条记录与实际的 `pi.registerTool` 注册逐一对齐。
- 契约与拒绝码见 `docs/specs/tooling/tool-admission.md`；该门禁与 ASCII lint 一起在 CI 运行，拒绝未记录的专用工具、缺少理由的记录、重复主接口却无区分说明的记录，以及未记录受控面的 `boundary`/`protocol` 工具。
- 扫描用 TypeScript 编译器 API 发现每个真实的 `registerTool` 调用，并要求 `name` 是写在注册处的内联字符串字面量：常量、导入、类型断言、模板字面量、可变绑定或任何其他表达式中的名称都会被拒绝且不贡献 ID，而不是被间接解析；注释、字符串、正则或模板文本中的 `registerTool(` 不算注册，变量描述符或 `name` 不在首位的注册被拒绝，`pi` 上除内联字符串键 `pi["registerTool"]` 之外的 element access 调用同样被拒绝，其他对象上的 element access 不算注册，记录的 `owner` 与 `evidence` 路径必须是仓库内的普通文件。修复方式：在注册处内联稳定的工具 ID。
- 新增准入工具的**选择证据 fixture**：`packages/omp/test/tool-selection.test.ts` 断言固定任务集的每个意图在清单的 `routingIntents` 中恰有一个所属记录，且 fixture 回执集合与准入清单完全一致；直接读取随仓清单，不维护第二份路由表。
- 该 fixture 确定性、不调用模型且为静态断言：证明声明的能力面完整且无歧义，不声称模型有效性或实际路由行为。

### Changed

- **评审波次由选择决定，不再恒定三席**：plan QC 评审整合交付物，席位由本轮声明选出 —— 默认一个，每个已声明的具名风险追加对应镜头席位，完整三席仅是带 `--tri "<owner>: <reason>"` 的显式 override。选择器位于 `review-selection.ts`，`executionModeToN` 投影其结果。
- **task 级 review 是按需选出的，不再恒常存在**：声明的 handoff 或受保护风险才会追加，且只有被选中的 review 才有 `task-N-review.md`；`progress.md` 的 complete 行本身即标记已验证单元。
- **委派决定记录理由**：每个单元记录其留在 lead 还是交给 child、原因为何；可写单元若本席位无权直接写入则直接拒绝，而不是静默保留或转交。
- **`mstar review seats` 输出选择结果**：`sdd` 必须声明 `--risks`（含 `none`），新增 `--handoffs` 与 `--tri`，响应增加 `seats`、`lenses`、`taskReview`、`taskReviewReasons` 与 `policyOverride`。
- **证据范围**：场景 fixture 只统计 review 与 sub-agent 调用次数；token 用量、重复读取与延迟在没有真实模型运行时保持未测量，因此不主张 token 节省。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.10**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.10，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.10。无需适配层改动。19.4.10 的 coding-agent 破坏性变更涉及 Bash `async`、`bash.reapBackground` 以及按会话作用域的 extension widget，本包未使用。dsh-llm-fallbacks 两处手写字面量保持 main 上已有的 0.9.0-alpha.1；npm 稳定版 latest 仍是 0.8.11，本次不把该预发布 pin 降级。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.9**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.9，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.9。无需适配层改动。19.4.9 移除了 `encourageEdits` 设置，本包未使用。dsh-llm-fallbacks 保持 0.8.11，与 npm latest 一致。
- **宿主角色壳改为单行直连绑定。** root `agents/`、Codex 与 Antigravity 的每个叶子壳都缩减为 `Use the drt skill and act as <role-id>.` 加宿主元数据；移除 Boot 链、角色 reference 路径、宿主探测、完成模板与重复 NEVER 规则，同时保留角色 id 与其他权限/工具配置。评审/QC 壳另获一条窄的 `"mstar roles direct*": allow` bash 规则，仅用于 Assignment 选择器，不授予仓库写权限。OpenCode primary `drt` overlay 仅保留 direct-entry 身份与宿主权限配置，指令为 `Use the drt skill.`，其 View 由请求提供。
- **派发评审席位保留其被指派的方法。** `drt` loader 合同现区分 PM Assignment 与 direct 请求：显式 Assignment 绑定在 direct preset 下选择 L2 SDD 评审或 L3 QC 方法；direct 仍是默认，显式身份仍优先，生命周期/Done/交付权限不进入该单元。
- **生成宿主资产改为语义校验。** 壳校验从 canonical inventory 派生角色 id，并在 omp、dsh、OpenCode bundle 上验证角色 id、绑定、mode 与权限的 canonical-to-generated 一致性。
- **角色启动改为加载经过校验的 capability pack，而不再是一条无条件链条。** 每个 shipped role 以可观测触发器声明身份与任务能力；`drt` 先解析角色绑定（显式优先，其次请求事实），选择精确闭包，并拒绝未声明、仅升级、错标或扩权加载。direct 单元不再启动加载 lifecycle core、role hub、host 与 dispatch 引用。
- `mstar roles direct` 向脚本暴露同一解析：角色或 request kind、能力事实、mode、intent、preset 与语料根，返回已加载条目、升级提示与可操作拒绝。共享 leaf 拆为始终加载的不变量与按动作选择的可选契约；`none` 保留 role-owned 方法并丢弃可选 topic 预设。命名 Assignment 技能列表自行决定选择，因此显式 `--skill-presets` 一律拒绝而非视为一致；`Task category: audit` 保持只读，可写执行模式与之矛盾时拒绝派发而非派发写入。
- direct 命令入口明确单席位权限：只读评审返回 findings 而非发布，清理与 governance 保留证据并交接 capture，已安装语料解析覆盖文档化的宿主布局。
- **面向 owner 的方案建议有了独立归属。** 三档方案契约——A/B/C 三档及其 includes/excludes/impact/risks/effort、与 owner 已记录选择分开的推荐行、已决方向复用、实质重开与诚实收敛——从 `mstar-phase-gates` 迁入新的 `mstar-solution-options` skill。任何角色在给出建议时单独加载它，无需生命周期专题、plan 行或 store；在没有决策文档的对话中做出的选择，在该对话内记录并复用。若问题只有一档有意义的方案，则陈述真实边界、给出该变更的五项字段与推荐后即止——不虚构比较，推荐也不构成授权。phase gates 只保留一个指针。
- 已实施的“三档方案”ADR 改为指向新的独立归属，core 专题索引登记该 skill，退役的 phase-gate 参考文件已删除。
- **有界 readiness 文本**：`mstar_model_handoff` 的 not-ready 结果最多呈现五条不同的 readiness 明细，并标明未展示数量；完整列表保留在 `details.mstarModelHandoff.diagnostics`。
- **工具描述对齐**：`mstar_coordinator`、`mstar_model_handoff` 与 `mstar_phase2` 明确适用场景、宿主派生权限、拒绝语义、排除项与检索句柄；关闭 `modelHandoff` 时按实际的 `preference-off` 成功 no-op 描述。

### Fixed

- **预设不再丢弃强制身份。** `selectCapabilityClosure` 无论预设如何都保留全部 identity-owned 行：direct 的启动排除只收窄 task-selected 主题，因此 lead 角色的 direct 选择返回其自身校验器接受的闭包，而不再缺少 `mstar-harness-core`。
- **可写模式与选择读取同一组事实。** `mstar roles direct --mode writable` 现在只为 `selectCapabilityClosure` 与 `runBoundedUnit` 各派生一次 `repo-write` 能力事实：显式可写单元即使没有 `--trigger repo-write` 也会加载 `mstar-branch-worktree` 并正常退出，而不再因闭包不完整被拒绝。结构化 `--assignment` 路径共用这一次派生，两条路径都不修改调用方请求。
- **Codex 按选中闭包判定检出语料。** `mstar roles direct --host codex` 只有在检出 `skills/` 中选中闭包的每个目标都是可读普通文件时才服务该检出——包括每个角色自有引用（共享 leaf 与 checklist）以及每个选中主题自己的 `SKILL.md`——因此残缺检出不再遮蔽有效的 `~/.mstar/harness/skills`；其他命名宿主采用同样的选中目标资格判定，未命名解析仍要求完整语料。只有选中目标缺失、不可读或不是普通文件时，无法服务该选择的检出才回退到安装副本；目标可读但缺少声明的章节时，选中的语料保持权威，由 `runBoundedUnit` 拒绝 `roles.closure.chapter.missing` 而不切换。显式指定的语料会拒绝而不再重试；响应以 `host:codex:checkout` 或 `host:codex:installed` 标明实际服务的语料，未固定的 MCP 调用仍必须指名语料。
- **宿主 shell 一致性比较绑定语义而非字节。** 单行 shell 测试套件比较解析后的 metadata、按声明顺序比较的 permission 规则（last-match-wins 使顺序具有语义）、directive，以及完整的 lead 身份 / 引用 / 参数 / 启动加载顺序投影：普通 YAML 键序调换或无害的散文换行可以通过，真正的绑定漂移——mode 改变或 `*: deny` 被移到选择器 allow 之后——会报告镜像、角色与两侧内容。每个 OpenCode 面都与自身包的 overlay 比较，而不再与另一宿主的 overlay 比较。
- 修复**local / mirror 协作模式在 origin 不可达时以 `remote.selector-unavailable` 拒绝写入**的问题：既未观测过 selector、也未记录 remote binding 的仓库现沿用其声明的本地权威，`plan complete` 等协作写入恢复正常提交；`remote` 模式仍然失败关闭，已观测 selector 或已记录 remote binding 的仓库在查找不可用或 ref 已被删除时仍会拒绝。
- 无法证明 selector 时的拒绝文案改为说明适用于所有模式的规则，并给出受支持的恢复步骤。
- **命名宿主按选中闭包判定检出语料。** `mstar roles direct --host omp|opencode|dsh|codex` 只有在检出 `skills/` 中每个选中目标都是可读普通文件时才优先服务该检出。只有选中目标缺失、不可读或不是普通文件时，才允许回退到通过同一检查的安装副本；目标可读但缺少声明的章节时仍直接拒绝。Codex 的安装副本为 `~/.mstar/harness/skills`，`cursor`、`agy`、`qoder` 仍只解析自身安装，显式 `--roles-dir` / `--skills-dir` 依旧优先于 `--host` 且不重试。
- **角色能力 trigger 恢复 fail closed**：声明校验中任何存在的 `trigger` 若不在 `CAPABILITY_TRIGGER_FACTS` 内，即以 `roles.capability.trigger.unknown` 拒绝；`selectCapabilityClosure` 对未知的调用方 trigger 同样拒绝，不再静默选空。canonical 角色包保持零违规。
- **`/amazing-pr-review` 只声明 direct 单席产出**：`quick` 是 direct 入口实际执行的档位，`default`/`deep` 的独立裁决与 GitHub review 发布仍归 lead 流水线。PR review 流水线与档位引言同步说明该边界；direct 报告保留 `type` / `generated_at` / `head` / `base` 最小 frontmatter，使后续 re-review 能定位该报告并复检其 findings。该 provenance 不能替代已结算的 lead tally 或独立席位覆盖，因此在没有另行证明旧 diff 的 lead 覆盖时，lead re-review 会完整扫描目标 diff。
- **`mstar sdd exec` 发布与同级 SDD 动词一致的拒绝形态**：属于输入错误的 resume 原因（`resume.unknown-task`、`resume.missing-operation` / `missing-task`、`resume.operation-mismatch`、`resume.invalid-boundary`）以退出码 2 的 `usage` 状态返回（与 `sdd checkpoint`、`sdd resume` 相同），不再返回 `refused`。
- **每个 resume 原因各自给出可执行修复**：计划已声明的任务、拥有该 checkpoint 的计划、进行中操作的 settle 后重建路径、不可读 checkpoint 的 `--reset --reconciled` 重建、或记录过的 task/operation 组合，替代大多数原因无法使用的统一 settle 操作文案。

### Security

- **公开视觉证据只认已发布媒体。** PR 正文或评论中作为视觉证据呈现的引用——场景锚点或任意模式的通用 before/after 截图——必须解析到上传到该 PR 的媒体或 owner 批准的公开可访问托管副本，并由 read-back 打开确认是审阅者可访问的真实媒体。同一 PR 内的评论 permalink 用作伴随导航时保持为文字：只要该文字可读、已脱敏且不含本地路径即可通过，永不要求它持有媒体；而纯文字评论不能充当场景的证据锚点。本地 artifact 路径（正文文字、链接目标或图片源）在每一处公开面（含伴随评论）都被拒绝，只保留在 Phase 1 采集记录中。提供截图不新增任何采集任务，超大媒体、缺少上传能力与托管副本的既有恢复路径不变。
- 更新 `mstar-phase-gates`（前端验证模式）与 `mstar-roles/references/project-manager/pr-description.md`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 5.6.0**。

## [5.5.0] - 2026-12-08

### Breaking

- **`@mstar-harness/engine` 仅提供子路径导出。** 根 barrel（`packages/engine/src/index.ts`）、`"./src/audit"` 导出以及 `"main"` / `"types"` barrel 指针均已删除。包现在发布八个可执行的引擎入口——`./kernel`、`./workflow`、`./issue`、`./collaboration`、`./review-qc`、`./lint`、`./application` 与 `./application/issue`——另加 `./package.json` 元数据导出；导入请从所属子路径解析，而不是包根。
- **移除根与 audit 桥接层。** 所有临时扁平模块重导出已删除，`roles.ts` 归入 `domains/lint/`，重复的扁平 `recovery-intent` 已移除。`packages/{commands,cli,dsh,omp}` 与 `scripts/` 中的工作区消费方已迁移至所属子路径，并重新构建打包的 hook 产物。
- **CLI 只注册被调用的命令族。** 启动时解析顶层 token，仅载入声明它的命令族，数据来自代码分割构建中的懒加载传输入口（`@mstar-harness/commands/lazy`）。`--help`、`schema`、未归属的 token 与 MCP 服务仍会载入完整的规范目录，因此发现、help 与拒绝文案保持不变。内置 CLI 的子进程探针（`packages/cli/test/lazy-domain-loading.test.ts`）证明 `mstar issue list` 不会初始化 `workflow`、`review-qc` 或 `lint`；不主张其他命令的隔离。
- **`lint:engine-deps` 为全仓严格模式。** 分阶段模式及其白名单已移除：每次运行都会拒绝依赖环、遗留扁平模块、根 barrel 导入、跨领域导入、领域向应用层导入以及未解析的内部导入。现有 `.github/workflows/ci.yml` 步骤原本就调用这条严格命令。

### Added

- 新增原生 **StepCode 插件**清单与本地源市场，接入 `skills/`、`agents/`、`commands/` 和 Morning Star MCP 服务。
- 补充 StepCode 宿主检测、skill-root 解析、安装文档与发布版本对齐；声明式插件不冒充运行时硬门禁，因为 StepCode 不加载插件 `entry` 或文件式 hooks。
- 迭代终态关闭现在接受 provider squash 合并：delivery/target 分叉点之后，**目标分支 first-parent 主线上的非 merge 提交**须与 delivery tip 的 Git 树完全一致。侧分支快照与 merge 提交的树都不构成证明；证明保持本地只读，无需新增证据字段或重写 layer ref。
- 为 `skill-eval` 新增 manifest v2 报告，包含显式用量依据、有效选中用例队列身份，以及可归因的 token、摩擦、结果、延迟和闭包字节度量；用量证据不完整时保留空值原因。
- 折叠 MCP 工具 schema 的度量改为默认 stdio 连接下实际发布的描述符投影，包含组合后的默认值与根要求，而非原始描述符输入。
- 新增同配置运行比较，包含身份校验、逐等级计数和指标差值/比率；闭包差值只统计请求的变体，脚本驱动保持用量依据为 `unknown`，不宣称模型合规或 token 效能。
- 新增面向 owner 的**三方案契约**：最小完整 / 最佳实践 / 最激进，每档写明包含与排除、影响、风险与实现成本，推荐单独成行、与 owner 的选择分开记录，提案以「请选择方向」收尾而非请求批准。
- 修正造成「只提最小方案」的冲突指引——架构 plan 模板、产品 Prepare 模板，以及最小化的适用边界——选定范围后的最小化不再成为省略备选方案的理由；该决策随 ADR 落地。

### Changed

- **`/amazing-wish` 从两个文件启动**：命令路由器加 `mstar-wish` 任务卡，取代此前在方法之前先读取 direct 入口、生命周期核心、角色中枢与宿主 skill 的生命周期启动链。该包以 skill 名解析（`skill=mstar-wish`）并使用 skill 相对引用，因此在安装位置可直接运行。`mstar-harness-core`、`mstar-roles` 与 `mstar-host` 不进入该入口的闭包。
- 触发条件是显式 token：`empty`、`constrained` 或 `past-read-only` 请求打开 `references/command-entries/amazing-wish.md`；只有 `user-requested-reusable-prompt` 或 `cross-product-comparison` 才打开 `references/wish-prompt.md`，比较单一产品的多个方案仍属报告工作。
- wish 保持只读与单席位。需要实现或多计划的工作停下并交接给 `pm` 或 `/iteration-start`；保留 10x/100x 或等效目标、证据或假设标注，以及硬约束不因野心被交换。
- **`mstar-coding-behavior` 的加载席位收窄为实现方与审查席位。** 其 description 与 standalone 段落明确加载席位：实现角色（`fullstack-dev`、`frontend-dev`、`ops-engineer`）在实现、调试、重构时加载；判断类审查与审计席位（`qc-specialist`、`code-reviewer`，即 audit executor、`pr` 变体的 domain review 席位与独立的跨域安全席位，不含 Stage 1 collect 席位）只读取这些判断所需的小节与引用。规则正文未迁移，独立（standalone）使用仍不依赖其它 Morning Star skill。
- **设计、协调与撰写角色不再携带该 skill。** `architect`、`product-manager` 与 `writing-specialist` 的 preset、加载行与阅读清单中移除该 skill；prompt-engineer 的 harness-text 阅读清单改为读取其触及的专题 skill，但排除它不加载的实现纪律类 skill（`mstar-coding-behavior`），其冲突守卫仍只把它作为不得违背的权威、而非加载目标；唯一例外是该 skill 自身文本成为编辑目标时，按编辑目标读取。project-manager 的 PR 描述指引改为说明检查选择归属产出证据的席位，不再引用该 skill。
- **共享与全局指针按加载席位限定该 skill。** `mstar-harness-core`、`mstar-phase-gates`（含 hotfix playbook）、`mstar-artifacts`、`mstar-design-md`、`mstar-design-system`、`mstar-prose`、`mstar-knowledge` 与 `mstar-use-cli` 标明实现方与审查席位的作用范围，prose 与 knowledge 质量门把标记约定留给拥有该代码的席位。
- **routing-eval 的评分维度只在实现方轮次计行为准则合规。** 设计/协调轮次不再按实现方专属习惯评分，审查/审计轮次改按证据留删与注释必要性规则评判。
- **审查与审计席位现在为其证据纪律加载该 skill。** `qc-specialist-shared.md` 与 `code-reviewer.md` 的 preset 成员列表中带上 `mstar-coding-behavior`（角色 hub 行是同一授予的摘要），以便这些席位应用其清单已要求的 § Evidence keep/delete 规则与注释必要性检查；shared leaf 契约中的审计模式指针说明该义务在任意 preset 下、对判断席位（domain review 席位、跨域安全席位与 audit executor）成立，但排除 Stage 1 collect 席位；它点名携带该 skill 的 preset，并说明 assignment 未授予该 skill 的席位应把该项报告为 `Blocked` 及其恢复路径，而不是声称一个并不存在的授予。
- **仪表盘读取按权威拆分。** `overview` 现在是纯协作聚合：项目列表及每个项目的未决问题数、按解析出的项目限定的遗留问题计数、该项目里程碑与按日问题流。执行存储、投影或文档语料不可用不再使该页面变空或报错；旧的 `workflows` 成员直接删除，不留别名。
- **新增 `runtime` 视图及 `/api/runtime` 路由。** 对当前执行图做分页、只读展示：工作流标识、生命周期头部、分支锚点与计划行，以及活动注册表不再列出的终态行。它在句柄已持有的读事务内提供，要求 ACTIVE 执行权威（存储缺失、执行 schema 低于域下限、staged 权威都按名拒绝），不发布 mutation token、会话或租约，仅接受 `limit`/`offset`。
- **投影观测跟随请求。** 只有视图声明需要投影行时才读取 `projection` 块；协作或 runtime 读取报告 `observed: false`，而不是给出一次它从未进行的投影健康判定。
- **Runtime 显示计划记录的进度。** 计划行的 `progress` 现在报告最近一次进度更新写入的摘要，正在推进的计划不再显示为「未记录进度」；摘要也是已发布 DTO 从协调块中取用的唯一成员。
- **仪表盘外壳每页只有一个作用域。** 限定项目的 `overview` 会收窄其项目成员，页面不再列出自身计数无法回答的项目。页脚只保留产生它的那次读的事实：按完整作用域地址索引，因此在「全部项目」与某个项目之间切换不再清空；严重度计数打开该作用域的问题列表；切换项目选择器会丢弃问题页索引，而不是打开一个空页；`runtime` 即使没有活动工作流也会披露其终态行。
- **将 `@mstar-harness/engine` 划分为五个领域层与应用层**（`packages/engine/src/domains/{workflow,issue,collaboration,review-qc,lint}/` 与 `packages/engine/src/application/`），同时保留顶层 `packages/engine/src/` 兼容重导出。
- **发布 8 个子路径导出与分块 `dist` 构建**（`./kernel`、`./workflow`、`./issue`、`./collaboration`、`./review-qc`、`./lint`、`./application`、`./application/issue`），在 `packages/engine/package.json` 中声明并通过 `Bun.build({ splitting: true })` 构建，对全部入口执行无 `import.meta.url` 初始化探测（`packages/engine/scripts/build.ts`）及运行时域隔离验证（`packages/engine/test/domain-isolation.test.ts`）。
- **将非保留工作区消费方迁移至引擎领域子路径**，覆盖 `packages/{dsh,judgment,omp,opencode,opencode-v2,ui}`、`hooks/` 与 `scripts/`，并重新构建了 hook 打包产物（`hooks/mstar-write-gate.mjs`、`hooks/session-context.mjs`）。
- **将 `@mstar-harness/dsh` 的引擎 peer 范围提升至 `^5.4.2`**（`packages/dsh/package.json`），这是首个可携带该插件现已导入的领域子路径导出的发布线。
- **收紧 `lint:engine-deps`**（`scripts/lint-engine-deps.ts` 与 `scripts/lint-engine-deps.test.ts`），禁止跨领域导入、领域向应用层或旧层导入、应用层向旧层导入、非保留消费方使用根 barrel 导入，以及未解析的引擎内部导入。
- **新增 `lint:engine-deps`**（`scripts/lint-engine-deps.ts` 及单元测试），用于强制检查 `packages/engine/src/kernel/**` 的无环依赖约束、校验 `packages/engine/src/**` 的分阶段跨层规则并审计根导出引用。
- **抽取内核基础模块**（`packages/engine/src/kernel/`），涵盖纯契约类型、路径与配置解析、文档 schema 与 frontmatter 工具、身份与协调原语、脱敏及 git 探测，同时保持顶层 `packages/engine/src/` 兼容重导出。
- **抽取内核 SQLite 持久化与 `UnitOfWork` 端口**（`packages/engine/src/kernel/{store-db,store-backup,attestation,activation-provisioning,collaboration-store,collaboration-identity,uow}.ts`），统一执行、协作与远端缓存 SQLite 事务通道。
- **消除跨权威与存储域循环依赖**，通过 `packages/engine/src/application/authority-route.ts`、`packages/engine/src/domains/issue/issue.ts` 与 `packages/engine/src/domains/issue/milestone-store.ts` 解耦边界。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.7**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.7，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.7。无需适配层改动：19.4.6 与 19.4.7 相对已采纳的 19.4.5 表面没有新的破坏性变更（可选 extension/API 增量、Exa 搜索默认值调整，以及若干 TUI / session / worktree / 内存修复）。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.8**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.8，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.8。无需适配层改动：19.4.8 相对 19.4.7 没有新的破坏性变更（可选增量如 gatewayRoute、continueShortcuts，以及若干修复）。
- **`visual-e2e` 证据改为本地捕获并在 PR 上直接发布。** 最终任务在验收源码 head 上只欠本地记录与保留产物（捕获 head、命令、工具与环境、视口/主题、步骤、预期与实际、结论、之前状态或其缺失原因、覆盖说明、产物路径），无需 PR、issue 或 URL 即可完成。临时 carrier issue 不再是必需的传输通道；issue 仅承载持久上下文或后续事项。
- **发布归发行方阶段，发生在 PR 存在之后。** 发行方保留每个捕获 head 并与可发布 head 对账，把场景摘要与关键截图发布在 `## Visual evidence`，视频、日志、复现步骤与环境放在 PR 评论并链接，附件能力通过 CLI 发现而非假定 `--attach`，随后回读正文与评论、确认每个链接在 merge-ready 前可解析且可访问。超限素材在不改变观测结果的前提下裁剪、重编码或压缩；仍无法发布的产物改由 owner 明确批准的、披露访问与保留条件的可访问托管，或 `Blocked`。
- 已同步更新规范文件（`mstar-phase-gates/references/ui-verification-mode.md`）、PM `pr-description` / `plan-management` / `acceptance` / `pr-delivery`、SDD 任务报告块、plan 模板、hotfix playbook、前端验证 ADR 与浏览器 harness 知识条目。模式枚举、plan schema 与捕获工具链不变。
- Replace the mandatory per-commit publication boundary with `mstar worktree check --delivery-check`: one temporary detached checkout of the final PR head runs the caller's dependency install, build, and scoped tests. Intermediate commits no longer block publication; per-commit validation remains a local bisect/release diagnostic.
- 将强制的逐 commit 发布边界改为 `mstar worktree check --delivery-check`：只在最终 PR head 的临时 detached checkout 中运行一次依赖安装、构建和聚焦测试。中间 commit 不再阻断发布；逐 commit 验证仅保留为本地 bisect/release 诊断。

### Fixed

- **修复知识文档 frontmatter 导致的文档类仪表盘读取失败。** `docs/knowledge/tooling-decisions/opencode-v2-host-presence-and-generation.md` 的 `source: {ITERATION_ID}` 未加引号，YAML 会将其解析为内联 flow map；文档 profile 解析器因此拒绝该文件，所有依赖文档的读取都返回 `store.read-corpus-unavailable`。现改为带引号的字面字符串，文档重新可解析、语料重新可加载。
- 修复以多次 squash 落地的交付的合并证明：`mstar workflow evidence` 现在在单个 `merge: { commit }` 之外接受按落地顺序排列的 `merge: { commits: [...] }`，终态关闭据此证明交付聚合——每条记录的提交都必须存在且被目标分支包含，且**最后一条**必须在交付自 fork 点到 tip 改动过的每个路径上带有 tip 的内容。交付从未改动的路径不构成证明，因此无关提交仍会被拒绝。
- 既有形态保持不变：交付 tip 被目标包含、交付的每个提交在上游都有 patch 等价提交、以及单条记录提交携带交付自身 diff，三种证明行为与之前完全一致；单次 squash 仍通过单提交形态完成。
- 拒绝文案自带原因与恢复路径：检出中不存在的条目、从未落入目标的条目、以及缺少点名改动路径的最后一次落地，都会指出是哪条提交与哪些路径；关闭会打印这些修复说明（拉取目标、记录 provider 提交、恢复交付引用，或把冲突解决的 squash 记录为 stopped），而不再给出通用的生命周期文案。校验仍为聚合式：一次响应即列出所有不合法的 `merge.commits` 条目。
- **清理失败分类。** `worktree cleanup` 中所有面向操作者的预期阻塞现在都在抛出点以 `worktree.cleanup.refused` 拒绝：无法解析主 worktree、harness 缺失或无法读取、无法读取实时 worktree 清单、分支/worktree 合并证据不匹配、分支或 worktree 删除失败，以及 `git push --force-with-lease` 因远端在计划后前移而被判为 stale lease。真正意外的情况——程序错误、取消、非 stale 的 push 失败（网络、认证、权限）——保持未编码，交由统一分类器，不再伪装成可修复的拒绝。
- **带作用域的版本冲突重试。** `workflow evidence` 的 header 版本冲突在 `next[]` 中与 `status validate` 复查并列给出终态修复的重试命令，两者都指向已解析的存储，使续跑命令可在新进程中直接执行，而不再只存在于恢复文案里。
- **续跑存储根与缺失计划修复。** 由相对 `--harness` 生成的续跑命令现在写明解析后的绝对根，因此在另一个目录重跑恢复命令仍指向该拒绝所针对的存储；无法解析的命名根不再发布续跑命令，也不再转发原始 `--harness`。未显式指定 harness 的 `coordination.plan-not-found` 拒绝现在改为列出存储行（`mstar status validate`），而不是重放失败的 `plan show`。
- **可直接复制的恢复命令。** 拒绝结果的 `next[]` 只把旗标会话身份转发给声明该选项的动词；`store collaboration activate` 会给出绝对 harness（含从工作目录发现的根）；令牌修复读取被拒绝的那一行计划；生命周期被接管后的重复 reopen 给出带审计的 `session recover --prior-session`，而不是无法执行的 bind。
- **统一的失败事实契约。** 所有无 code 的处理器失败（包括被中断的）都会发布 category、cause、commitState、retryable 与 diagnosticId；显式空 cause 在 CLI 与 MCP 上均有效；取消仍保留 `command.cancelled`，且不臆断写入边界。
- **终态证据修复。** 已完成且已记录 `compound` 的流程改为指向 `workflow discard`，不再宣传无法满足的证据重试；已记录的可选 `merge` 仍可修复。
- **MCP 身份连续性。** 已接受的单次请求 `sessionId` 会带入同一调用的 CLI 后续命令；命令 schema 自己声明 `sessionId` 时该输入仍被接纳。

### Removed

- 移除已退役的 `plan bind --execution` 与 `--coordinator` 空操作旗标：`mstar plan bind --workflow <id>` 成为唯一发布的协调者绑定形式，旧拼写现在作为未知选项失败。
- 同步更新 CLI 适配器作用域门禁、命令 schema 与 help、受影响的调用方测试以及 `mstar-use-cli` 参考文档至单一绑定形式。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ 5.5.0**。

## [5.4.1] - 2026-12-06

### Added

- 提出**零仪式意图内核**架构：命令结果自带导航，engine 按 domain 独立构建但共享单一 SQLite authority，skill 改为可独立加载的任务包，门禁按真实风险分级，宿主工具面按需暴露并有界输出。方案保留完整工作流与安全保证，以成功任务总 token 降低 10 倍为目标、至少降低 80% 为底线，并在宣称效果前先建立可测量基线。

### Changed

- 将 `skills/mstar-host/` 下 23 份静态宿主百科精简为 3 份能力优先适配文档（`SKILL.md`、`references/host-quirks.md`、`references/plan-mode-bridge.md`，体积缩减约 90%），基于实时工具 schema 自省与不可推断陷阱清单驱动宿主适配。
- 迁移 `skills/`、`rules/mstar-cursor-plan-mode.mdc`、`codex/agents/*.toml` 与 `docs/` 中所有外部 `mstar-host/references/*` 引用，并新增架构决策记录 `docs/adr/implemented/architecture/2026-12-06-capability-first-host-adapter.md`。
- 移除 Morning Star skills 与规则中调用宿主 Todo 工具（`update_steps`、`TodoWrite`、`TodoList`、`TaskCreate`、`update_plan`、composer todos）的指令，进度统一由 Morning Star 自有 `store.db`、`{PLAN_DIR}` 与 `{SDD_DIR}/progress.md` 维护（`update_steps` 与 `TodoWrite` 仅保留作 `detectHost` 被动识别信号）。

### Fixed

- 新增 `agy/agents/*.md` 自定义子代理路由壳，显式声明 `tools:`（`read_file`、`write_file`、`edit_file`、`run_command`）、`subagent: true`、`mainAgent: false` 与 `model: inherit`，使 Antigravity 角色子代理获得写入与命令执行权限且不挂起。
- 更新 `mstar-harness init --target agy` 与 `doctor --target agy`（`--scope global|project`）以在 `~/.gemini/config/agents/` 或 `.agents/agents/` 安装与校验 `agy/agents/*.md`，新增 `agyAgentsRoot()`，并在 `skills/mstar-host/references/host-quirks.md` 记录纯插件只读陷阱及 `TypeName: "self"` + C5b 回退。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.4.1**。

## [5.4.0] - 2026-12-06

### Breaking

- 新增**owner 确认的 UI 验证模式**：plan 声明 `ui_verification_mode: visual-e2e | unit-lint | N/A`，前端 plan 另记 `owner-confirmed`；`visual-e2e` 增加一个最终本地取证 task，截图或短视频上传到固定 PR 仓库的全新 carrier issue（取证排除密钥、凭据与个人数据），并以校验过的附件 URL 链接到 PR。
- **对既有 plan 为破坏性变更：** `ui_verification_mode` 成为必填 front matter，缺省时 `mstar lint` 报 `lint.plan.frontmatter.missing`，直到声明该模式（非前端工作写 `N/A`）。
- `--attach` 钉在 GitHub CLI 2.104.0（文档：https://cli.github.com/manual/gh_issue_create）；使用前在 `gh issue create`、`gh issue edit`、`gh pr edit`、`gh pr comment` 上先跑 `--help` 探测，旧版 CLI 升级，否则 `Blocked`。
- `visual-e2e` 在 accepted source head 上、任何 PR 之前完成；publisher 在开 PR 前把该取证与首个可发布 head 对账（输入不变则记录适用性，输入变化则以全新 carrier 重拍受影响场景）；交付尾部校验链接、在 surface-changing 推送后于 merge-ready 前重拍受影响行、关闭已用与已被取代的 carrier，最后清理本地文件。
- owner 确认的 `visual-e2e` 工作不进入压缩热修路径：standalone 修在取证、验收、`Done`、compound 与 publisher handoff 之后通过自己的 PR 发布；iteration 修不另开 target PR，取证就绪后随迭代 layer ref 交付。
- 部署、真机、live provider 与具名/已认证账号的验证仍专属独立请求的 `mstar-e2e` workflow；不依赖任何辅助 skill。

### Added

- 新增 **`/amazing-wish [product|goal] [constraints]`** —— 一个 `direct · read-only`、View 为 `product-manager` 的入口：把单个产品愿望重写为刻意“离谱”的 10 倍/100 倍愿望，与进取版、保守版方案对比（各自给出机制、可行性/成本/风险与验证方式），并以指标包收口——主用户价值指标、护栏、基线 → 目标、最便宜的可否证实验，以及放弃/改变计划的判据——最后给出可直接复用的自包含提示词。经验性否证是硬性要求，禁止指标操纵与隐藏失败，入口在实现之前停止，不写仓库或生命周期状态。
- 方法落在新增的 **`mstar-wish`** skill（`references/wish-prompt.md` 承载可复用 meta-prompt 与报告契约）；`docs/commands.md`、入口清单、命令安装器/Codex 警告、双语 README 与各宿主参考均已列出第十一条命令。

### Changed

- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.5**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.5，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.5。无需适配层改动：19.4.5 相对已采纳的 19.4.4 表面没有新的破坏性变更（usage reset 日志、auth-broker 版本状态、`usage.refreshInterval`、`fallbackImageCountBudget`、resume/tree 分支 UI，以及若干终端/浏览器/Windows 修复）。
- `visual-e2e` 现按证据类型分派场景：`ego-browser` 负责授权交互与截图，独立 Playwright Chromium 上下文录制流程视频，Recordly 仅为可选的 GUI 录制/编辑工具（无官方 CLI，也无官方 agent skill）。已核实的 `ego-browser` 运行时没有稳定的连续录制 API，因此绝不经 CDP 挂接 Playwright，也绝不当作录屏工具描述。
- 每次运行先探测所选 helper 的真实能力，并记录每件产物背后的工具与版本；helper 能力不足或缺失时修复该 helper，或把该场景记为 `Blocked`——不降级为 `unit-lint`，也不以截图冒充已声明的流程视频。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.4.0**。

## [5.3.1] - 2026-12-05

### Changed

- 新增**带版本的桥接运行手册**，面向旧的 schema-18 合并存储：已发布的 `5.0.0`/`5.0.1`/`5.1.0` 是桥接线，`5.2.0` 及之后拒绝该存储，4.x 线没有协作发布者。手册给出精确顺序——一致性备份、在隔离副本上升级、只读预检、仅在副本上清理单行、plan/apply/activate、核对清单、保留原始存储、adopt、upgrade、把中间存储移走、`store init`、回读验证。
- 新增**只读预检与分类**：仅限于一次性执行表的外键阻塞，可在副本上按指定行删除（`changes() == 1`、其他表计数无变化、零外键违规、`integrity_check` 为 ok）；协作类或未知阻塞绝不清理。激活时的整副本校验保持严格。
- `store.schema-unsupported`、`collaboration.stale-binding`、`collaboration.cutover-conflict`、`collaboration.backup-incomplete` 和 `store init --discard-legacy` 的拒绝现在指出**下一步受支持的操作**：桥接线、`store collaboration adopt`、隔离清理，或普通的 `mstar store init`。
- `store collaboration adopt` 现可绑定**任一受支持的代际**，早期版本发布的 lane 可先 adopt 再 upgrade；来源、范围、谱系与 claim 校验不变。
- `store init --discard-legacy` 现接受带有活跃 cutover 发布记录的 ACTIVE lane，因此 schema-18 桥接后残留的 file-era 输入会被移入 `retired-legacy/<epoch>/` 并记录到 `legacy_input_retirement`，不会导入 lane。

### Removed

- 清理 **v5.3.0 改造后遗留的无用绑定**：UI overview 视图模型的七个导入项（`IterationDTO`、`IterationGateStep`、`gateStepPosition`、`gateSteps`、`GateStepId`、`GateStepPosition`、`iterationGateStep`）与 zh `plansLabel` 未使用的 `n` 形参，commands `local` family 中已死的 `resolvedGeneration` 局部量以及 `rowNext`、`redact` 未使用的 `call` / `field` 形参，dsh catalog 中 `selectionErrorState` 未使用的 `harnessDir` 形参，以及 judgment 评测器里已死的 `corpusGroups` / `started` 局部量。调用点已同步，行为不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.3.1**。

## [5.3.0] - 2026-12-05

### Changed

- **降低 Morning Star 启动加载量**：将操作契约下沉为按动作加载的 canonical reference。PM、direct、宿主运行时以及 leaf 审计/计划细节均在对应动作发生时加载；生命周期、Done、merge 与 host-hook 语义不变。
- **形式化 `mstar-conventions` 路径规则**：以 `mstar path resolve` 与 engine resolver 为 executable owner；`.mstarc`、corpus 候选链与 engine-absent fallback 的细节迁入 `references/path-resolution.md`。
- **收敛重复 `Load order`**：只保留 core-first 与动作专属前置；两模式 Boot chain 仍只有一份权威。
- **10 个 command 均收敛到 ≤10 行正文**：9 个 command 的 args、执行说明与报告格式迁入独立的 `references/command-entries/<command>.md`；`amazing-e2e-check` 保留单 command 的 `SKILL.md` 小节。每个指针带 skill 名与安装目录 fallback，兼容纯文本 host。
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.4**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.4，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.4。无需适配层改动：19.4.4 相对已采纳的 19.4.2 表面没有新的破坏性变更（OpenAI 兼容推理字段探测、TLS/EPROTO 重试、OpenAI 登录回退端口、以及 Claude Code 模式省略 diagnostics）。

### Removed

- 删除了三个**不可达的私有辅助函数**：`packages/engine/src/collaboration-operations.ts` 的 `assertCompositeKind`（及其 `COMPOSITE_KINDS` 集合）、`packages/engine/src/collaboration-store.ts` 的 `hasCatalogRevision`、`packages/ui/src/view-model/overview.ts` 的 `compassStatusToneOf`。三者在全树均无引用——退役的 composite/catalog 词汇与 compass 色调映射留下了它们。
- 清除了各 screen 与 view-model 中的**未使用导入**：九个 `packages/ui/src/screens/*` 中的 `Tone`，以及 `FieldGroup`/`StatusDot`/`Row`/`Fragment`、`GateStepPosition`、`OverviewMember`、`ProjectionState`。编译器现报告 `packages/ui` 中除开放 PR #974 已重写的文件外无未使用导入。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.3.0**。

## [5.2.1] - 2026-12-04

### Breaking

- **执行状态只保留 active working set。** 新的执行存储只创建活跃工作集——workflow、plan、session、lease、当前输入、in-flight 操作回执、projection、host state 与 discard ledger。唯一的迁移行改名为 `execution-base-active-only`；记录为旧 `execution-base` 世代的存储按 `store.schema-unsupported` 拒绝，不再被读取或升级。由于 `store init` 是 create-only，恢复流程先用兼容版本完成 collaboration 数据交接、确认该文件不再持有 collaboration 数据，再移走或删除旧文件并运行全新的 `mstar store init`（或改用全新 clone）。
- **执行恢复能力已删除。** `store execution export|restore-preview|restore`、`store upgrade` 的执行部分、`store backup --pre-cutover` 以及 file-era 执行导入全部移除。`store upgrade --operator <name>` 只推进或按需建立 collaboration lane，`store backup --out` 只发布经验证的 collaboration 镜像，`store init --discard-legacy` 通过 `legacy_input_retirement` ledger 退役执行时代输入。
- **明确四条权威通道。** Git 拥有受版本控制的文档；`local`/`mirror` 下 collaboration lane 拥有 issue、milestone 与 project identity；`remote` 下由绑定的 provider 拥有，lane 只是经验证的 observation cache 与 outbox；执行存储只保存可丢弃的活跃工作集。

### Added

- 在 `mstar-skill-authoring` 新增**agent 文本载体阶梯**：每条要求都上升到其最强载体（可执行约束、已验证的 canonical 链接、判断散文），且只有通过变异探针、HEAD 已验证链接或针对无独立义务文本的 no-op 探针才允许删除散文。
- 新增 `references/agent-text-ablation.md` 并由父 skill 引用；将决策与代价记入 ADR，并在评测 harness 真正物化对照臂之前，把 paired 效果结论保持为 `insufficient evidence`。
- 新增 **`/codebase-skills-improve [path|subsystem] [dry-run]`**：`prompt-engineer` 下的薄 `direct · writable` 入口，审计 agent 可见文本，编辑前公布验收标准、以 `AC | Evidence | Result` 表收口，并指向方法论而非复制它。
- **终态执行只有在晋升之后才能丢弃。** `mstar workflow discard --workflow <id> --reason <text>` 在一个事务内删除 `completed`、`failed` 或 `stopped` 生命周期的 plan、session、input、lease 与操作回执，且必须先重读该类型在 close 时已经证明的晋升事实：iteration 要求所有 plan 行为 `Done` 并带 QC + acceptance 记录，已完成的 development plan 要求已记录的交付证据，verification plan 要求已登记的 `completion_policy`，而 failed/stopped 生命周期不作晋升要求。拒绝信息会指出缺失项与恢复方式——`workflow.discard-not-terminal`、`workflow.discard-promotion-missing`（`details.missing[]`）、`workflow.discard-composite-open`、`workflow.discard-unknown`、`execution.header-revision-conflict`。
- **终态交付缺口只有一种修复方式。** `mstar workflow evidence --workflow <id> --file <absolute-json> --reason <text>` 仅在已完成的 development header 上补写缺失的 `delivery.compound`（以及可选的 `merge`），并受终态 header revision CAS 约束：header 保持 `completed`，不改写任何 plan 行，并写入可审计回执。其他缺口一律按 `workflow.evidence-terminal-refused` 拒绝，`details.cause: "unrepairable"`，维持“保留证据并升级处理”；运行中的生命周期以 `details.cause: "not-terminal"` 拒绝。
- **丢弃以自己的回执实现重放。** 删除与回执在同一事务提交，因此完全相同的重试会重放已记录的结果，而不同的 operation id 会得到 `workflow.discard-unknown`。`mstar worktree cleanup` 对仍可读的终态执行行改为提示 discard 路径，而不是要求原样保留。
- **权威模型由夹具端到端证明。** 新增的确定性 engine 与 CLI 夹具证明：文档修改无需登记即可通过直接发现生效；Git input pin 可以校验或报告漂移；全新 clone（`store collaboration adopt` → `harness scaffold` → `store init`）读到同样的文档、issue 与 milestone，且不含执行历史、不读取执行备份。删除已晋升的终态 workflow 后，所有长期读取保持不变。
- **skill、文档与 ADR 统一到同一模型。** skill、specs、knowledge 页面与 dsh README 统一描述四条权威通道与 discard 路径，取代已退役的 catalog 登记与执行恢复指引；基线 ADR 移入 `implemented`，catalog 权威记录归档并建立双向 supersession 链接，single-store-upgrade 记录因其描述的升级机制已被移除而归档。
- 新增 `bun run build`，按依赖顺序串行构建所有包与已提交的 hooks。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.2.1**。

## [5.2.0] - 2026-12-04

### Breaking

- **文档 catalog 已删除**：`mstar catalog` 成为未知命令，`catalog_entities`、`catalog_links`、`catalog_operations`、`catalog_execution_bindings`、`store_meta.catalog_revision`、catalog pin 与 catalog 关系不再出现在新的执行或协作存储中。不保留任何兼容别名、回退或旧数据读取路径。
- **文档直接从 Git 发现**：`listDocuments` / `getDocument` 扫描解析后的 knowledge、specs、adr、plan 与 iteration 根目录，从工作区文件推导路径、标题、文档类型与内容哈希；新增、修改、移动或删除文档无需登记即可反映到发现结果。README 表格只是导航，不是登记表。
- **计划输入冻结 Git 事实**：prepare 或注册时以 `GitInputPin`（commit、仓库相对路径与 blob SHA-256）写入 `execution_inputs.input_pin_json`；catalog revision、binding 与关系哈希被移除，校验以 `changed` 或 `commit-unavailable` 报告漂移，不再静默接受。
- **执行状态可丢弃**：新的执行存储直接使用单一 version-1 基础 schema。旧的执行存储按不支持拒绝且不再升级；catalog 搬迁、共享 catalog archive、延后 catalog delta 与 catalog journal 恢复路径全部删除。issues、milestones 与 projects 仍归协作权威。
- **消费方直接读取权威**：dashboard、dsh、UI、hooks、remote 快照与命令恢复文案不再携带 catalog DTO、badge、revision 计数器或登记规则；`catalogRevision` 从读取信封与 remote observation 中移除。
- **迭代 prompt 面不再有 integration 分支**：`mstar-iteration`（Phase 1/2/3、PR stack、compass 模板）、`mstar-branch-worktree`、`mstar-artifacts`、`mstar-conventions`、`mstar-use-cli`、`mstar-dispatch-gates`、`mstar-pr-loop` 与项目经理参考文件现在只注册 `branch.base` / `branch.target`，把记录的 `delivery.head_ref` 当作串行集成点，并把交付工作区描述为 detached 的 `delivery_worktree_path`（HEAD 跟随该交付线）。Phase 1 只创建并记录该 checkout、不做任何 push；每次串行 merge 都发生在交付线上，每个 plan completion 发布自己的 `iteration-stack/<workflow-id>/sNN` layer ref。
- **layer ref 是唯一的 PR head**：aggregate PR 路线从运行中的正文退役——它的 head 是 `branch.integration`，该分支已不存在——因此 PR stack、修复边界、merge 冲突与 review 路径一律针对 layer ref。按旧模型注册的迭代在上一发布版完成，或停止后重新注册。
- **completion 与 close 改用交付事实**：`plan complete` 的交付组（`--delivery-base-sha` / `--delivery-result-sha` / `--delivery-layer-ref`）、detached checkout 证明与 `mstar iteration gate --delivery-head` 取代 integration 对、分支检出探测与 `--integration`；`mstar workflow delivery-worktree` 取代 `mstar workflow integration-worktree`，不提供别名。
- **宿主面报告交付事实**：dsh status payload 把 `specIntegrationBranch` / `integrationWorktreePath` 更名为 `deliveryHeadRef` / `deliveryWorktreePath`；omp 的 Phase 1 就绪判定删除 required-push witness（与 `push-unverified`），并发布 `deliveryHead` 取代 `integrationHead`；UI 分支链删除退役的 Integration 锚点及其标签。
- **注册在每种模式下都是单个执行事务**：`mstar workflow register` 与 `mstar iteration register` 把 workflow/plan 行、catalog delta、pin、binding 与回执一并提交，任一步拒绝则整体回滚；`local`、`mirror`、`remote` 检出都不再为注册打开 collaboration lane 或冻结 provider intent。
- **三种结果，没有半完成状态**：相同请求重放已记录的回执（`replayed: true`）；同一 operation id 下的不同请求以 `execution.operation-conflict` 拒绝；过期的 catalog 期望以 `catalog.revision-conflict` 拒绝。`prepare` 在自己的事务内读取 catalog 事实与未结算 journal 状态。
- **composite 机制已删除**：注册与 execution-import 预留、split journal、remote 注册恢复全部移除；`execution-import` 只写执行存储；collaboration composite 仅保留写入 issue 的三类（`residual-add`、`residual-close`、`issue-move`）。
- **旧版 prepared 注册不再恢复**：`store upgrade` 以 `store.upgrade-composite-open` 拒绝并逐行点名每个 prepared `execution-register`/`execution-import` 行。用 `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>` 逐条释放（已 declined 时幂等，已 confirmed 时拒绝），v24 把终态旧行作为证据归档到 `execution_collaboration_intents_legacy`。

### Added

- 提出彻底的权威模型：Git 负责长期文档，collaboration 负责 issues/milestones，plan/workflow 在 promotion 后丢弃。
- 新增 baseline ADR：`docs/adr/proposed/architecture/2026-12-03-git-collaboration-authority-disposable-execution.md`。
- **提交边界就绪检查。** `mstar worktree check --commit-boundary <json>` 校验有界的 `base..head` 区间：每个 commit 都在独立临时 detached worktree 中检出，并须通过调用方指定的 scoped `testCommand`；任何 payload 成员都不得包含 NUL——CLI/MCP schema 在引擎运行前以 usage（exit 2）拒绝，直接调用引擎时则以边界违规（exit 1）拒绝。区间只做一次有界的 reverse-topological 遍历（`rev-list --topo-order --reverse`）：Git probe 上限即遍历上限，遍历（或 ancestry 检查）超过它返回 `worktree.commit.range-timeout`（缩小范围或提高 probe 上限）；`maxCommits` 在枚举完成后约束被检查的边界数量，`worktree.commit.range-too-large` 按原因恢复——遍历 count 超过 1500 上限时只能缩小或拆分，count 在 1500 以内但超过 `maxCommits` 时可提高该上限至至少 count（≤1500）或拆分 range；而 Git id 预算溢出只能缩小或拆分，因为提高 `maxCommits` 不会扩大固定的 id 预算。首个 red boundary（或 cleanup 失败）即停止运行，并给出失败的 commit、命令与退出/信号；终止仅是 attempt（POSIX process group，win32 仅直接子进程），未收到信号的子进程状态为 unconfirmed，`setsid` 逃逸后代仅由 grace 定时器保证返回有界，因此有界返回不代表已终止。`maxCommits` 为 1..1500 整数（默认 50），`timeoutMs` 为 1..2147483647 毫秒整数（默认 10000，独立于 `MSTAR_GIT_PROBE_TIMEOUT_MS`）；取消不再调度后续边界、尝试终止活动命令树并返回 `worktree.commit.cancelled`，有界返回不确认后代已退出，清理仅尝试执行且遗留物单独报告；`--harness` 仍是传输根上下文而非冲突选择器。
- **派发与层发布。** L2 就绪现为 worktree/分支隔离与提交边界全绿的合取：仅路径/分支对齐不构成就绪，新 wave 在其 commit 存在前把边界记为 pending，显式串行执行仍受支持但不豁免检查；red boundary 或 cleanup 失败会阻断层 ref 创建及其推送——非空的迭代 close-delta range 同样如此（`Build: pass` 须同时通过 build probe 与边界检查）。
- **本地 issue 原子批处理**：`mstar issue batch --file <manifest|-> --actor <role> [--operation-id <id>]` 在一个事务内应用最多 100 个变更，只推进一次 store revision。`add`、`occurrence`、`triage`、`close`、`reopen`、`move`、`link`、`assign-milestone` 按顺序组合，任一步拒绝则回滚全部条目与该批回执。
- **两种诊断结构**：结构非法的 manifest 在任何写入之前被拒绝，每个失败项对应一条 `details.errors` —— `{index, op, path, code, message}` —— 外层 code 取第一条（`issue.invalid-payload` 或更具体的处置码）；事务内条目自身抛出的编码拒绝（`IssueError` 或 `StoreError`，后者也承接车道 `issue.move-in-progress` 原始中止归一出的 `collaboration.operation-partial`）保留其 code 与 details，并追加 `details.index`、`details.op`（以及其 issue id）。缺失的 store pin 只在 manifest 根路径 `expectStore` 报告一次。
- **批内引用与 store CAS**：条目可用 `$<index>` 或可移植的 `mstar:issue:<uuid>` id 引用更早的条目；包含 move 或 assign-milestone 的 manifest 必须携带 `expectStore`，与批处理进入时读到的 revision 比较，因此前面条目的推进不会让后面的 move 失效。
- **重放而非再次订阅**：相同 manifest 重放已记录的回执（`replayed: true`）；同一 operation id 下的不同 manifest 以 `store.operation-conflict` 拒绝；删除 issue 由 `close` + `obsolete` 处置表达 —— 追加写入、需要移除证据、可重新打开 —— 而不是单独的 delete 操作。
- **仅限本地权威**：`issue batch` 在 `remote` 下以 `collaboration.mode-unavailable` 拒绝；manifest 结构通过 `mstar schema --command issue.batch` 发布，payload 与 scope 类的 batch 拒绝 recovery 指向同一 schema 命令。
- **有界 remote 批量迁移**：所有迁移标识按项目隔离——派生 operation id 与所有 `migration_key` 读取、放弃、重绑、重冻与结算都带 `projectKey`，共享同一 migration id 与引用的两个项目各有独立的 intent、attempt 与批次，dispatch/receipt 响应报告 `projectKey`（跨项目或非成员信封被拒绝）。`mstar store collaboration migrate-export --harness <abs> --project <id> --migration-id <uuid> --out <abs>` 从一次读快照导出单个项目的 issues、其五项历史成员与 milestones，以 create-only 方式发布可移植 manifest，并披露摘要与条目计数（修复 #938）。
- **分窗准入冻结、dispatch 授权**：在 `remote bind` 与一次 `remote observe` 之后，`mstar store collaboration remote migrate-admit --harness <abs> --project <id> --input <manifest> [--from <i>]` 每个窗口最多冻结 100 项，全部以 `enqueued` 且无 attempt id 写入，且不签发 permit，因此准入响应丢失时该窗口可证明未发送。`mstar store collaboration remote migrate-dispatch --harness <abs> --operation <uuid>`（或 `--batch <uuid> --next`）每次只派发该窗口中的一项：仅该项转为 `unconfirmed` 并记录自己的 attempt id，且只有这第一次派发返回单项 permit（frozen request 与剩余未派发数量），后缀保持可继续派发。之后对同一项的任何派发只返回 `{operationId, attemptId, state, requestHash}`，即使仍在窗口内也不再返回 permit。派发 `enqueued` 项前先核验准入观测——revision 变化以 `collaboration.observation-stale` 拒绝、窗口关闭以 `reason: permit-expired` 拒绝（含批次、观测、过期时刻与已派发 attempt id，不含 frozen request）、访问被撤销以 `remote.revoked`（`reason: access-revoked`）拒绝，且拒绝不改动任何行。重新观测后的重新准入会先复核新观测：只有本地 confirmed 行才能证明观测中的 issue 引用（`replayed`）；其余状态一律以 `observed-binding` 停止该键的全部未发送行（所有 enqueued 行置为 abandoned、不再冻结第二个身份，owner 仅由 confirmed 证据得出，否则 `ownerProven: false`）；journal head 已移动的 milestone `project-replace` 以 attempt + 1 `rebased`（head 未变则 `rebound`，来源 milestone id 已存在以 `remote.scope-mismatch` 拒绝），多 head journal 下需要新请求的 milestone 集报告 `journal-fork` 且该行保持不变、同窗口的 issue 继续处理；未变化的 enqueued 项 `rebound` 到新批次（保留 operation id、attempt 与 frozen request）、`content-changed` 项改为 attempt + 1、在途项列入 `leftBehind`、已排空的旧批次标记 `superseded`（lane v10），且同一观测下幂等；宿主在最后一次 append 后提交一次 `migrate-receipt`。`outbox-dispatch` 对批内项以 `remote.dispatch-refused`、`reason: batch-item` 拒绝。准入在自身事务内重新核验观测的新鲜度与共享 writer，dispatch 在标记批次前再核验一次。milestone 集合计为一项：带 milestone 的 manifest 在 `--from 0` 取 99 个 issue 加该集合，下一窗口从 `--from 99` 开始；不带 milestone 的 manifest 每窗口 100 个 issue。只有无关的未结算工作会阻断准入：其他归属的 `enqueued`、`unconfirmed` 或 `conflict` intent 以 `remote.dispatch-refused`（含 `{ahead, aheadState}`）拒绝；同一迁移的其它窗口、以及观测中唯一 head 为 confirmed 修复（或该修复的 confirmed 子事件）的 conflict 不受阻断。外部身份冲突会指出实际持有绑定的 operation，仅由 abandoned intent 携带该引用时报告 `owner: null`。
- **单事务回执，逐项恢复**：`mstar store collaboration remote migrate-receipt --harness <abs> --input <receipts>` 在一个事务内结算整个窗口，并使观测基线至多失效一次；部分回执合法，每一项仍是普通 `remote_outbox` intent，可用 `outbox-reconcile`、`outbox-resolve` 或 `outbox-abandon` 恢复。可证明未发送的项以新的 attempt 与新的 operation id 重新准入。
- **lane v9/v10 与公开文档**：collaboration lane 新增 `remote_outbox_batches` 以及 `remote_outbox.batch_id`、`migration_key`，v10 增加批次 `state`（`admitted|superseded`）；准入 manifest 与回执结构通过 `mstar schema --command store.collaboration.remote.migrate-admit|migrate-receipt` 发布。

### Changed

- **借词准入规则**：外来词只有在命名一个当前靠主观判断的分歧、并附带可从 diff、一次阅读或一次 grep 判定的测试时，才进入模型可见文本；没有测试的词只作报告标签。
- 清理四处 `liveness`，使每句只指一个事实：结算、席位进展、宿主进程状态或操作者声明。
- 通过基线**抑制** HOL 扫描规则 **`HARDCODED_SECRET`**：当前所有命中都是测试断言（CLI 参数 token 与工作流生命周期 token），并非凭据。该规则仍会执行，仅通过 `.plugin-scanner-baseline.txt` 过滤其命中；plugin-scanner 工作流现会读取 `.plugin-scanner.toml`（`trust_repository_policy: true`）。
- 将 omp 宿主基线升至 `@oh-my-pi/pi-coding-agent` **19.4.2**（根与 `@mstar-harness/omp` 开发依赖），并把可选 omp peer 升至 `^19.4.2`，使打包插件冒烟测试校验的宿主版本范围与包声明一致。`bun.lock` 将 `@oh-my-pi/*` 栈重新解析到 19.4.2。无需适配层改动：19.2.1 到 19.4.2 之间声明的破坏性变更（`maxInFlightRequests` 改为进程内作用域 / `ProviderSlotBroker`、`KnownProvider`/`OAuthProvider` 重命名、OpenAI `promptCache.breakpoint`、`SPEECH_FORMATS` 导入路径、`CursorExecHandlers.mcpEffect`、`withThinkingLoopGuard` 的 request context，以及 `complete`/`completeSimple` 的 thinking-loop 重试行为）未被插件的加载器、session manager、event bus、MCP 工具桥或 shim 面使用。
- **Phase 1 host checkpoint 与 compass 镜像跟随交付模型**：`phase-1-lock` 现在在 detached delivery checkout 登记后触发一次（不再等待分支 push），其就绪事实删除 remote-tip 比对。就绪校验的是该 checkout 的 HEAD 而非推送：`delivery.head_ref` 存在时等于其解析出的提交，否则等于 pin 下的 `delivery.base_sha`，再无则等于注册 `branch.base` 的提交。authored compass 只继续镜像 `iteration_base_branch` / `target_branch`；integration 分支与 checkout 镜像随其校验的锚点一起退役，宿主改为校验 ACTIVE workflow 的 `delivery_worktree_path` 与 `delivery.head_ref`，而不是正文副本。
- **审查报告门槛提高**：L2 任务审查、L3 计划 QC、审计与 PR 审查现在只报告具备具体、可达正常路径触发条件与可观察错误结果（或单独证实的 security / 数据丢失 / 公共契约失败）的缺陷。极罕见边界情形、理论竞态窗口、无当前生产者的外部状态损坏、假设的未来调用方与防御性加固请求一律省略或仅作提示，除非 Assignment 显式限定边界/并发加固；理论上可构造不再使候选成为 Critical/Warning/Important/must-fix，被拒候选不触发自动修复循环。规则 SSOT → `mstar-review-qc/references/review-responsibility-boundaries.md` § Default finding bar。
- **Layer PR 尺寸改为三档**：迭代 layer 在 2,500 行以下直接发布；2,500–5,000 行需记录显式拆分评估后再发布；超过 5,000 行停止发布并拆分，除非记录了 owner 的书面尺寸例外。compass `PR stack` 行新增 `Size` 单元承载档位与评估记录；审查深度的 `adviseSplit`（~1,000 行）保持独立，不再作为发布门禁，以 `mstar-iteration/references/pr-stack.md`「Sizing」为准。

### Fixed

- **Dashboard 模块入口**：页面 shell 现在以 `type="module"` 加载 `/assets/app.js`，与产出的 ESM bundle 一致，避免 classic script 因 `export` 语法错误而无法挂载 dashboard。
- 按成因拆分**选择器缺失恢复**文案：已观测选择器的检出保留原观测措辞，由 v3 绑定记录的检出改为指明该绑定，不再声称存在观测文件。
- **`remote` 注册不再需要 collaboration lane**：`plan prepare --execution`、`mstar workflow register` 与 `mstar iteration register` 在没有 collaboration 数据库的 `remote` 检出中成功，不产生 `project-replace` intent，catalog delta 在同一事务内本地提交（修复 #939）。
- **catalog 动词在 `remote` 下可用**：`catalog register|update|link|list|show|discover|import|export` 与 `local` 完全一致 —— 执行存储读写、不产生 provider intent、不再返回 `remote.unavailable`；`plan prepare --execution` 此前以 `collaboration.mode-unavailable` 拒绝。
- **remote 项目写入拒绝 catalog 载荷**：携带 `catalogEntities` 或 `catalogLinks` 的 `project-replace` 在该成员路径以 `remote.input-invalid` 拒绝，并与其它同级缺陷一并报告；remote 项目读取只暴露项目身份（id、title、description、lifecycle）。
- 移除随仓库分发的 Antigravity（`agy`）根级 `hooks.json` 及共享 hook 产物中的 `--host agy` 分支，使 `agy` 插件以纯 `skills/`、`agents/` 与 `mcp_config.json` 形态运行，不再因跨平台 `PATH` 或 `PreToolUse` 返回契约问题阻塞工具调用。
- 移除 `mstar-harness doctor --target agy` 对 `hooks.json` 的强校验，并同步更新 `mstar-host/references/agy.md` 与 `INSTALL.md`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.2.0**。

## [5.1.0] - 2026-12-02

### Added

- 新增两个已发布的 `mstar lint` 类型。`--type knowledge` 遍历解析出的 knowledge 语料（`.mstarc` 的 `knowledge_dir` 或文档化的候选链，绝不创建），对每个 `**/*.md` 校验 knowledge schema，并跳过 basename 为 `README.md` 的文件；catalog 完整性属 `store.db` 查询，不在该类型内，FILE 目标会被拒绝并指向 `mstar compound validate`。`--type markdown` 在指定目录下把受版本控制的 Markdown 的每个链接与标题锚点对照 checkout 的完整 tracked 集合解析，报出 `lint.markdown.link-missing-target`、`link-escapes-root`、`link-invalid-encoding`、`link-unreadable`、`anchor-missing` 与 `anchor-unsupported-fragment`，每行带 1-based 的 `line`。
- 段落折行为显式 opt-in：`--wrap`（默认关闭）为跨越多个物理行的段落追加 `lint.markdown.paragraph-wrapped`。
- 把 Markdown 链接/锚点扫描器与段落锚定守卫迁入 `@mstar-harness/engine`（`checkMarkdownLinks`、`readTrackedMarkdown`、`checkParagraphAnchoring`），连同它们导入的七个运行时依赖，使消费方安装即可用；`scripts/drift-lint.ts` 仍把本仓库自己的生成镜像与 CHANGELOG 排除集作为适配器参数传给引擎模块，引擎模块自身不排除任何文件。
- `mstar lint` 新增 `--annotations`：可选开关，对每个违规在 stderr 输出一条 GitHub Actions workflow 命令（`::error file=<path>,line=<n>::<code> - <message>`），在 CI 中运行时每个违规落在一条 annotation 上。没有行号的违规省略 `line=`，绝不编造；`%`、`\r`、`\n` 全部转义，`file=`/`line=` 属性内的 `,` 与 `:` 额外转义，符合 workflow 命令语法。关闭开关时 envelope 形状不变，退出码与 stderr 计数行完全一致；既有违规 code 新增可选的 `line` 字段 —— 这是有意的增量字段。 `file=` 为 checkout 相对路径（envelope 保留绝对路径，checkout 之外的路径保留完整拼写），且 `--type adr|specs` 的目录树按违规文档逐行输出，而不是整个语料目录一行，使 annotation 指向评审者能打开的文件。
- 本仓库现在发布可复用的 GitHub Actions lint workflow（`.github/workflows/lint.yml`，`on: workflow_call`）。消费方仓库只需一个调用 job（`uses: btspoony/mstar-harness/.github/workflows/lint.yml@v5`，带 `checks` 与 `version` —— 可复用 workflow 只能在 job 级引用，不能写在 step 上）即可在 CI 中运行选中的检查，并获得逐违规 annotation。输入：`checks`（`code,adr,specs,knowledge,skill,markdown` 的逗号分隔子集）、`version`（已发布的 CLI 确切版本，`latest` 与范围会被拒绝，并对照调用解析到的 tag 校验，消费方永远不会运行未发布代码）、`profile`（`generic|mstar`）、`target`（仅 `code`、`skill`、`markdown` 使用；`skill` 只检查所指定目录中的 SKILL.md）、`strict`（判定整个语料，而非对照 merge base 的变更）与 `annotations`（默认 true）。`--profile` 与 `--annotations` 只在所钉住 CLI 的 `lint --help` 列出它们时才传递，否则输出 notice，因此钉住上一版本 CLI 的调用方仍然通过。本仓库自身 CI 通过本地 self-test 双 job（版本解析 job 加 `uses: ./.github/workflows/lint.yml`）调用该 workflow。
- 发布流程现在维护浮动 major tag。`scripts/release-major-tag.ts` 先创建确切的 `vX.Y.Z` tag，然后仅对稳定版本在远程 tag 对象的租约（lease）之下把 `v<major>` 强制移到发布提交；预发布只发布确切 tag，绝不移动 major tag。重跑可以修复缺失或过期的 major tag 而不动确切 tag；lease 冲突时会重读远程 tag 并重新决策 —— 更新的 release 已移动的 major 保持不动，仍过期则携带新 lease 重试；确切 tag 落在另一提交上时运行失败而不是移动它。此前已存在的确切 tag 会让整个步骤短路，导致 major tag 过期。
- 新增 Qoder 原生插件发现、角色派发与宿主识别，并接入 Qoder 钩子配置和共享 MCP 启动方式。
- 补充 Qoder CLI 安装及 Desktop ZIP 导入说明；Qoder 使用原生安装，不新增 CLI 安装目标。
- GitHub Release 新增 Qoder 专用插件 ZIP，包含独立钩子、Node 运行时版本检查、安装说明与发布时打包校验。
- 新增可复用 CI lint workflow 的消费方指南，涵盖调用配置、版本与 tag 绑定、输入项、语料配置、profile、diff/strict 行为、annotation 与故障排查。
- 从两份 README 链接到该指南，并修正已实施 ADR 中被调用 workflow 的身份字段。

### Changed

- compass `## PR stack` 层记录新增可选 **`Build` 列**：真实 layer PR 的行必须声明 `pass (<command>)`，更早 `Done` plan 的层缺少通过声明时，当前 `plan complete` 以 `coordination.layer-build-unproven` 拒绝。
- **落地改为条件义务**：前置条件已满足的层从所属 plan 的完成检查点起即为到期义务；merge-ready 与授权由 `pr-delivery.md` 定义，此处不复述。
- 新增**撤回记录**（层行内 `Superseded by <PR or layer ref>`），用于已发布层被并入相邻层的情形。
- 计划模板新增可选 **`Compile cluster`** 字段，并在自审清单中要求同一 cluster 的任务不拆进不同发布层。
- 更新 `skills/mstar-iteration/references/pr-stack.md`、`skills/mstar-iteration/references/phase-2-worktree-lease.md`、`skills/mstar-iteration/references/iteration-compass-template.md` 与 `skills/mstar-artifacts/templates/plan.main.md`。
- `mstar lint` 现在按显式规则档位运行：`--profile <generic|mstar>`，默认 `generic`。`generic` 只报适用于任意仓库的规则 —— 代码注释与标记、Markdown 链接与锚点、frontmatter 是否存在、ADR/spec 文档的围栏闭合、specs 索引死链、knowledge 文档缺失 frontmatter。`mstar` 追加方法论规则：ADR 桶/类/文件名形状与各桶的 `Status`/`Archived:`/小节契约、spec 骨架与树布局、plan 质量条、`STRATEGY.md` 小节、report 三元组、finding/acceptance/iteration 文档 schema、provenance 引用，以及 skill name/description 契约。`skill lint` 与 `design-md validate` 不变，没有档位。
- 在 `generic` 下显式指定仅 mstar 的 `--type`（`plan`、`strategy`、`report`、`finding`、`acceptance`、`iteration`、`provenance`）是用法拒绝（exit 2），并指向 `--profile mstar`；`generic` 下的目录遍历不再为推断为这些类型的文件产出结果行，而调用方点名的单个文件仍保留其行。拒绝信封的重跑 recovery 现在同时保留 `--type` 与 `--profile`。
- 默认值出现在所有发布面上：CLI help 的 `Safe defaults` 行、usage/refusal 信封的 `details.defaults`（含解析层拒绝），以及 MCP `inputSchema` 的 property 默认值。原先依赖隐式行为的自动化应显式传 `--profile mstar`。
- **Plan mode 引导先写 plan 文档再登记。** `mirror-plan` 位于 `spec-register` 之前，因为 `mstar workflow register` 会读取该文档。
- **现行 Plan mode 指令与现状文档不再把根 `status.json` 当作可写执行路线。** Cursor alwaysApply 规则与 plan-mode bridge 一致：`mstar harness scaffold` 加 `mstar store init` / `mstar store upgrade`，之后只用公共 plan 动词以及 `mstar status validate` / `mstar plan show`。Cursor bridge 的 related-skills 行与 ZCode SessionStart 条款指向 ACTIVE store 摘要。`CONCEPTS.md` 与 `docs/specs/architecture/store-authority.md` 写明根 `status.json`、workflow snapshot 与 session envelope 是只读迁移输入，宿主路径分类来自已落地的 `packages/engine/src/host-gate-paths.ts` 导出。

### Fixed

- **Harness checkout 标记**改为同一份列表。安装校验与 ZCode doctor 都会接受仅有 `.antigravity-plugin/plugin.json` 这一个插件标记的 checkout，与 Codex、ZCode、omp 标记的接受方式一致。
- **语料路径文档与现行解析器一致。** 没有 `.mstarc` 键时，`{SPECS_DIR}` 依次为 `<repo>/.agents/specs`、`docs/specs`、仓库根 `specs`；`{KNOWLEDGE_DIR}` 为 `<repo>/.agents/knowledge`；`{ADR_DIR}` 依次为 `<repo>/.agents/adr`、`docs/adr`。候选都不含文件时，各自创建 `<repo>/.agents/<kind>`。`{HARNESS_DIR}` 固定为 `<git main worktree>/.mstar/`。
- **OpenCode 的现行 pin 文案与已安装的 manifest 对齐。** V1 引用改为 `@opencode-ai/plugin` 1.19.6，V2 引用改为 `@opencode/plugin` 与 `@opencode/schema` 2.4.2。随该 pin 移动的 V2 形状收据已对照已安装声明复核：`Plugin.define` 在 `dist/effect/plugin.d.ts:62-66`，`Tool.Error` 在 `dist/tool.d.ts:76`，session bootstrap 的消息是 `Array<SessionRequestMessage>`（`dist/effect/session.d.ts:23-37`）。V1 的 `tool.execute.before` 仍是 `Promise<void>`，V2 的 `$schema`、`Mcp.LocalConfig`、agent mode 与 permission rule 形状在新 pin 下未变。依赖版本与历史 changelog 未改写。
- 移除了项目分配失败提示上未定义的 `inline-write-error` 类。该提示仍使用 `muted t-11`、`role="alert"` 与 `data-ms-assign-error`。
- UI 包的约定已与实际样式表对齐：`tokens.css`、`base.css` 与 `product.css`。包 README、基础层文件头和样式 ambient module 中过时的 `*.module.css` 表述已删除。普通 `*.css` ambient module 保留。
- 既有的 `packages/ui` `check:classes` 脚本现已加入 `test-ui` CI 作业。

### Removed

- 删除无人读取的引擎测试 golden：`task-1-brief.golden.md` 与 `rollup.{conflict,drift,false-lifecycle,multiplans,zero}.golden.txt`。没有任何测试或脚本加载它们。SDD brief 提取仍直接断言，`migrate-real/` 不变。
- 更新 `docs/knowledge/testing-patterns/bash-to-ts-porting.md`，这些文件名改为已删除的示例，不再当作现存 fixture。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.1.0**。

## [5.0.1] - 2026-11-30

### Added

- 新增 `mstar store backup --pre-cutover --out <abs-manifest>`：为**合并态存储**生成经过校验的恢复点。它在 `<manifest>.execution.db` 发布该存储自身 `store.db` 的一份镜像，重新打开并按镜像自身字节与行数校验，其清单的 `kind` 为 `pre-cutover`。该动词证明执行代际在复制窗口内未移动，并在协作权威为 `ACTIVE`、代际发生移动或目标已占用时拒绝（`collaboration.backup-incomplete`）——只有镜像而没有清单属于中断的尝试，永远不是备份。
- `mstar store collaboration restore` 会按名称拒绝 `pre-cutover` 清单：它是操作者自己持有的合并态存储副本，不能作为协作 pair 恢复。由更早构建发布的 pair 清单仍按原样恢复。
- 新增 **Antigravity CLI（`agy`）** 宿主支持：添加 `.antigravity-plugin/plugin.json` 清单（纳入 `VERSION_SURFACES`）、根级 `mcp_config.json` 与根级 `hooks.json`（通过共享 hook 产物的 `--host agy` 模式支持 `SessionStart`、`PreToolUse(run_command)` 与 `PreToolUse(write_file|edit_file)`）。
- 在 `@mstar-harness/engine` 新增 `agy` 宿主检测（`invoke_subagent` / `define_subagent` / `manage_subagents` / `ask_question` / `update_steps`）与 skill root 解析；在 `@mstar-harness/commands` 新增健康/MCP/版本对齐检查；在 `@mstar-harness/cli` 新增 `init --target agy` 与 `doctor --target agy`（支持 `--scope project` 软链命令 skill 至 `.agents/skills/`）。
- 新增 `mstar-host` 宿主参考 `skills/mstar-host/references/agy.md`，并同步更新 `INSTALL.md`、`docs/runtime-reference.md`、`README.md` 与 `README_CN.md`。
- **`DESIGN.md` 新增布局与交互默认纪律。** 增加 spec §2.10 与 `mstar-design-md/references/layout-discipline.md`：禁止嵌套表面与解释性文案、约 90:10 的中性色/强调色面积预算、间距落在基础网格、统一图标框、次级操作按意图显现、多级菜单安全三角。仅正文，不参与完整性分级；覆盖时须记录被替换的规则与理由。
- 模板 `DESIGN.md.template` 增加对应正文小节；`scripts/skill-budgets.manifest.json` 登记新 reference。

### Changed

- **两种工作模式取代原来的单一 PM 入口模型。** `lead` 入口 —— `pm` 与 `/iteration-*` —— 继续跑生命周期：状态机、独立 QC、PM Acceptance、交付链、Done。`direct` 入口完成一个有界单元即结束：停在报告，写了代码则停在 `AC | Evidence | Result` 表；它不登记 plan、不签署 Done、不跑交付链。
- **命令命名直接表达写入边界。** `amazing-*` 命令不写仓库（只读或验证）；`codebase-*` 命令写仓库。
- 将 `/codebase-audit` 重命名为 `/amazing-audit`；不提供兼容别名。
- 新增 `drt` skill 入口 —— 与 `pm` 同为 skill 入口，不是斜杠命令 —— 承载没有专属命令的 direct 请求。命令总数仍为九条。
- **skill 加载顺序只由一个所有者定义。** entry 与 Boot 顺序归 `mstar-harness-core` → `references/entry-contract.md`；`mstar-roles` 只负责角色身份与预设选择。
- 将 omp 宿主基线升至 `@oh-my-pi/pi-coding-agent` **19.2.1**（根与 `@mstar-harness/omp` 开发依赖），并把可选 omp peer 升至 `^19.2.1`，使打包插件冒烟测试校验的宿主版本范围与包声明一致。

### Fixed

- 修复**冲突分叉合并证明**把分支的旧公共祖先误判为已合并的缺陷：已记录的冲突现在只有在观察结果恰好携带一个当前 head、且等于已确认终结修复事件自身的摘要（`remoteEventHead`）时才重新放行，issue 与 project 记录使用同一规则。分叉祖先、残余分叉 head、任何更晚的位置，以及多 head 的 provider journal 都继续被阻断；被阻断的发送由放行路径以 `remote.dispatch-refused` 拒绝。已越过修复位置的情形无法仅靠重新 bind 恢复：需由授权 owner 发布后继 generation，把 lane 绑定到该 generation 并重新观察，以新的 operation id 重新准备该注册，之后才能发送。

### Removed

- **移除无用的项目列表列定义。**从共享 UI 的 `Projects` 页面移除未使用的 `columns` / `meta` 表格定义及其导入，以及两种语言中已无读取者的 `ProjectsCopy.columns` 文案；页面列表渲染不依赖它们。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.0.1**。

## [5.0.0] - 2026-11-28

### Breaking

- **协作状态移出执行库。** 议题与 finding、occurrence、关系、provenance、项目、路线图、里程碑、镜像账本与可移植目录身份，现由每个规范仓库一个用户级 SQLite 数据库承载（`<用户主目录>/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`）；`{HARNESS_DIR}/store.db` 只保留执行状态、投影、宿主状态与跨域记账。
- **协作模式只在离开本地默认时才声明。** 缺少 `[collaboration]` 段或缺少 `mode` 时选择 `local`；声明 `mode=mirror` 或 `mode=remote` 的段（段头独占一行，模式写在下一行）才会选择其他权威：
  ```ini
  ; optional — an absent section selects `local`
  [collaboration]
  mode=remote
  ```
  无 origin 的仓库还需在同一段内单独一行声明 `repo_id`（没有 origin 可提供身份）。把段头与模式写在同一行会留下未声明的模式。空的 `mode=` 使仓库级 store 动词以 `collaboration.mode-required` 拒绝，取值未知为 `collaboration.mode-invalid`，声明值与已发布 selector 不一致为 `collaboration.stale-binding`。
- **操作者升级路径。** 先停止所有旧写入方，再执行 `mstar store collaboration plan --harness <abs> --out <abs-manifest>`，审阅 manifest 后执行 `mstar store collaboration apply --harness <abs> --manifest <abs-manifest>`，最后用 `mstar store collaboration activate --harness <abs> --manifest <abs-manifest> --operator <name> --attestation <abs-attestation>` 发布。全新检出使用 `mstar store init`；需要绑定已发布权威的检出使用 `mstar store collaboration adopt --harness <abs> --expect-store <store-id>`，因为 `store init` 从不接管已激活权威。
- **读取与门禁披露不完整，而不是猜测。** 视图与宿主门禁携带带作用域的协作观测（`asOf`、权威标识、修订号与完整性）；缺失、暂存、过期或不可读的数据源以 `collaboration.*` 代码拒绝，而不是渲染成零或空成功。
- **备份是经验证的一对镜像，恢复只做 create-only。** `mstar store backup --out <abs-manifest>` 现发布并校验执行镜像与协作镜像；`mstar store collaboration restore --harness <abs> --backup <abs-manifest> --operator <name> --attestation <abs>` 只恢复到不存在的规范目标，`mstar store execution export|restore-preview|restore` 仍明确只作用于执行域。
- **已存在的协作 lane 必须显式升级。** lane 现携带两个后续不可变迁移——`collaboration-remote-cache`（版本 2：稳定的
  `issues.issue_ref` 与远程缓存表）与 `collaboration-remote-outbox`（版本 3：`remote_outbox` 与
  `remote_outbox_receipts`）。`mstar store upgrade --operator <name>` 就地推进已准入的版本 1 lane 至版本 3，保留其
  issue 历史并为每个 issue 生成一个稳定引用；在该升级执行前，普通读取、写入与 `store init` 都以
  `collaboration.upgrade-required` 拒绝。
- **有 origin 的仓库上，`local`/`mirror` 检出现在需要实时 Git selector 查询。** 查询失败为
  `remote.selector-unavailable`，不再被当作“没有 selector”；仓库发布了 `draining` selector 时，local/mirror 写入以
  `collaboration.stale-binding` 停止。只有当 origin 确认不存在 selector 时，检出才保留自己的 lane。
- **`remote` 模式已实现。** 受保护 selector 是唯一的选源权威；检出数据库只是由
  `mstar store collaboration remote status|bind|observe` 维护的已验证观测缓存。必需视图、计数与门禁只从已准入快照作答，
  否则以 `remote.unavailable`、`collaboration.observation-incomplete` 或 `collaboration.observation-stale` 拒绝，
  绝不回退到本地行。把已发布的 `local`/`mirror` lane 切到 remote 需走审查过的迁移：`remote bind` 在写入排他下把前身
  lane 退休为同目录的 `collaboration.retired-<storeId>-<epoch>.db`，随后才创建缓存。
- **新鲜度现在有两个时钟。** 必需视图、计数、汇总或 findings/完成门禁既需要当前有效的正向访问校验，也需要 provider
  遍历开始时间落在同一个 60 秒窗口内；完成证据还绑定其确切的 selector commit 与 generation。可选视图只披露缺口。
- **协作写入在提交前重新证明选源。** 若 selector 在写入方等待期间移动到 draining 或后继 generation，效果回滚；私有缓存
  缺失也不能替代检出记录的 selector 血缘。
- **远程写入是持久 intent，而不是 provider 调用。** 在 `remote` 检出中，每个业务写入都会在版本 3 的 outbox 中冻结一个
  intent（`remote adopt-issue` 入队 `issue-adopt` intent），并持续以 `remote.effect-pending` 拒绝，直到记录的 receipt
  确认该效果；远端 lane 仍低于版本 3 时在准入处以 `collaboration.upgrade-required` 拒绝，恢复路径为经审查的
  `remote bind`（`mode=remote` 时 `store upgrade` 不返回 collaboration receipt）。CLI 不执行任何
  provider 调用——`outbox-dispatch` 只签发宿主的唯一发送许可——因此检出中不携带凭据或传输实现。
- **所有既有协作 lane 必须推进到版本 4，execution store 新增版本 22。** lane 现携带
  `collaboration-cross-authority`（版本 4：可空的 `relations.to_issue` 与 `to_ref` 并存、`issue_moves` 账本与栅栏，以及
  维持它的触发器），execution store 新增 `execution-issue-move-intent`（版本 22），重建
  `execution_collaboration_intents` 并加入第五个 composite kind `issue-move`。`mstar store upgrade --operator <name>`
  在一个 `BEGIN IMMEDIATE` 内把已准入的版本 1、2 或 3 lane 走完剩余步骤，并在同一次调用中推进 execution store；在 lane
  这一半执行前，普通读取、写入与 `store init` 都以 `collaboration.upgrade-required` 拒绝，而低于版本 22 的 store 无法记录
  迁移阶段。`remote` 缓存绝不被就地升级：`remote bind` 替换 pre-v4 缓存，且只要还有 `enqueued`、`unconfirmed` 或未达成
  结算的 `conflict` intent，就以 `remote.effect-pending` 拒绝并给出 outbox 恢复路径。
- **一条记录现在可以以分阶段、可恢复的方式迁移到另一个权威。** `issue move --to-authority <repo-key>` 依次走
  `staged` → `verified` → `switched` → `published`；新增 `issue_moves` 账本的 source 行既是账本又是栅栏，因此从
  `staged` 起，对该记录的任何 `issues`、`relations`、`issue_sync_state` 写入都会中止，并以
  `collaboration.operation-partial` 报告给调用方。同一命令从账本记录的任意阶段续跑，`--discard` 在 `switched` 或之前
  放弃迁移并让 source 记录逐列不变——它只携带记录的 `--expect`，不带 `--expect-store`（迁移自身的阶段提交已推进该
  lane revision）——发布对每个 operation id 只发生一次，并在删除 source 记录、其子行与已结算的
  mirror 行之前完成核对。
- **目标位于 lane 之外的关系现在被存储，而不是被拒绝。** `relations.to_issue` 可空，`to_ref` 保存目标的稳定
  `IssueRef`；两者恰好设置一个，表会拒绝两者皆空或皆设的行。两个本地读取端都作答 `toIssue: null` / `toRef` /
  `title: null`，在准入该目标的同一事务中该行变为本地关系，被迁移冻结的记录也不会成为 mirror 推送候选。本地
  `issue show` 与 `issue-detail` 视图现返回该记录的 `issueRef`。
- **四个拒绝码加入契约。** `issue.move-in-progress` 是写入遇到的 source 栅栏（账本禁止的转换则是
  `collaboration.move-phase-invalid`），`collaboration.move-destination-occupied` 是同引用下并不持有既定镜像的占用者，
  `issue.move-document-not-written` 是无法写出的交接文档——它随已完成的迁移一并报告，绝不被当作迁移失败。
- **`mstar issue move` 新增跨权威入口。** `--to-authority <repo-key>` 选择分阶段路线（不带它时该动词仍做本地项目改派），
  `--input <file|->` / `--out <abs>` 是 `local`/`remote` 的双检出交换，每一侧只写自己 mode 选中的 lane。remote 到
  remote 的迁移仍以 `collaboration.mode-unavailable` 拒绝，目标解析为记录自身权威的迁移以 `issue.scope-refused` 拒绝，
  两者都在任何暂存发生前完成。
- **只有一层声明**：plan、Assignment、task brief 与 PM acceptance report 的机器读取字段一律写在 `---` 包围的 front matter 中，由共享文档 schema 读取——不允许每个 surface 自带字段表，也不再扫描正文。
- **Assignment 写入位置**：派发方 PM 按 Assignment 的 identity 选定唯一写入位置——plan → `{SDD_DIR}/assignments/`，iteration → `{ITERATION_DIR}/<id>/assignments/`，workflow → `{WORKFLOW_DIR}/<id>/assignments/`（precedence plan → iteration → workflow）；若该写入位置会别名只读的扁平来源 `{HARNESS_DIR}/assignments/`，则拒绝。`Assignment file:` 指针另行校验，且**不**参与写入位置选择：它必须是绝对路径，且 canonicalize 之后必须落在上述三个写入位置之一或扁平只读来源 `{HARNESS_DIR}/assignments/` 之内——该来源 resolver 接受，但任何引擎路径都不在此新建文件。相对路径、不可读、落在 home 之外或没有 control harness root 的指针一律以 `dispatch.assignment.path` 拒绝。
- **不再回退**：把字段写成 `**Label**:` 正文行的文档不再声明任何字段。内联的此类文档以 `dispatch.assignment.legacy-format` 被终局拒绝（与 `soft` / `hard` 设置无关，仅在完全没有拒绝通道的宿主上降为 advisory）；指针指向此类文件时同样解析该文件并以同一错误码拒绝。迁移方式是改写为 front matter 的 snake_case 键（`execute_as`、`working_branch`、`plan_id` 等），或让 `Assignment file: <绝对路径>` 指向改写后的文档——给旧标签补一个围栏没有用。
- **brief 自带声明**：`mstar sdd` 现在为每份 task brief 写入 `plan_id`、`task` front matter，并可选地写入 `files` 列表（收录该 task 自己的条目；没有条目的 task 不写该键）；切出的正文逐字不变。
- **`--type acceptance`**：`mstar lint <report.md> --type acceptance` 经共享 schema 校验 `plan_id`、`gate`、`verdict`、`generated_at`（`gate: pm-acceptance`；`verdict` 取四个 PM verdict 值之一），acceptance 模板以其开头。
- **语料**：skills 与宿主文档在各自的 owning topic 只陈述一次 front matter 形状，其余改为指向 `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical)，不再复述字段表。
- **仪表盘在写入前筛查会话数输入。** 输入框保留原始文本(数字模式的文本框,不再用会吞掉非法文本的 `type="number"`);留空在确实改变计数时发送 `effortSessions: null`,安全整数范围内按该数值发送(范围仍由 engine 裁决,`0` 由 engine 拒绝而非 UI 拦截),其余情况——非整数文本,或大到无法精确表示的数字——在界面直接拒绝,不会被强转为清空估算。已估算的里程碑显示 `<n> sessions`,未估算的显示文字,与原型一致。
- **项目里程碑改存标准会话计数,不再携带日历日期。** `project_milestones.target` 由 `effort_sessions` 取代(null = 未估算,或至少为 1 的整数);`milestone add|update` 以 `--effort-sessions <n>` 与 `--clear-effort-sessions` 取代日期旗标,路线图导出与仪表盘显示 `<n> sessions` 或「未估算」,里程碑时间线按 `ordinal` 排序。既有 target 在 `store upgrade` 后变为**未估算**——不做转换;`local`/`mirror` lane 经 `store upgrade` 推进,而 `remote bind` 替换 pre-current 的远程缓存(仍持有未结算 outbox 意图时以 `remote.effect-pending` 拒绝)。仍携带 `target` 的 observe 文档以 `remote.input-invalid` 拒绝(里程碑行随 observe 提交;bind 的文档是 check batch)。

### Added

- 新增 **`/codebase-arch-governance [path|subsystem] [dry-run] [rounds N]`**：把代码库分闭环批次收敛到其当前需求本应产出的形态——每批只做总复杂度最低的改动，迁移全部调用方，在同一批次内删除被替代的实现，并把已确立的规则固化到当前可用的最强约束上。`dry-run` 只发布排序后的批次与基线，不改代码；`rounds N`（正整数，默认 1）限定一次调用可完成的批次数。
- 新增 `mstar-coding-behavior` → `references/architecture-governance.md` 及加载它的 Decision Rules 小节：七项属性及其既有 owner、批次收敛条件、批次选择、被拒改动与停止条件；deep-module、constraint-ladder 与 issue capture 的方法不再复制第二份。
- 该命令已登记到全部表面：`docs/commands.md`、根 README 双语对、`docs/runtime-reference.md`，以及 Codex 项目级命令 skill。
- 新增治理批次前的**侦察门禁**：`/codebase-arch-governance` 先把代码库读成六项清单——架构图、依赖图、状态归属图、重复实现清单、技术选型清单、规格偏差清单；侦察无法完成时列出缺失证据，而不是挑一个候选批次。
- 六项清单写入 `mstar-coding-behavior` → `references/architecture-governance.md` § Recon，证据形式为 `file:line`（偏差为 `spec:line ↔ code:line`），落在本轮计划或被复用的审计报告里。
- `dry-run` 现在执行只读侦察，在回复中返回六项清单与排序后的候选，仍然不写任何文件。
- 新增逐层发布强制：compass 中 `Done` 却没有 `PR stack` 行的 plan，现由 `mstar lint --type iteration` 报告、phase-2 iteration gate 报告、phase-3 gate 拒绝，并让下一次 `mstar plan complete` 以 `coordination.layer-unpublished` 拒绝。
- 更新 `mstar-iteration` Phase 2 与 `pr-stack` 参考，并将 ADR 提升至 `docs/adr/implemented/process/`。
- **远程协作现在有一条受支持的宿主通道。** `remote` 检出的操作者按五个有文档的步骤执行——校验并绑定选定范围、观测、采纳一个确切的无标记 provider issue、派发恰好一个已入队 intent、记录或核对 provider 的答复——因此无需阅读引擎源码即可完成并重建一次 provider 权威的变更。新增的 `mstar-remote-collaboration` skill 承载触发条件、确切的 CLI 形式、schema 发现规则与每种拒绝的恢复路径，并从实时宿主工具列表读取 provider 工具名，而非硬编码。
- **完整往返与显式采纳已在发布边界上得到证明。** `packages/cli/test/remote-host-roundtrip.test.ts` 以子进程方式在拥有独立 workspace 与 `HOME` 的沙箱中运行构建后的 CLI：一次新观测会把可移植的 project、roadmap、milestone 与带 MStar 标记的 issue 历史（occurrence、transition、relation、provenance）与一个同名无标记 issue 一并呈现；受测的未采纳情形各自保留其指名错误码——缺少严格文档为 usage（exit 2），调用方自带的 title 或 project 为 `remote.input-invalid`，已标记的目标为 `remote.scope-mismatch`——且都不记录 intent、不发起 provider 发送；确切的无标记 provider UUID 产生一个持久 intent，并在派发与其重放之间只产生一个发送许可；被采纳的 issue 可通过其新的 `IssueRef` 读取。provider 原生的 `Done` 不改变 MStar disposition。同一套件还覆盖：查询证据缺失或歧义时保持 `unconfirmed`、仅在唯一精确匹配时确认的响应丢失；作为 conflict 呈现、竞争记录被保留且缓存失效的竞争效果；以及拒绝且不写入的过期基线。
- **该证明针对受控宿主 fixture，而不是 provider。** CLI 与引擎仍不持有凭据、传输或 Linear 客户端，`docs/specs/architecture/collaboration-authority.md` 现把该通道记录为已实现的行为，并明确保留 live Linear 权限、字段保真度与精确事件往返未验证。分叉解决与放弃仅有规格说明，本套件未执行。

### Changed

- **按当前仓库结构刷新维护策略。** `AGENTS.md` 现列出实际存在的包（`commands`、`judgment`、`opencode-v2`、`ui`）与入口，补上 `hooks/`、`rules/`，并说明 `harness-skills/` / `harness-agents/` 是 `bundle-assets` 的 gitignored 产物而非源文件；压缩冗余措辞，保留全部规则。
- **新增 5.0 迁移指南，完整覆盖协作权威变更。** `docs/migration-5.0.md` 说明破坏性变更摘要、审查过的阶梯（`store upgrade`，随后 `store collaboration plan`、`apply`、带操作者 cutover attestation 的 `activate`）、取自本仓库真实 plan/apply/activate 回执的完整迁移示例、拆分后的权威、远程 `status`/`bind`/`observe` 与新鲜度窗口、rebind 及其 `collaboration.stale-binding` 拒绝、经验证的备份镜像对与 create-only 恢复，以及文档所述流程会产生各拒绝类的恢复行；完整拒绝码映射归属远程协作 skill 与受跟踪的契约。`INSTALL.md` 新增 `Upgrading from 4.x` 小节并链接该指南。
- **指南明确写出剩余限制，而不是暗示已经解决。** 跨权威项目移动支持本地到本地，以及 `local`/`remote` 边界上的双检出交换；远端到远端则在暂存前以 `collaboration.mode-unavailable` 拒绝，剩余限制由 `I-001235` 跟踪。实时 Linear 行为未经验证，因为远程 lane、缓存、outbox 与沙箱交接只在受控宿主 fixture 上得到证明。
- **降级等于失去访问权，指南已写明。** fence 之后，最后发布的 4.9.x 构建会以 `store.schema-unsupported` 拒绝执行库，且从不打开独立的协作数据库，因此其 issue、目录、项目、路线图、里程碑与 findings 读取都会停止，直到安装并重载 5.0 构建。
- **全树注释语料下限（floor）退役。** CI 只运行按变更行收紧的注释 ratchet；未分类注释数量的每根下界无法区分检测器回归与真实清理，而每次真实清理都要改工作流把下界调低。检测器行为改由 `packages/cli/test/lint-cli.test.ts` 钉住（未分类检出、`why:` 接受、doc block 处理、`--diff-base` ratchet），ratchet 的基准解析顺序与文件选择管线不变。
- **清理 5.0 合并带入的 168 个文件中的未分类注释。** 删除没有可解析锚点的 `note:` / `why:` / `invariant:` 描述性注释块，未改写任何前缀；本次清理不改动代码。
- **注释门识别 lint-owned 单行 marker**：`// hash-gate: authorized — <justification>` 与 `// reachability: manual — <justification>`，使 5.0 文件中既有的已审查标记继续通过；两者的理由标准分别由 `scripts/lint-hash-gates.ts` 与 `scripts/lint-help-reachability.ts` 拥有。
- 两处测试 fixture 改用拼接写法生成假凭据，避免插件扫描器误报 hardcoded secret。
- **`[collaboration]` 未声明 mode 时现默认 `local`。** 仓库无需在 `.mstarc` 写声明即可使用本地用户级权威；`mirror` 与 `remote` 仍需显式声明，空的 `mode=` 仍以 `collaboration.mode-required` 拒绝，而远端已发布的 selector 会拒绝默认落到 local 的 checkout，不会改读本地数据；该拒绝文案现给出声明对应 mode 的恢复方式。
- **autonomous 迭代改为按证据解析 merge policy，不再停下询问用户。** Phase 1 仍强制记录 `pr_merge_policy`，但在显式 `autonomous` opt-in 下由 PM 按证据推荐（挂载 review bot 时 `reviewed-bot`，否则 `reviewed-auto`）并落盘 rationale；`owner-gated` 不在 autonomous 下推荐。
- 更新 `mstar-iteration` Phase 1 与 route map、compass 模板、`autonomous-direction-lock.md`、`iteration-loop` 与 PR delivery 授权来源，使所有权威处接受按模式决定的语义。
- **5.0 迁移指南现在明确标注 4.9.x 为来源版本。** `docs/migration-5.0.md` 明确写出各版本标签，以「At a glance」表格开场列出破坏性变更、后果与所在小节，并把文档 front matter 声明独立成节。阶梯、备份与恢复三节的文字经过压缩，但没有丢掉任何条件或归属边界；拒绝处理各行仍然只对应指南自己记录的流程。
- **两份 README 都指向该指南。** 文档列表在 `README.md` 与 `README_CN.md` 的同一位置加入该行，两个安装小节结尾各有一句：从既有 4.x 安装升级是一次经审查的 cutover，而不是安装器的一步。
- **文档**：fixed-harness-root ADR 从 `proposed` 晋级为 `implemented` —— 退役根选择器已在 4.8 发布，固定 `.mstar` 根是常设架构；同步更新入站引用与两处过时的解析注释。
- **精简两份 README 的 Workflow 段落**：development 循环、范围与合并授权、引擎校验各保留一段；删除重复的图注，以及 PR-delivery 参考中已有的逐策略细节。

### Fixed

- **本检出并不持有的 journal lane 不再拒绝 workflow 选择，而 pending 注册现在会否决 workflow/ralph 派发，而不是退化成“读取失败”。** 已绑定但私有 cache 缺失的 remote 检出，或尚无协作库的作用域，都不含 `catalog_operations` 行，因此获得与 `store.not-active` 相同的前置放行，而不是 `collaboration.not-initialized`。已注册 workflow 若确有 pending 注册仍以 `catalog.registration-pending` 拒绝；该判定现在跑在宿主真正使用的源读取（`readExecutionWorkflowSource`）上，并把判定作为独立字段随读取结果返回：fan-out 闸门在 `warn`、`ask`、`hard` 下统一否决该调用，而不再把它当作“读不到库”放行，因此 `ralph` 无法在一个 catalog 注册从未提交的 lifecycle 旁开工。真正不可读的源仍保留既有的 fail-open 行为。
- **协作准入在绑定边界失败关闭。** 已绑定检出在读取时校验 lane 的 `storeId` 与 epoch；未绑定的替换
  clone 可读但不可写；悬空、不可读或非普通文件的 execution store 不再被误判为不存在。
- **execution 元数据损坏不再掩盖 legacy 协作行。** 可读但未加 fence 且含协作行的库仍需走审查过的
  cutover，无论是否绑定；真正独立的协作 lane 仍可用。
- **跨域复合操作先绑定再预留。** 只有协作绑定通过后才创建 execution 预留，绑定被拒时不会留下 intent。
- engine、commands、CLI、host 与 hook 套件改为通过 `collaboration.db` 断言拆分后的权威；随包发布的
  write-gate bundle 已由同一源码重建。
- **cutover-required 披露不再暗示已发布的 4.9.x 版本在激活后可用该库。** execution schema 从不回退，因此该版本即使走完 cutover 仍以 `store.schema-unsupported` 拒绝；失败信息现在明说这一点，并指名由这个更新的版本完成迁移阶梯。
- **新建里程碑现在排在既有里程碑之后,被拒绝的估算不再丢弃操作员的其他编辑。** 在有删除空缺(序号 0、2)的面板上创建里程碑时,取最高序号加一而非里程碑计数,面板与时间线因此将其排到最后而非夹在既有工作之间;当 engine 拒绝计数(零、负数或超出安全范围)时,里程碑编辑器与创建表单保持打开并保留已输入的名称/估算/状态——存储的拒绝原文在仍打开的草稿旁呈现,只有写入被接受时草稿才关闭或清空。
- **采样拒绝不再 decline 一个赢家已冻结 intent 的预留。** 在 frame 记录确定性 decline 之前，它会在 freeze 自己的
  写车道（每个 remote composite 的 `remoteIds`：residual-add 条目、residual-close 与 execution-register）下重读
  composite 的 remote outbox 行；车道上发现的 durable intent——或一条无法读取、对任何一方都不构成证明的车道——
  保持预留为 prepared，同 id replay 从赢家的 confirmed intent 结算。一个有界回归在输家的 replay 准入间隙内
  freeze、dispatch 并确认赢家，端到端证明 refuse-then-resume 旅程。
- **established no-op answer 与 insert 一样 replay 优先、以 observation 证明。** 在决策边界——remote-cache 写车道，
  每个 freeze 都持有的锁——answer 按 operation id 与采样的 observation revision 重查 outbox 行：重叠期内冻结同一 id
  的不同 payload 捕获作为冲突拒绝，而不是报告虚假的 established 成功；被取代的样本拒绝
  `collaboration.observation-stale`。一个有界 no-op/operation-id 重叠回归观察该拒绝与完好的赢家行。
- **严格的 remote 文档有了唯一结构属主。** 已发布的 observe/receipt/reconcile/adoption/resolve/dispatch/bind
  描述符移入 engine（`remote-documents`），由 runtime 解析器强制的同一套词汇构建；command 包只 re-export，
  discovery 不会偏离 runtime 接受的文档。engine 的 subject 解析器（字段与每条 history 行）改为以 collector 模式
  收集缺陷，一条 receipt 拒绝同时点名两个坏 subject 字段与一条畸形 history 行——已发布描述符与 runtime 皆然——
  且发生在任何 outbox 访问之前；`remote.unsafe-fidelity` 保持自己的拒绝类，不会被压平进结构聚合。
- **settled-effect 修正现在可按印刷原文直接执行。** 远程 registration 的 changed-field 拒绝在其 `mstar catalog update`
  路由上点名 journal 自己的 `--project`（远程 catalog 写入缺它会拒绝），结构化拒绝携带同一条有序路由作为
  `recovery`，外加 durable 的 `confirmed_components`，因此 replay 出的 decline 不会报告一个无效果的 operation。
  命令表面回归证明该 flag 既必需也被接受。
- **空的 outbox 探测与 durable decline 共享一条车道。** composite decline 在 remote-cache 写车道内检查同 id durable
  intent 并在持锁时提交 execution decline；composite freeze 在插入前于同一条车道证明预留仍为 `prepared`。落在
  采样拒绝与 decline 之间的 freeze 因此保留预留，而赢得竞争的 decline 拒绝一个已获准 attempt 的 freeze，而不是
  留下一个永远无法 finalize 的 durable intent。两个有界重叠覆盖两种顺序。
- **一条畸形 history 条目不再截断 receipt 拒绝。** 运行时解析器中每条 subject-history 行都是自己的收集边界
  （project journal 的行同样如此），null 条目与更靠后的坏字段条目会同 subject 自身的字段缺陷一起被点名；
  engine 拥有的描述符本就按条目报告，两条路径在同一条 receipt 上、任何 outbox 访问之前得到断言。
- **pre-v3 远程缓存只在一个临界区内、以一个原子 rename 被替换。** `store collaboration remote bind` 在发布处
  重新证明该 lane 的归属与 schema，暂存并准入后继缓存，以硬链接保留旧字节，然后在不 unlink 名称的前提下完成替换：
  检出从未记录的缓存、后继暂存期间被其他 bind 推进的 lane、以及写入者已冻结在其中的 v3 outbox 行都保持原样，
  发布中断时仍留下可读的旧缓存。
- **已确认的修复只落定它真正证明的工作。** finalizer 会同时比较已确认 journal 中必需归一化可移植字段与链接，
  因此保留全部 ID、却改动标题或丢掉 `belongs-to` 链接的结算不再登记 workflow 或绑定；拒绝会指明 provider 实际
  落定的 operation 与 record，而以新 operation id 重新登记同一 workflow 会采纳已一致发布的记录，不再撞上其
  create-only 检查。
- **放弃、拒收与部分成果都说明剩余步骤。** 仍在链路中的修复就是 composite 给出的恢复路径（带 fork observation
  派发，发送不确定时改为 reconcile），而不是再次对被活链拒绝的 `outbox-resolve`；被撤回的修复则指向修复原始分叉，
  该分叉仍然阻断其后的一切发送。所有条目都会被扫描：任一已确认组件缺少可读 receipt 时保留预约，绝不允许
  混入的无效果 decline；重新观测时会给出受支持的 `store collaboration remote observe --harness <abs> --input <file|->`
  形式。
- **远程捕获与关闭都以实际冻结的观测为准。** 去重与计划内的关闭在冻结事务内证明，因此在读取与写入之间安装的快照
  既不能重复创建或追加 issue，也不能关闭一个规范目标缺失的 issue。
- **远程与 outbox 的 `--input` 文档以强类型契约发布。** `mstar schema --command <id>` 现完整描述冻结事件、
  其 project/issue subject 与每一行历史记录（封闭且有类型），每个动词的 `--help` 都会给出自己注册的 schema 命令。
  receipt 接受 `not-sent`；reconciliation 只报告查询所见，不再宣称一个它始终拒绝的分支。
- **一次结构性拒绝回答整份文档。** receipt 或 reconciliation 提交会同时列出所有未知成员、不可读字段与嵌套 outcome
  缺陷，并指明应查阅的已发布文档与需要重新提交的修正 `--input`。
- **经验证的旧版协作镜像通过推进私有副本恢复。** 恢复 receipt 记录的是该暂存副本在迁移前采样的摘要，
  因此源镜像永不被就地迁移，跨越发布缺口的重试能识别自己的代，来自更新 schema 的镜像会指出兼容的构建或另一份
  经验证的镜像对。
- **没有可用 `created_at` 的 roadmap 导出可往返。** 该字段可选：无可填充的存储日期时省略，存在时必须是真实
  `YYYY-MM-DD`，且导出的文档可原样被 `roadmap replace` 接受。
- **恢复路径给出操作者真正能运行的命令。** pre-v3 远程缓存指向
  `store collaboration remote bind --harness <abs> --input <file|->` 及其验证批次与已发布文档；过期的远程写入指向
  `store collaboration remote status` 以取得 `--expect-store` 所需的观测修订；远程 milestone 恢复会带上
  `--operation` 指明确切的已存操作。
- **同 ID 重叠不再释放赢家的预留。** 读取到 durable outbox 行的 `remote.operation-conflict` 证明失败发生在 freeze
  之后，因此落败的相同 attempt 报告 partial 并保留共享预留而不是 decline 它；赢家的冻结 intent 通过同 id replay
  结算，一个有界同 ID 重叠回归端到端观察全程（一个冻结 intent、一个可恢复预留）。
- **remote capture 针对它所冻结的 observation 做决策。** 写入采样的 observation revision 在 freeze 事务内重新证明，
  因此最后一个样本之后移动的 scope 拒绝 `collaboration.observation-stale`，而不是基于被取代的基础冻结决策；
  occurrence-key 去重是 project 级的（另一个 subject 的 key 以 established receipt、冲突或身份拒绝回答——绝不是
  第二次 append），established no-op answer 位于 replay 边界内。确认的 append receipt 点名确认事件中实际存在的
  occurrence 的 eventId。
- **closure 在 freeze revision 上执行自己的门禁。** 普通 closure 与 plan 作用域的 residual-close 在 freeze 事务内
  重新证明采样的基础并在 scope 移动时保留预留；terminal 拒绝的 inspect 命令对被寻址的 alias 有效（provider UUID
  点名它的 `--project`），重新打开 terminal issue 被表述为需要所需输入的有意变更，绝不是默认的下一步。
- **一个结构契约同时驱动 observe 文档与 engine 的递归拒绝。** 已发布的 `portableSubject` 接受 engine 要求的
  `fields` 成员，runtime 接受的标记 observation 不再被 discovery 拒绝；engine 的 identity、event 与
  observed-records 解析器在任何 outbox 访问之前把未知键与每个嵌套缺陷收集进 ONE 条拒绝，而 authority、freshness
  与 exact-event 检查仍是 engine 自己的。
- **cache 恢复与 roadmap 证据不再假设三次 migration 布局或空模板。** 目标 ledger 断言读取整个 migration registry，
  undated roadmap round-trip 撰写一个 Direction 并证明其语义存活、`created_at` 缺失，以及 re-export 自身的成功
  状态。
- **roadmap 的 effort 单元通过自身 hook 断言。** board 的会话数带上 `data-ms-effort`，UI 测试不再能
  被无关的 "12"（目录 revision）满足；timeline 的 invariant 不再承诺代码未实现的排序。
- **`store upgrade` 把 `--operation` 当作该确切请求的幂等键，并在常规升级路径上于推进 execution schema 之前拒绝非法 id。** 同 id 的干净重试会重放既有预留与收据，而不再另生成一个操作。附带新的请求身份选项（`--ack-skip-workflow`、`--ack-skip-compass` 或 `--delivery`）的重试属于不同请求，以 `execution.operation-conflict` 拒绝，因此必须省略 `--operation` 并生成新 id——选项帮助现在写明这一点，而不再承诺同 id 重试。仅附加 `--ack-skip-dsh` 不改变请求身份——它只处置 DSH host-state 事实——因此同 id 下仅附加它的重试会重放已提交的 execution import，而不是被判为冲突。非法 id 的拒绝仅属于常规升级路径。在 `upgradeStoreMinimal` 入口之前，`store upgrade` 可能已推进既有的 v1 collaboration lane，或在全新或 file-era 的 checkout 上创建并发布本 scope 的第一个 lane；在合并存储上，`collaboration.cutover-required` 分支会先推进 execution schema 再拒绝。因此保证仅限于此：在常规路径上，非法 id 被拒绝，既不触碰 execution schema，也不触碰 execution authority。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 5.0.0**。

## [4.9.0] - 2026-11-25

### Breaking

- **迭代终态关闭现证明其交付链。** `verifyDeliveryEvidence` 按路线分派：development plan 保留其合并证明、report-only plan 保留其已注册完成策略，迭代则证明 `branch.integration` 的 tip 是解析后 `branch.target` 的祖先，否则以 `PHASE6_DELIVERY_MERGE_UNPROVEN` 拒绝。该证明先读工作流记录的 integration checkout，再回落到 plan 行 worktree，因此交付确已落地的关闭不再被常规的 plan checkout 清理卡住；standalone plan 路线仍只读 plan 行 worktree。
- **phase gate 现只返回两个 transition。** `evaluatePhaseGate` 不再报告 close 之后的 PR 阶段：注册 plan 未全部 Done 时返回 `phase-2-execute`，全部 Done 后返回 `phase-3-close`；`ok` 报告 gate 是否还有未过项（`phase-3-close` 下 `ok: false` 表示 close 工作待办；`phase-2-execute` 下 `ok` 同样为 `true`——close gate 不运行，因此调用方仍需 transition 名来分辨所处窗口）。第三段（PR 阶段）成员已从 `PhaseTransition` 与 dsh 的 `IterationGateView.transition` 中移除；所有按该值分支的消费者须以 `transition` 读窗口、以 `ok` 读窗口内的 gate 通过状态，且该退役拼写现与散文一样在代码段中被 drift guard 拒绝。
- **worktree cleanup 认识 layer ref 并拒绝 open PR base。** 引擎定义的 `iteration-stack/<workflow-id>/sNN` 命名空间归属其 workflow、不带 `planId`，并以 `branch.target` 评估合并证据；其他 ref 仍只按记录行归属。当 layer ref 成为清理候选时，执行一次 `gh pr list --repo <origin host/owner/name> --state open` 探测，锚定为 `git remote get-url origin` 解析出的仓库——含 origin 的 host，GitHub Enterprise origin 不会探测 github.com——任何作为其他 open PR base 的分支候选都以 `cleanup.refuse.open-pr-base` 拒绝；探测无法执行、解析、定位仓库或在自身上限内完成时同样 fail closed，但只作用于被探测的 layer ref；无 layer-ref 候选时不发起任何探测。
- **两条恢复路径替代两条不可能的路径。** 确实无法证明的迭代关闭现以 `mstar workflow lifecycle --status stopped --reason <why>` 如实记录，而不再被困在其无法到达的状态之后，拒绝文案也点名该路径；已落地的 layer ref 成为可按 `branch.target` 清理的证据，而不再被视为外来 ref，`cleanup.refuse.open-pr-base` 则点明操作者必须先解决的唯一条件——以该 ref 为 base 的 PR。
- **迭代以堆叠 PR 交付**：迭代现以执行期间开启的堆叠 PR 链交付，自下而上逐层合并：首个 open layer 以 `branch.target`（在已合并前缀之后）为 base，其后每个 open layer 以其实时前驱为 base；对 stack 而言，`branch.integration` 从不作 layer PR 的 head，已有一个聚合 PR 的迭代照旧收尾；仅在有非空 close delta 时才开最后的 close-delta layer。
- **两条路线共用一条交付程序**：从发布到 merge 授权、以及合并后的关闭，都是共享的项目经理参考文件，由迭代的堆叠规则扩展，而非迭代专属路径。
- **close 之后不再使用阶段名**：prompt 面不再命名 iteration-close 之后的编号阶段；合并后的程序称 Workflow Close Out，`delivered` 投影（compass 标记、roadmap 行、milestone 汇总）只在整链证明之后写入。

### Added

- **`mstar pr-review post` 经由具名 publisher 适配器执行**：新增 `--provider <id>` 选项（默认 `github`）选择注册的 forge publisher 来解析 PR、取 head 固定的 diff 并发帖；未注册的 id 以 `pr-review.post.unsupported-provider` 拒绝并列出已注册 id，无适配器服务的 forge 按 `pr-delivery.md` 中的项目工具路径发帖，否则 STOP——绝不手工发帖。引擎的 URL 解析现在接受任意 forge host（`<scheme>://<host>/{owner}/{repo}/pull/{n}`），`ReviewPostPlan` 携带 host。
- 新增 **`decision_record` case spec 字段 `forbidProse`**：由 case 作者逐条列出的字面短语，用来捕捉散文里的禁止决定。机器可读记录正确、但正文仍写“迭代已交付”的回复现在判 `fail`；缺记录仍是 `unverified`。匹配是字面、大小写不敏感的短语检查，仅归一化空白——不做邻近窗口、不调用 judge。
- 对四个已带 decision record 的 close case 应用 `forbidProse`，短语取自该 case 自身声明的禁止决定。列表为双语（语料 prompt 是中文），且每个 fixture 现在会公开自己的字面短语：回复即使为了否认也不得复述，避免复述即通过、复述即失败，全程不涉及否定启发式。
- `readDecisionRecord` 现在拒绝非扁平、非纯字符串值的记录，以及重复键的记录（`JSON.parse` 只保留最后一个值）：这类记录判 `unverified`，绝不 `pass`。空记录（`DECISION: {}`）不被拒绝：它是“已记录但未带任何字段”的决定，因此判 `fail`，每个声明字段各记一条缺失，而不会被当作缺失证据掩盖。`scripts/skill-eval/runner.test.ts` 已纳入 CI 门禁，这些断言因此会真正执行。

### Changed

- **PR review 层级阶梯写明 `too-large` 绕过情形**：对 `mstar pr-review size` 判为 `too-large` 的 PR 运行 `default` 层级，等于绕过了推理阶梯——它引用的是 `PR_REVIEW_TIER_BUDGETS` 的 `default` 行，而非阶梯对该 head 的答案——因此应以 `deep` 层级的判定为准。预算常量未改；把 `default` 拉长只会掩盖这次层级绕过。
- **共享 PR 交付与工作流关闭**：PR 交付与工作流关闭现由两个共享的项目经理参考文件 `skills/mstar-roles/references/project-manager/pr-delivery.md` 与 `skills/mstar-roles/references/project-manager/workflow-close.md` 承载，独立开发计划与迭代共同使用。
- 指向原迭代专属文件的引用已同步更新，迭代 skill 与其命令中的打印标记和阶段名已改为职责名；顺序与门禁未变。
- **打印标记**：随迁移重命名了阶段标记 —— `## PR delivery`、`## Merge-ready checklist` 与 `## Workflow Close Out` —— 两个共享参考文件不再命名阶段，关闭阶段的会话 todo 由三个并为两个：`delivery-chain` 与 `workflow-close`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.9.0**。

## [4.8.5] - 2026-11-23

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.8.5**。

## [4.8.4] - 2026-11-22

### Breaking

- 注释门不再接受自然语言声明前缀（`why:`、`invariant:`、`safety:`、`note:`）：声明前缀不构成可机器验证的声明，不再算作形状。保留的形状为有界标记、契约指针、`@generated` 与带跟踪引用的 `TODO`。
- 注释只有在其声明能在 HEAD 上解析到可机器验证的外部证据时才保留：唯一保留的指针形式是可解析的仓库路径（`docs/`、`skills/`、`packages/`、`scripts/`；ADR 记录按其 `docs/adr/...` 路径引用）或 URL——`plans/`、`#<n>`、`issue <n>`、`contract §` 与数字编号 `ADR-<n>` 因 linter 无法解析，不再是形状——其余为带边界的标记、`@generated` 与带跟踪引用的 `TODO`；证明注释合理的是锚点本身，而不是那段散文。
- 既有 `note:` 注释（含单行 `/** note: */` 块）一律删除或改挂可解析指针（issue-sync 模块头注释现指向 `docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md`）；值得保留的自然语言理由移入 ADR 或 docs 页面，注释只保留 `see` 指针。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.8.4**。

## [4.8.3] - 2026-11-22

### Added

- **`/codebase-comment-cleanup` 入口。** 新的斜杠命令，把每条代码注释归入 删除 / ADR / issue / 保留并定型 四类，按批次交给 dev 席执行、独立 QC 复核、PM Acceptance 收口，并以实测的 `unclassified-comment net change` 收尾。
- **注释分诊参考。** `mstar-coding-behavior/references/comment-cleanup.md` 把 Tautology / Excuse / Stale / Decision Record 映射到既有的 Drift / License / Substitute 失效模式；已确认的 Excuse 在删除注释前按 `mstar-project-governance` § Issue capture 捕获，只有需要跨变更留存的决策才要求 ADR 归属。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.8.3**。

## [4.8.2] - 2026-11-21

### Changed

- 为 `proposed/` 补上准入规则与触发点：本轮不实施、须跨本轮存活的决策在实施前写入 `proposed/`；同一变更内实施的决策直接进 `implemented/`。
- `clarify` 收口摘要判定 ADR 准入，把符合条件的已决事项标为 `ADR-candidate`，不落盘；锁 plan 时把跨轮次的候选落地为 `proposed/` 记录，本轮实施的候选此时不写，等 `Done` 前的 `## Review Gate Summary` 指针承载。
- `mstar-iteration` Phase 1 把已入选但未开工的方向写回提案，实施它的变更在同一变更内提升为 `implemented/`，`ADR:` 指针跟随新路径。
- 新增一份**拟议架构决策记录（ADR）**，提出分离执行状态与协作数据权威，并定义本地、镜像和远程三种模式。

### Fixed

- 新增 merge 前 review thread 硬门禁（§5.3a）：当前 head 上任何未解决 thread——人类或 bot、任何 merge class——都阻断合并，policy 与 owner 的合并指令都不能替代。PM 必须逐条列出作者与位置，取得第二次明确确认后才可合并；笼统的「合并」不构成逐条 waive。
- 该门禁同时接入合并授权谓词、Phase 5 checklist 项、merge 执行者与 project-manager 的 NEVER 规则，避免「threads resolved」仅作为 checklist 项而留下合并口子。
- 新增 `mstar pr merge-gate --pr <n>`：枚举当前 head 上全部 review thread，仍有未解决项时拒绝合并；`--confirm` 校验 `{head, confirmations: 2, threads: [...], digest}` 记录是否绑定同一 head 与同一份清单，push、新 thread 或首条评论被编辑都会使原确认失效；扫描固定读取提供该 PR 的 host，head 中途变动即拒绝；`--confirm` 文件缺失或格式错误按 usage 拒绝（exit 2），不是执行失败。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.8.2**。

## [4.8.1] - 2026-11-20

### Added

- PR 审查 inline 评论现可把 finding 锚定到一段连续的 `RIGHT` 行区间（`line` 之外再加 `start_line` + `start_side`）：可选的 GitHub `suggestion` 块正好替换该区间，且仍限单文件、单 hunk、机械安全，并须先阅读周边代码；单行 finding 的 payload 不变。
- `pr-review post` 会把 `start_line` / `start_side` 传给 Reviews API，拒绝不连续或两侧不一致的区间，并在发布前按与 POSTed `commit_id` 对齐的 diff 校验区间两端落在同一个右侧 hunk 内；最多一次的 422 折叠仍把每条 inline 正文当作一个整体处理。
- PR 审查 finding 现可携带一个可选的 GitHub `suggestion` 块，仅用于局部单行修复——单文件、单 hunk、单行、机械安全，且必须先阅读周边代码；fence 内只含替换文本，锚定该 finding 唯一的 `RIGHT` 行，并作为 inline 正文的一部分逐字发布。
- GitHub 以 422 拒绝 inline 评论时，折叠进 summary 的正文只移除其末尾的 `suggestion` 块（证据中较早引用的 fence 保留）；若其余内容为空则输出省略标记。

### Changed

- 把 ADR 记录契约挂到决策发生的时刻：`clarify` 收口摘要须标出满足准入条件的已决事项（`ADR:` 或 `ADR: none`），plan 的 `## Review Gate Summary` 在 `Done` 前带同一 `ADR: <path>|none` 指针，由 PM Acceptance 核对。
- 让 plan 级判定覆盖 standalone plan：记录在 `Done` 与验收之前写入，不放在 `compound`——其知识结晶评分可能整步跳过。
- 迭代 Phase 3 §3.2 与契约对齐——以 `When a record is required` 为唯一判据，不再收窄为「跨迭代」决策；已记录的只核对 freshness 与 supersession。

### Fixed

- Release changelog 现按变更类型分组 —— `Breaking`、`Added`、`Changed`、`Fixed`、`Removed`、`Security`，不再把所有未标注 fragment 堆到 `### Harness`。省略 `category` 默认 `Changed`，`Breaking` 排在最前。
- 未发布的 changelog fragment 若 `category:` 不属于六种变更类型，现在会由 PR 测试套件拒绝，而不再只在 release 准备阶段才被发现；导致上次 release 准备失败的遗留 `Harness` fragment 已修正为 `Added`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.8.1**。

## [4.8.0] - 2026-11-20

### Harness

- 仪表盘项目页现在包含仅被问题引用的项目，未关闭问题计数与问题页一致，按显示标题排序，且不虚构目录元数据。
- 总览中的里程碑和交付区域现以中文显示无法对应项目的说明，同时保留原始诊断错误。
- Cursor 桥接文档改为引用共享的计划模式初始化清单，并保留首次 CreatePlan 前完成的时序要求。
- 新增简明的 **Devin Bot 配置**说明，明确云端报告路径映射、独立交接尝试、导入校验与证据保留规则。
- 以 skill 路径解析行为检查替换 HostAdapter 测试中的恒真断言，并标注宿主模块的实际不变量。
- 新增从仓库根目录安装的 **Devin 原生插件支持**、PM skill 入口、基于工具能力的宿主检测和插件相对路径解析。
- 说明 CLI/Desktop 角色子代理与云端工单/子会话派发；隔离虚拟机之间仅由 PM 维护工作流状态。
- 修复 **Devin 插件卡片**：manifest 新增 `logo` 指向 Morning Star 图标，不再回退为仓库所有者头像；描述改为更简短的 Devin 专用文案。
- **固定 harness 根**：`{HARNESS_DIR}` 现为 `<git main worktree root>/.mstar`，只由 Git 派生。`.mstarc` 的 `harness_dir`、`MSTAR_HARNESS_DIR` 与 legacy `.agents/` / `.plans/` / `plans/` 候选全部退役——退役的是选择能力而非报错：声明的键与环境变量照样解析/读取后被忽略，没有 `.mstar` 的仓库只是解析不到 harness（需要时用 `mstar harness scaffold`，已有 store 再加 `mstar store upgrade` 建出固定根），Git 之外的 CLI 启动用 `--harness` 指定。
- **MCP 连接不再携带根**：`mstar mcp --harness` 与环境变量都不再指定仓库。每次触碰进程状态的调用都传 `harness` 指向固定的 `<main worktree>/.mstar`；服务端拒绝缺失选择器、相对路径或 linked worktree 的 `.mstar`。
- **scaffold** 不再写 `harness_dir`；它创建的 `.mstarc` 只写与默认不同的 corpus / 子目录键。
- **PM 根解析**：project-manager 提示词在读写进程状态前先解析 `controlHarnessDir`，在 linked worktree 中启动的会话不再去自己的目录找 `store.db`。
- 决策记录：`docs/adr/proposed/architecture/2026-11-20-fixed-harness-root.md`。
- **linked worktree scaffold**：`harness scaffold` 现在写入 Git 主 worktree，linked checkout 不再创建解析器永远不会读取的本地 `.mstar`。
- **状态类命令的按调用根**：`persist.write/get/list/delete` 与 `dashboard` 发布经校验的 `harness` 选择器，共享 MCP 服务不再对每次调用都以无可执行恢复拒绝。
- 这是 `docs/adr/proposed/architecture/2026-11-20-fixed-harness-root.md` 的后续修复。
- **按调用根校验**：`persist` / `dashboard` 的 `harness` 若指向 linked checkout 会被拒绝（`harness.root-not-main`），不再写入固定根解析器永远读不到的进程状态；空白值仍视为未提供，相对值按调用 cwd 解析。
- **跨根 json 防护**：指向另一个 harness 的 `.mstar` / `.agents` / `.plans` 文档的绝对 `json` key 会被拒绝（`store.cross-root-refused`），不能绕过所选根的授权。
- **linked scaffold 指引**：从 linked checkout 运行 `harness scaffold` 时，`.gitignore` 片段与 `.agents/AGENTS.md` 现在写到主 worktree，与 engine 的目标一致。
- 校验只作用于显式选择器：退役的 `.mstarc` `harness_dir` 与 `MSTAR_HARNESS_DIR` 仍只被解析/读取后忽略，不会报错。
- 这是 #780 上 Devin / inspector 发现的后续修复。
- 新增按需加载的 **`mstar-issue-mirror`** skill：驱动 host 拥有的 Linear 镜像循环——`issue-sync pending` → 用宿主 Linear MCP 工具按 payload + marker 原样创建/更新 → `issue-sync apply --results -` → `issue-sync ingest --records -`——并写明 lease、bucket、恢复与拒绝规则。它要求宿主暴露 Linear MCP 工具（`mcp__linear__*`，运行时发现）；mstar 自身不发起任何 Linear 调用。Linear MCP 服务器与 dsh `linear-mcp` 行的细节见其 `references/linear-mcp.md`。
- 新增**所有者反馈处置**入口，使 PM 在同一协调轮次沉淀可复用的人类所有者 PR 反馈，同时保持逐 plan 知识结晶时机不变。
- PR 打开后的 CI 失败与评审意见回给原持有 PR 的已派发实现会话；记录 PR/会话关联，仅在有证据表明原会话无法恢复时重新委派。
- 仅在检查 PR/分支的 Assignment 记录、PM Task Board/status 记录及可用宿主派发历史，确认从未分配实现者后，才允许首次派发持有会话。历史不完整、人工创建 PR 或单条记录缺失均不构成证明；无法确认时沿用既有持有者恢复流程。首次派发前须满足现有 plan 作用域与派发前置条件；创建或更新与权威 plan 行对齐的 PM Task Board task，记录 PR/会话归属。验收修复与补证据派发沿用同一持有会话路由，仅在允许时首次派发专项补证据任务。
- 独立计划与迭代交付共用一份**公开 PR 正文契约**：首行总结、按改动类型呈现的证据、试用命令、未测范围及合并风险，不新增门禁。
- 删除恢复测试中未使用的摘要辅助函数及多余的 crypto 导入，保留现有测试覆盖。
- 删除未使用的旧版汇总测试夹具。
- 将代理覆盖层的整文件比较替换为条目来源及过期条目清理断言。
- 通过作者标记、忽略规则、解析后的遗留状态与脚手架回执验证内容保留，不再比较整文件文本。
- 将影子监督器的整文件断言替换为启动器实际观察到的引用文件与运行时挂载隔离检查。
- 将存储根目录的字节快照替换为权威身份、修订及目录记录断言，保留拒绝和恢复路径覆盖。
- 将仪表盘资源字节一致性检查替换为模块可导入、离线资源及调用目录无关的输出检查。
- 通过保留标记、解析后的文档状态与回调观察验证写入门禁的拒绝及成功写入，不再比较整文件内容。
- **`code-reviewer` 与 `ops-engineer` 支持直接调用**：用户或独立 Bot 可不经 PM Assignment 直接调用（`leaf-executor-core.md` § Direct invocation）；拒绝回报给调用方并写明可解决的输入，直接调用的生产部署或破坏性变更即使未标记也按 `high-risk` 处理，直接调用的 ops 写入须声明分支形式（写默认分支须 `Branch policy: direct on …`），直接调用的审计仅在调用方写明 `Delegation: allowed` 时扇出，协调权仍归 PM，其余 leaf 角色仍只接受 PM 派发。
- **Codex `code-reviewer` agent**：新增 `codex/agents/code-reviewer.toml`，由 `mstar-harness init --target codex` 安装。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.8.0**。

## [4.7.3] - 2026-11-18

### Harness

- **注释掉的代码检测明确语言范围。** 该检查只读 C 家族注释；shell、Python、Ruby 的 `#` 注释文件按设计不产出 finding，`comments.md` 写明这一限制，而不是暗示覆盖。
- **TODO/FIXME 标记必须开启注释内容。** 仅在句中出现该词的散文（"the TODO rule"、"see TODO:"）不再被报，全量 advisory 只留真实任务，ratchet 也不会把规则说明句判失败。
- **lint 模块头指向标记权威。** 标签、`shortcut:` 写法与 bound 由 `comments.md` § Markers 拥有；`SKILL.md` 只保留 workaround 那一句。
- **删除复制的有界捷径标记。** 遍历上限只在 `MAX_WALK_FILES` 定义处标记，shadow 的读取改为指向 judgment 的规范标记，不再逐字复制。
- **注释门禁加固** —— 注释与守卫工作流现在也在合并队列（`merge_group`）上运行，其 ratchet 以该组自身的 base 比较，因此一批合并的组只按其新增的增量判定，而不是组内每个 PR。全树语料断言改为**按根**的地板（`packages/` 14,000、`scripts/` 800）：单个根的扫描器可能崩塌，而另一根仍让合计数高于单一阈值。注释分类器同时按方言限制分号引导符——分号在 C 系代码中终止语句，因此只在把分号读作引导符的方言里开启注释内容。
- **控制根跟踪变更门禁** —— 当 Git 主工作树（控制根）存在可提交变更（含未跟踪文件）时，可写派发与 `mstar worktree check --control-clean` 现在会拒绝（`worktree.main.tracked-changes`）；跟踪语料写入属于承载目标分支的检出，`--harness` 是唯一可组合的选项且必须在 `{HARNESS_DIR}` 解析链下解析为 harness，解析不到 harness 的控制根跳过检查。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.7.3**。

## [4.7.2] - 2026-11-17

### Harness

- **重复纠正的约束阶梯。** `mstar-coding-behavior` 新增参考：把纠正落到最强的可行约束——移除选项、加确定性检查、运行时验证，最后才写 prose；反复误用的接口按设计缺陷处理（`occurrence >= 2`）。
- **注释规范与可检查子集。** 新增参考把注释分为必写、禁写与条件写，区分漂移、许可、替代三种失败模式，并规定标记契约：`simplify:` / `temporary:` 必须带 bound（`upgrade:` 子句或跟踪引用），标记不是许可。
- **`mstar lint --type code` 检查注释。** 注释掉的代码与无主 `TODO` 作为 advisory 提示；缺少 bound 的 `simplify:` / `temporary:` 标记则失败。检测器与 ASCII 字面量工具共用单一 tokenizer（`packages/engine/src/comment-scan.ts`），门禁覆盖 `packages` 与 `scripts`。
- **收紧 audit 例外。** 已记录的边界决策只有在 ceiling 与移除路径仍成立、且未被复制到新位置时才排除在 finding 之外。
- **注释必须声明形状。** 非文档注释需匹配下列之一：带 bound 的标记（`simplify:`、`temporary:`、`shortcut:`）、契约指针（`see <target>`，其中 target 为 `docs/…`、`plans/…`、`ADR-<n>`、`#<n>`、`issue <n>`、`contract §` 或 URL；这些形式单独出现也算）、声明前缀（`why:`、`invariant:`、`safety:`、`note:`）、`@generated`，或带跟踪引用的 `TODO`/`FIXME`（只有写出跟踪引用才算形状）。以下两种形态豁免：下一个非空行以 `export` 开头的 `/**` 块，以及首行 `#!` shebang——在 hash 注释语言里它被当作执行指令读取，而不是对代码的说明。
- **变更行 ratchet。** 两段范围 gate 的 finding 不同。全量步只把无 bound 的标记判为 violation；未分类注释与无跟踪引用的 `TODO` 在全量步下只是 advisory 标记，所以全量步跑绿并不说明它们干净。`mstar lint <target> --type code --diff-base <ref>` 才是把一次变更补齐的 ratchet：新增或修改行上的未分类注释（含无跟踪引用的 `TODO`）一律判为 violation，未被 diff 触及的 finding 永不失败，存量语料不受影响。
- **CI 拆成两段范围。** 既有的全量 bound 步骤保留所有已跟踪标记的检查；新增的变更行步骤只对 merge base 的 diff 选出的文件执行 ratchet，因此注释契约能拦住一次变更，而不要求它为整个存量语料负责。全量步走 `--type code`；变更行步骤先把 diff 过滤到代码扩展名，再逐文件传 `--diff-base`。
- **每行 References 都说明何时打开对应文件。** 14 个 skill 的 37 行原先只有主题描述，现在各自带上从目标文件首节推导出的条件。`mstar-coding-behavior` 增加了约束阶梯与注释标准的入口行，并把 standalone 说明并入末句以守住 70 行上限。
- **跨 skill 引用写明 owner。** 193 处引用其他 skill 的 reference 现在写作 `mstar-<owner>/references/<file>.md`；同 skill 引用保持裸路径。
- **engine-check callout 指针把 owner 写进路径。** 45 处 callout 与 `ENGINE_CHECK_CONTRACT_POINTER` 现在统一以 ``Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.`` 收尾；路径前单独的 ``**`mstar-use-cli`**`` token 已删除，指针自身即可解析。
- **Guard 15 守住 reference 文件的可发现性。** `bun run validation:drift` 现在会在以下情况失败：`skills/<skill>/references/**` 文件未被其所属 skill 引用；带路径的 `## References` 行没有写触发条件（条件子句，或表格行的触发列非空；`###` 小组不结束该节检查）；跨 skill 引用未把 owner 写进路径。owner 必须出现在路径里，仅仅出现在行内不算：``**`owner`** → `references/file.md` `` 这种形状会失败，因为单看这个引用无法解析。
- **引用按最长已存在后缀解析**，因此嵌套子路径（`references/qc-specialist/report-template.md`）与重名 basename（两个 skill 各有一个 `report-template.md`）都能解析到引用真正指的那个文件。重名先由 owner 前缀消歧，其次落到引用方自己的文件；只有真正无法消歧的 basename 才失败，且报错会写明应改成哪个 owner 路径。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.7.2**。

## [4.7.1] - 2026-11-16

### Harness

- **产品修复不落在 integration worktree。** 该轮迭代的 close record 现在记录了一处偏离：2026-10-23，一次 CI bundle 新鲜度修复在 Phase-5 循环中从 integration worktree 重建并推送 `hooks/*.mjs`，而非走 fix feature worktree、经 review 后合并回来。防止复发的检查已经存在——`skills/mstar-iteration/references/phase-2-worktree-lease.md` 的「When it applies」Phase-scope 行与 §2.3 step 3 中的 control-root / integration-worktree 产品编辑禁令，其 Phase-5 对应条款在 `skills/mstar-iteration/references/phase-4-5-pr-delivery.md` §5.0——本记录不新增任何 guard。
- **quiesced-WAL store 探针归一（无用户可见行为）。** `packages/engine` 测试支持新增 `store-file-probe.ts`（`store-test-runtime.ts` 保留惰性 driver 构造）；store 与 recovery 两套用例共用它，不再各自保留一份 quiesced-shape 闸门与 raw read-with-retry。
- **版本探针无法 spawn 时场景失败点名解释器，不再抛出。** store 用例的失败横幅改为报告 `version probe failed (<spawn 错误码>)` 与二进制路径，缺失解释器呈现为场景失败而非 null stdout 上的 `TypeError`。
- **零匹配 push 残留的 cause 同时点名两个出口。** 当没有远端 issue 携带关联标记时，engine 的 cause 现在给出 `--release <localId>` 与 `--adopt <localId>=<issueUrl|externalId>`；选哪个出口仍由操作者判断，`issue-sync` 覆盖该消息。
- **显式 soft 下启动诊断保持静默。** `packages/dsh` 的 dispatch-gate 用例钉住优先级 Config > `.mstarc` > compass：同一条 active iteration 的 `enforcement: hard` 分支在无覆盖时会触发 unset-`dispatchTools` 诊断，而在 `enforcement: 'soft'` 下静默。
- **重放断言比对重放出的 receipt，而非只看退出码。** `packages/cli` 与 `packages/commands` 的 operation-id 重放用例经共享的 `receiptStable` 助手逐字段比对被重放的 commit（只排除 `replayed` 标记，`recovery` 参与比较）；退出码为 0 但字段变化的回归现在会失败。
- **`--session-ref` 的说法收窄到 execution-bound 动作。** host-neutral MCP authority 笔记写明「给出即校验、省略即推导」这一约束适用于 execution-bound 的 `workflow` / `plan` / `session` / `iteration`，而非「mutation 动作」这一类。
- **audit fan-out 的 security 席位带上 must-check / not-evidence 清单。** `mstar-audit-fanout` 席位模板新增按类别的闸门，security 条目列出该席位必须扫过的入口与边界事实，以及只算线索、不算 finding 的观察；`skills/mstar-audit/references/codebase-audit.md` 点名同一张闸门表（harness 仓库 `packages/dsh/workflows/mstar-audit-fanout.js` 的 `seatPrompt`），以免 prose 派发路径漂移；行为用例要求两个标记都出现在 security 席位提示词中，且不出现在其他席位。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.7.1**。

## [4.7.0] - 2026-11-15

### Harness

- **dsh 插件与宿主技能现按 rc.3 的 Agent Teams 接口把关与描述。** `@mstar-harness/dsh` 将三个 Team 载体（`team_task_create` / `team_task_update` 的 `description`、`send_message.message`）记录为非终结载体，任务板写入与 inbox 接收不再伪造委派结果；durable teammate 由普通 `subagent` / `subagent_fork` 派发创建（`{ kind: 'activation', name }`，仅由子 agent 的 `subagent/end` 结算），成员身份经 subagent catalog（`namesOf` / `resolveName` / `listDescendants`）解析。
- **无兼容层的删除项：** `spawn_teammate`、Team roster 读取、roster 时代的成员命名文法、`provisioning` / `failed` 两个在线成员状态、`{ sent: true }` 发送结果与 `noProgress` 等待结果。注入的提示契约、派发与台账闸门、dsh 的两份 README、委派通道知识笔记随之更新；contract-lint 新增一条负向腿，被移除的载体名一旦重新出现在载体映射或 `dsh-agent-teams.md` 中即拒绝。
- **宿主检测词表不再接受已移除的工具。** `ToolSignal` 与 `mstar host detect --signals` 只接受 rc.3 的 dsh 通道（`subagent`、`team_task_create`）；被移除的载体现在是未知 token，走既有的 usage 拒绝。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.7.0**。

## [4.6.2] - 2026-11-15

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.6.2**。

## [4.6.1] - 2026-11-14

### Fixed

- **dashboard 资源模块重新成为被 gitignore 的构建产物。** `packages/commands/src/dashboard/assets.generated.ts` 曾被跟踪，但其字节随 bundler 版本变化，因此任何在非 pinned 1.4.0 的 bun 上执行的本地 `cli:build` 或 `typecheck:src` 都会在 `git status` 里留下 430 KB 的生成差异。没有任何宿主配置按路径引用它（它被内联进 CLI 产物），跟踪它没有收益，只让每次本地构建都脏。现在 `packages/commands` 在自己的 `build` 与 `test` 脚本里先生成该模块再编译，因此全新检出与每一个构建该包的 CI 任务仍能拿到它；仓库 `.gitignore` 已列出该路径。
- **committed bundle 记录补上了缺失的边界。** 只有 `hooks/*.mjs` 是被跟踪的 bundle，因为宿主配置在 checkout 内按路径引用它们；没有这类引用的生成模块属于构建产物。
- **拒绝文本不再回显操作者粘贴的凭据。** `--adopt` 报错走与传输层相同的 URL userinfo 脱敏，`https://user:pass@host` 在用法拒绝与重复条目拒绝中都变成 `https://[redacted]@host`，操作者仍能看到被拒的是哪个值。
- **label discovery 的查询失败改为指向真正的修复。** 共享的 `linear.query-failed` recovery 原先只讲恢复 import cursor，而 push 的 label 遍历命中“宣称还有下一页却没有 cursor”的 provider 页时并不适用；现在说明重跑会读到同一页并同样被拒，并点名这是 provider 信封缺陷。
- **`plan.bind` 的 MCP caller-identity 拒绝文本给出中立的入口。** 原先向所有 host 打印 dsh 原生工具作为恢复路径；现在以 CLI 入口为正式路径，把原生工具描述为可选的宿主能力（dsh 的实现仍作为示例点名）。
- **打包安装 smoke 的 receipt 列出它实际要求的 bootstrap 资产。** 探针本就会拒绝缺少 `AGENTS.md` 的 tarball，现在记录里的 `assets` 对象补上 `bootstrap: true`，使 receipt 与要求一致。
- **dual-key adapter 测试只断言可观察的校验结果**，不再钉死 options 对象的字段改写，因此把解析出的 generation 换个位置不会让保持行为的重构变红。

### Changed

- **所有 workflow 与根清单统一 pin bun 1.4.4，即开发者实际运行的解释器。** 此前 CI pin 1.4.0、`package.json` 声明 `bun@1.4.0`，而本地检出运行 1.4.4，导致生成产物与部分引擎套件在 CI 与评审机器上表现不一致。现在只有一个版本：`ci.yml`、`plugin-scanner.yml`、`release-prep.yml`、`release.yml` 中的 `setup-bun` 与 `packageManager`。已提交的 hook bundle 不变 —— 由 `release:prepare` 重取，CI 从不比较其字节。
- **dashboard bundle 测试断言挂载点，而不是被压缩改名的绑定。** 新版 bundler 会把 `createRoot` 改名，因此入口改由 `getElementById` 挂载查询与 React 的 `react.element` 符号证明，两者在两个 minifier 下都稳定。
- **CLI 构建只生成一次 dashboard。** 该步骤现由 `packages/commands` 在自身构建中负责，`packages/cli` 的构建链不再重复调用；`typecheck:src` 仍保留调用，因为它不构建 commands 包。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.6.1**。

## [4.6.0] - 2026-11-13

### Harness

- 新增 **Guard 13**：`mstar-harness-core` 的 skill 索引与 `skills/mstar-*` 目录须双向一致。
- 新增 **Guard 14**：放宽 lint 豁免（allowlist 条目或提高 skill 预算上限）必须在同一变更集中带上它所豁免的产物，按解析后的 JSON 比较而非行数。
- 新增 `skill-corpus-audit` 审计变体：概念重叠、过时引用、提升候选与常驻 description 成本，附理由质量规则与 owner 批准门。
- 新增 `Depth Lens`（七个固定词与四项判定测试）与 `Spec-Fidelity Lens`（验收标准可追溯）；两者挂在 QC1 上，不增加席位。
- `clarify` 现按 frontier 一轮问完无未定前置的问题，风格/惯例分叉单独提问。
- skill 撰写新增完成判据（clarity 与 demand）以及 no-op / negation 判定。
- PR 正文须含 Evidence 与 Merge danger（`Door` / `Blast radius`）；`mstar-pr-loop` 报告其是否存在。
- 审计发现的修复分为 `mechanical`（转确定性检查）与 `judgement`（转标准），plan 任务须列出其变更影响的直接消费者。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.6.0**。

## [4.5.3] - 2026-11-13

### Documentation

- **已采纳的边界记录转入 implemented 桶，且没有任何一条边界被改动。** `docs/adr/proposed/architecture/2026-11-12-low-sweep-accepted-limits.md` 迁至 `docs/adr/implemented/architecture/`，原 `Proposal` 改写为现在时 `Decision`，验收标准与风险并入 `Consequences`。其中四条（`I-000906`、`I-000907`、`I-000913`、`I-000939`）的理由与反转条件保持不变。`I-000196` 仍为豁免且验收未满足；该小节现在按 store 记录的宽度陈述豁免（只含 `model` 与 `assistance`，`seat`/`shard`/`sessionId` 义务仍在执行），并要求**两个字段都出现**才撤回豁免。代码行为无变更。`store-read.ts`、`projection.ts`、`execution-ledgers.ts` 中的模块注释改为引用 implemented 路径。
- **`dsh-llm-fallbacks` 的依赖边界改为记录，而非设闸。** 该 pin 仍是两处手写字面量——`packages/dsh` 的开发依赖，以及 CLI 的 `mstar.dshLlmFallbacks`（由 `dshFallbacksVersion()` 在运行时读取）——必须在同一次改动中一起移动，因为没有测试、校验器或发布面会比较二者，而对比测试只能断言「两份同一个字符串相等」。决策记录为 `docs/adr/implemented/architecture/2026-11-12-fallbacks-dependency-boundaries.md`，其中也接受了该包 `react ^18` peer 带来的、仅存在于开发期的嵌套 React 18：`packages/dsh/src` 从不导入该包，其 `./client` 面也未挂进 dashboard 的 React 树。seeds 知识页只指向该记录，不再复述理由。
- **ZCode 的 hook 声明被限定在 CLI hook 面。** `mstar-host` → `references/zcode.md` 与 `INSTALL.md` 现在明确：内置的 `hooks/hooks.json` 三道门禁由 CLI hook 面启动，不启动插件 process hook 的桌面界面上一道门禁都不会运行，那里的受支持路径是 CLI 会话。参考文件同时记录了平台侧的后续项——负责人：host adapter 维护者；当 ZCode 为桌面会话提供受支持的 hook 启动路径，或有用户报告某道门禁静默未运行时重新核查——并说明该后续项是一次 `hooks/` 改动，而非新建宿主包。

### Harness

- **删除三个无引用 UI 符号**：`Breadcrumb` 组件（四个屏幕各自渲染面包屑）、编译但不可达的
  `styles/probe.ts`，以及公开的 `NOT_DECLARED` 字符串。
- **项目看板的里程碑配色改用 canonical 表**：`active` 里程碑不再被本地表画成中性灰，与总览一致。
- **迭代 prepare 步骤接上 `references/iteration-workspace-readme-template.md`**：该模板此前无入链，
  而步骤仍在要求产出它所描述的文档。
- **`calibrate` 现通过 artifact helper 读取 gold 与来源分片**：缺失 `gold/adjudicated.jsonl` 或 `sources/shard-N.jsonl` 时以 `jev.artifact-missing: <相对路径>` 拒绝，而不再泄漏带绝对 run root 的原始 `ENOENT`。退出码与 fail-closed 行为不变。
- **closure 套件只声明它真正证明的东西。** 其 `reviewed re-freeze` 测试声称强制逐行 `beforeSha256` blob，实际从未比较任何摘要。摘要留在 `ablations.json` 作为冻结历史，套件改为只断言它真正检查的内容 —— BASE 祖先关系与 anchor 存在性/处置。
- **套件内不再钉任何策略散文。** `closure.test.ts` 里的措辞与短语断言（Phase 1 评审链顺序、`status: locked`、lease 标识符、「preset 成员在角色 reference 中被点名」、交叉引用标题）一律删除而非重新钉死；保留的结构性事实仅为标题、文件存在性与可达性。
- **原先靠句子断言的五条规则改为记录真实归属方。** Done 归属 = `mstar-harness-core` 状态机 + PM Acceptance；`none` 不豁免门禁 = 角色 reference 与共享 leaf 边界；执行诚实 = `code-reviewer` 席位；PM 必读 = PM 角色 reference；阶段跃迁 = `evaluatePhaseGate` 与 PHASE6 行为套件。
- **compound 改为每个 development plan 执行一次**：每个 development plan `Done` 后都产出 `created` / `updated` / reasoned `skipped`——迭代行在 integration worktree 写入 tracked knowledge/CONCEPTS，仅当 capture 产生 tracked 变更时提交（reasoned `skipped` 不需空 commit）；独立 development plan 在 PR head 前记录 `delivery.compound`。report-only plan 仍豁免。`iteration-close` 改为只做 **specs/ADR 提升**（契约 → `mstar-doc-corpus`），compass 摘要字段改为 `## Corpus Promotion Summary`。删除 `mstar-knowledge` 的「Iteration package promotion」盘点，合并 phase-gates 重复规则，并修正 plan 模板中“引擎写入闸强制顺序”的过时声明（该闸不存在；terminal close 只对独立 `type: plan` workflow 咨询证据）。
- **dsh 面板文档现在描述的是实际交付的 payload。** 面板章节写明会话摘要（`enforcement`、承载但不渲染的 `knowledge`、`selection`、`iteration` 回退成员、`leafSignal`）与一次性读取路径；已退役的五视图快照、其新鲜度页脚、`retained.selection`、5 秒轮询，以及那一代面板布局描述（分区导航、meta 小面板、kanban 与 roadmap 锚点、agents 画布、`projectGraph`、`IterationInfoSection`）均已删除。`README.i18n.yaml` 的 pin 已重新记录。
- **`mainWorktreeBranch` 现记为 primary checkout 分支**，与 integration 分支区分，与「不相等即 `branch-mismatch`」的就绪比对一致。
- **`reviewed-bot` 矩阵把内部 `skipped` 与已发布的 `success` / `failure` / `neutral` 分开**，两处仍断言「每个 commit 都 review」的站点改为跟随 bot 的触发模式。OpenCode 的现行声明改为点名 manifest pin（`2.2.5`），`packages/ui/src` 注释改引 `prototype.html`。
- **hash-gate 契约可从 `scripts/lint-hash-gates.ts` 发现**：marker 语法、必需的理由与评审路径就在 `AUTHORIZED_MARKER_PREFIX` 旁。lifecycle 契约记录了已接受的 pre-proof audit 限制，低扫已接受限制另立提案 ADR。
- **dsh 面板注释现在写明 payload 实际携带的字段。** `MstarHarnessState` 文档列出计划注册表、residual 汇总与明细、分支/策略锚点、row scope、项目汇总、知识摘要、方向与 agent-flow 视图，不再声称保留 "active leases" 段；`PANEL_SNAPSHOT_ENDPOINT` 注释描述一次性读取（座位挂载与显式 `reload()`），不再描述轮询。
- **判定测试命名**：注入 supervisor 挂载路径的 evaluator-channel 用例现在写明这些挂载替代了生产的 `/proc`
  读取，因此该测试不声称具备真实容器证明。
- **在归属契约中写明证据边界**：`docs/judgment.md` 现声明 evaluator receipt 只证明已处理的内容与声明的
  角色，不证明邮箱写入方身份；真实非 OMP 宿主的 W3/W5 度量与真实 coordinator handoff 证据仍是开发验收
  之外的运营义务（handoff 绑定代码路径本身不是该证据）；`evaluation-rows.json` 是手工报告路径，不存在
  自动生产者。
- **feature worktree 依赖就绪**：`mstar-branch-worktree` 记录 feature worktree 可能从其他检出解析共享
  依赖（假绿风险），要求在接受 plan 证据前运行该任务自身的模块解析检查，并写明对通用探测式启动拒绝的
  显式豁免。
- **Guard 10 现在要求 reason 指名规则 owner，并报告陈旧的 allowlist 条目。** 例外 reason 只有在指名真正的 owner `skills/` 路径（或本文件加 `owner` 一词）时才通过；仅重复被覆盖文件的 reason 属于停放的重复条目，判定失败。某条目的 `file` + `normalizedHash` 匹配不到任何已扫描站点时按文件报告，因此删除或改写规则不会留下静默失效的豁免。
- **占位符分类区分生命周期词与占位 token，计划校验新增 surface 映射。** `Todo` 属于领域状态，而 `TBD`/`TODO`/`TBA` 仍然失败，frontmatter 与围栏块保持豁免。Files 条目一旦落在代码 surface 上，就必须指名该 surface 对应的检查（`packages/*/src` 与 `hooks/src` 字面量 → `bun run lint:ascii-literals`；`skills/**` → `bun run validation:drift`；仓库根 `scripts/*.ts` → 其自身测试或运行），否则触发 `lint.plan-quality.verification-set`。围栏示例不被读取，因此示例既不能引入 surface，也不能满足缺失的检查。`plan-quality-bar.md` 与 `plan.main.md` 记录了该映射。
- **CLI 测试套件共用同一个 spawn runner。** `packages/cli/test/harness.ts` 暴露遵循 `MSTAR_CLI_ENTRY` 的 `runCli`（作业已构建时用构建产物入口，否则用源码入口），清除环境中的执行身份标记，并为挂起的子进程设置超时；已构建 CLI 的 CLI shard 作业在 env 中设置该入口。
- **skills-mount HMR 用例有了显式超时。** same-context provider removal 用例等待 fiber 释放与重新挂载，因此使用 30 秒上限而非 Bun 默认的 5 秒（I-001045）。
- **两个不可达的 coordination 拒绝族移除出词表。** Prepare-amendment 与 JSON identity-recovery 的错误码列表从 `COORDINATION_ERROR_CODES` 中删除；plan-path 读取器改为原样传播自身的 `plan-path.*` 码。
- **移除已退役的 judgment 收集链路。** 删除 `runReviewAdvice` 与 WeakSet 认证模块（`evaluator-channel-trust.ts`），以及只有该入口使用的 CLI 结果类型与输入采集辅助函数；`connectEvaluatorChannel` 现在在 supervisor mount 校验后直接返回邮箱通道。`evaluateNative`、`connectEvaluatorChannel`、shadow supervisor 与 `review-advice.ts` 保持不变。
- **judgment 泳道收敛为一套 container-probe。** 三个 probe launcher 共享 `dockerIsolationArgs` 与 `sha256File`，两个 gate sink 共享 `createOnlySinkWrite`（`container-probe.ts`）。各 gate 的 mount、路径校验与错误码未动，annotation 专属受保护根与「一个对两个允许 sink」的约束仍然成立。
- **Judgment 工件在解析阶段按名拒绝**：`evaluate.ts` 与 `shadow.ts` 现在把受支持的解析失败（`ENOENT`、`EACCES`、`ENOTDIR`）包在 `realpathSync` 外层，因此无法解析的工件报 `jev.artifact-missing: <相对路径>`，而不再抛出携带绝对规范路径的原始错误。读取与 JSON 解析仍在该转换之外，无法解析的工件仍报解析错误而不是「缺失」。
- **浏览器打开器在界限内等待**：`openBrowserBounded` 在平台打开器启动后即返回；打开器缺失或 5 秒内未启动时以 `capability.browser.unavailable` 拒绝，中止时以 `command.cancelled` 拒绝，不再永久挂起。
- **UI 比较器在空比较上失败关闭**：`declaration-diff`、`selector-diff`、`tone-table` 在原型没有可比内容时以退出码 1 加诊断信息失败，而不是打印「0 个比较，全部一致」。`selector-diff` 在 allowlist 过滤后统计原型键集合，因此「全部被 allowlist 吸收」同样失败。mutation check 把原型基线缺失判为「检查无法运行」而非「检出变异」，并新增空比较用例。
- **纯度守卫接受每一种合法的 type-only 引擎导入**（两种引号、多行、default、namespace、default 加具名），并通过不移动换行的掩码方式报告违规的源码行号。
- **`@mstar-harness/judgment` 现仅通过 package 入口访问引擎**，并在公开表面上导出 `normalizeTypeSafeResponse` 及其 `NormalizedTypeSafeResponse` 类型；`../../engine/src/mstarc.js` 这种源码相对导入已移除。
- 由既有 normalizer 测试套件加一次构建产物导入冒烟证明该导出；未新增转发型测试套件。
- **所有授权点统一为一条 bot 绑定规则。** `reviewed-bot` 证据格、Phase 5 exit checklist 与 §5.3 谓词现与 §5.1b 一致：bot 实际发布的每个 artifact 都绑定当前 head；只有发布 `publication:v1` marker 的 bot 才需 comment `sha=`，才可继承空增量；无 marker 的 bot（Greptile）仅凭 check 的 `head_sha` 加该 check 自身绑定的 conclusion 绑定，没有继承路径；其分数须来自绑定该 head 的 artifact，未绑定的分数不算 settled。
- **重复 `neutral` 的 waive 不构成 merge 授权。** `neutral` 的 head 没有可被 waive 的 finding 或分数，书面 waive 仅是升级记录；重复 `neutral` 之后唯一的授权路径是 Phase 1 `pr_merge_policy` 重录。
- **Head 绑定按 provider 判定。** `reviewed-bot` 不再要求每个 bot 都发布 `publication:v1 … sha=` marker：bot check 的 `head_sha` 加该 check 自身绑定的 conclusion 始终构成绑定；只有确实发布 marker 的 bot 才需其 comment `sha=` 同样匹配；无 marker 的 bot（Greptile）仅凭 check 绑定，且没有继承路径。
- **bot 的通过线在所有 policy 下适用。** Phase 5 exit checklist 现以 §5.3 的逐 bot 通过线覆盖 `reviewed-auto` 与 `owner-gated`：一张「不失败」的 check、本地 `ship it` 或 owner 批准都不能替代它。
- **重复 `neutral` 必须点名出口。** 同一 head 上第二次 `neutral` 指向写明 surface 与确切 head 的书面 waive，或 Phase 1 `pr_merge_policy` 重新记录——不是无限重触发，也不是 PM 自签 waive。
- **只点名 head 的 waive 永不构成 merge 授权。** §5.1b 空增量出口与 merge 前 head 对账现统一为 §5.3 的规则：没有继承路径的无 marker bot 只能在自己的新 head 上结算，或就某个 blocking finding / 未达门的分数取得点名该 finding 或分数的书面 waive；只点名 head 的 waive 仅是升级记录，不构成任何授权。
- **重复 `neutral` 没有任何授权出口，§5.3 的 policy 重录是升级而非授权。** §5.1b 结论矩阵与 §5.3 的 `reviewed-bot` STOP 条目现在写明重录的实际作用：它改变的是门禁归属，而挂载 bot 自身的通过线在 `reviewed-auto` 与 `owner-gated` 下依旧适用、为达成 merge-ready 而脱离它仍被禁止——该 head 因此仍需要一个真实 bot verdict。可推进的路径只有含真实内容的新 head，或按 bot 文档化方式重触发；裸 `neutral` 没有 finding 或分数可 waive。
- **QC 席位文档写明它本已拥有的残余批准形状。** 席位的正文结论 `Approve with residuals` 就是 `Approve`——校验器按最长词表前缀读取正文短语——因此 frontmatter 仍只写四个 token 之一，遗留项按 `Findings cleanup: allow-residual` 捕获为该计划关联 issue，而不是第五个 verdict 或残余清单字段。`report-template.md` 与 `qc-specialist-shared.md` 现已写明该形状，`qcreview.test.ts` 覆盖了带残余的批准报告校验通过。
- **QC 席位权限改为校验而非默认一致。** `agents/qc-specialist*.md` 将 `git branch*` 收窄为 code-reviewer shell 已允许的四条只读形式（此前前缀通配会放行 `-d`/`-D`/`-m`/`-M`/`-c`/`-C`），并新增 `scripts/agent-shell-permission.test.ts`：任一 QC shell 的 `permission` 块偏离、或缺少 code-reviewer 超集拥有的键路径，测试即失败。
- **store-cutover 套件不再弄脏工作区。** 它在 `beforeAll` 重建已提交的 ZCode bundle，并原样留在原地，导致一次绿色运行后工作区变脏，还可能悄悄替换掉它正在测试的产物。现在两条受版本控制的 bundle 在加载时快照、在 `afterAll` 还原；断言未变。
- **测试 keep/delete 规则收敛为单一权威。** 规则现由 `mstar-coding-behavior` § Evidence 陈述；审计/角色/SDD 中的九处复述改为指针，仅在席位无法回读该 skill 处（三个 SDD prompt 与 QC checklist）保留一句自足断言。`mstar-audit` 与 `test-audit.md` 保留「报告非产品断言类别」的审计义务。

### Changed

- **`status workflow-close` 不再用一个拒绝给出两个恢复指引。** `coordination.git-unavailable` 同时覆盖 Git 状态不可读与 `TMPDIR` 下交付 diff 临时文件写失败；前者保留控制根指引，后者改为指出 `TMPDIR`，与引擎自身消息一致。
- **已采纳边界记录按实际宽度陈述豁免。** `I-000196` 小节只豁免 `model` 与 `assistance`，并说明 `check-annotations` 仍在执行的 `seat`/`shard`/`sessionId` 义务不在豁免内。记录也改为点名五条边界中哪三条在代码内有引用，而非声称全部五条都有。

### Fixed

停止对 DSh 构建产物的字节固定——它本身不可复现——并修复上一轮迭代留在 `main` 上的两处 CI 失败。
<!-- CN -->
同时删除 `packages/cli/src` 里无人生成的陈旧产物及其 `.gitignore` 规则——它此前被计入 source 树摘要，导致本地与 CI 的文件数不一致。
- **Release prep 打包的是构建产物，而不是空的 `dist`。** `Typecheck + pack (release sanity)` 步骤此前仅在 `bun run typecheck` 之后对 `@mstar-harness/cli` 与 `@mstar-harness/opencode` 运行 `npm pack`。这两个包都在 `files` 中声明了 `dist` 且没有 `prepack` 钩子，因此它检查的 tarball 不含任何构建输出。该步骤现在在两条 `npm pack` 之前运行 `bun run cli:build` 与 `bun run opencode:build`，使其声称的产物健全性覆盖真正发布的字节。该 workflow 由 CI 执行；本计划分支不运行它，因此第一次真实检查是下一次 "Release prep" 运行。
- **consumer manifest 摘要门禁被删除，而不是刷新。** `scripts/execution-consumer-manifest.ts`、其测试套件与七份受版本控制的 `scripts/packaging-manifests/*.json` 快照一并移除，`.github/workflows/ci.yml` 中运行 `--check` 的步骤以及仅为它存在的 omp/dsh 额外构建也一并删除。这些记录的摘要描述的是写下它的那台机器：一个只改版本号的 release 分支因此在 `pack-consumers` 上以 `consumer.digest-mismatch` 失败，而包本身从未损坏。重新录制快照不会重新建立任何东西。
- **advisory 的产物字节比较也一并删除。** `.github/workflows/ci.yml` 不再对 `hooks/` 或 `packages/commands/src/dashboard/assets.generated.ts` 运行 `git diff --exit-code`。这两步把新构建的字节与已提交副本比对，反映的是 bun/bundler 版本（1.4.0 与 1.4.4 对同一份源码产出不同文本），而不是被审的改动。阻塞式 `ZCode hooks bundle build`、根 typecheck、真实的 CLI/store/hook 套件、各包 build 与 pack，以及打包产物 smoke 全部保留；工作流头部也不再声称有 freshness 门禁。
- **打包保护保留。** 各 consumer 的构建、CLI 与两代 OpenCode 的 `npm pack`、打包后 OpenCode V2 入口 smoke，以及 packed-manifest 元数据守卫全部保留；CLI 包回归（`packages/cli/test/execution-package.node.test.mjs`）保留其真实的执行/store/hook 场景，Node 下限改为读取 `packages/cli/package.json`，不再依赖已删除的清单。
- **文档在源头得到纠正。** source-provenance 记录已归档（其对象不复存在），operational-traps 记录改述删除而非重录配方，受影响的知识文档不再推荐重录快照，也不再推荐把重建结果与已提交字节做 diff——它们指向的证据改为同 checkout 内的构建加执行该产物的套件。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.5.3**。

## [4.5.2] - 2026-11-11

### Harness

- 将 **README 交付工作流 Mermaid 图**替换为设计过的 Archify 图，发布为 `assets/workflow.svg`（英文）与 `assets/workflow.zh.svg`（简体中文）：用一条紧凑的 S 形路径代替纵向长图，并保留审查、PM Acceptance、下一个计划与 CI 门禁回环。
- 两张 SVG 都是规范导出：通过 `prefers-color-scheme` 适配主题、自包含、不含脚本与外部引用。
- 两份 README 现在也在 Install 之前展示产品预览图（`packages/dsh/docs/preview.svg` / `preview.zh.svg`）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.5.2**。

## [4.5.1] - 2026-11-11

### Harness

- 三层 tracked 语料 —— `{KNOWLEDGE_DIR}`、`{SPECS_DIR}`、`{ADR_DIR}` —— 默认改为 `<repoRoot>/.agents/<kind>/`。`packages/engine/src/path.ts` 去掉 harness-first 候选与 `{HARNESS_DIR}/<kind>/` 回退：链序为 `.mstarc` → `.agents/<kind>` → 各类别的次级候选 → 链尾的 **legacy 只读** `{HARNESS_DIR}/<kind>/`；全部缺失时创建 `.agents/<kind>/`（`create: false` 时只返回不创建）。因此 `.mstar/` 整体 gitignored 时 tracked 语料仍随仓库提交。
- `<repoRoot>` 现在是显式锚点而非假设：`resolveSpecsDir` / `resolveKnowledgeDir` / `resolveAdrDir` 接受 `opts.repoRoot`（缺省为 harness 目录的父目录），CLI、`scaffoldHarness` 与 catalog 各自传入已知的检出——配置在仓库之外的 harness 会把语料建在能提交的那份检出里，而不是自己旁边。
- `.mstarc` 仍是唯一权威：声明的 `knowledge_dir` / `specs_dir` / `adr_dir` 直接采用，先于所有候选。已声明的仓库（含本仓库的 `docs/{knowledge,specs,adr}`）布局不变。
- 写入方**必须先解析符号**——读 `.mstarc`，或运行 `mstar path resolve`——不得自行拼默认路径。该规则已写入 `mstar-conventions`（符号表前言与解析链）、`mstar-doc-corpus` § Layout defaults、`mstar-knowledge` § Storage、`mstar-artifacts` § Workflow 与 `docs/specs/architecture/document-corpus.md`；这正是 issue #714 的根因修复：两个并存的默认值会让 agent 把不可共享的文档写进 harness 根。
- 散文搬了、两条代码路径没搬，故改为解析而非拼接：`compound` 写入门禁匹配解析器返回的 `{KNOWLEDGE_DIR}`（原先把字面 `{HARNESS_DIR}/knowledge` 拼出来，已静默不再覆盖 `.agents/knowledge/`）；`compoundRefreshScope` 改由调用方传入已解析的知识根。`scaffoldHarness` 的 bootstrap `.mstarc` 语料键改由本次实际创建的目录推导，嵌套 harness（`harness_dir=runtime/harness`）因此声明 `../.agents/<kind>`，而不是在自己旁边再建一份语料；已声明的语料键则在其指向处播种，不再另建一份 `.agents/<kind>`。
- 决策记录：`docs/adr/implemented/architecture/2026-11-11-corpus-default-location.md`。
- `mstar-knowledge` 现在可以在没有 `.mstar/` 根、没有 store、没有迭代的仓库里完成采集、维护与项目 bootstrap：Load Order 只在项目已运行 harness 时才点名 **`mstar-harness-core`**，`mstar-conventions` 退为完整路径链的条件指针，技能自身声明 `{KNOWLEDGE_DIR}` 默认值（`.agents/knowledge/`，`.mstarc` 可覆盖）。
- bootstrap 的 harness 初始化阶段改为**可选**：默认独立结果是 `STRATEGY.md` + `CONCEPTS.md` + 基线知识文档直接提交，无 `.mstar/`、无 store。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.5.1**。

## [4.5.0] - 2026-11-11

### Harness

- **Acceptance 承载改名：** 完成载荷成员现为 `acceptance: {gate, decision, report}`（原 `qa`），prepare 参数为 `--acceptance-gate`（原 `--qa-gate`），发出的证据标签为 `acceptance.report`。gate 取值仍为 `pm-acceptance`。已存为 `qa` 的完成记录仍可通过读取侧的单一兼容点校验与读取；携带 `qa` 的新提交会被拒绝，并在消息中指明 `acceptance`。prepared 配置中存储的 `qa_gate` 键不变，且不提供别名参数。
- **受影响面：** 归属 skill 正文（`mstar-artifacts`、`mstar-roles` PM 参考、`mstar-use-cli`）、迭代与项目治理参考（`mstar-iteration/references/phase-2-worktree-lease.md`、`mstar-project-governance/references/migration-source-shapes.md`）、`docs/commands.md` / `docs/runtime-reference.md`、重新生成的 ZCode hook bundle（`hooks/session-context.mjs`、`hooks/mstar-write-gate.mjs`，以固定版本 Bun 1.4.0 构建），以及知识库清理：受影响页面只保留现行做法，历史的 `## Source` 溯源与 `QA gate` 标签已移除。
- **已归档迭代缺失的 compass 不再被渲染成当前失败，总览页的缺失通知改为有界摘要。** 仅当所属迭代可确证为历史（catalog 已归档/已取代，或对应权威迭代 workflow 已终止且不再活跃注册）时，投影才把缺失 compass 从必需来源集合中排除；仍活跃注册的迭代照常报错，未知或尚未执行的迭代仍为必需，invalid/inaccessible 仍报错。总览页现在只给出受影响/缺失来源的去重计数、至多三个具名来源与未列出的数量，两种语言均如此；原始诊断消息、内部路径与无界列表不再进入该通知。
- 新增 **`mstar-doc-corpus`** —— 三层文档语料的独立契约（层间边界、specs 骨架、ADR 记录契约、knowledge 文档形状）。它不加载任何生命周期专题、不需要 store；`mstar-knowledge/references/schema.yaml`、`category-mapping.md` 与两轨骨架已迁入其中。
- `mstar-knowledge` 只保留采集与维护：frontmatter 字段表改为指针，catalog 步骤（Capture Phase 6、Maintain Phase 4）**仅在 harness store active 时**适用——无 store 时结果记录 `catalog: n/a (no store)`。
- `mstar-artifacts/references/knowledge-and-designs.md` 现在只拥有过程产物（iteration、plan、SDD、project references、residuals）并委派三层语料；所有入站指针按此拆分。
- `packages/engine/src/roles.ts`：`lintLoadOrder` 按精确名字豁免 `mstar-doc-corpus` 的 core-first 规则——语料撰写先于、且不得要求生命周期加载。
- `mstar lint --type adr`、`mstar lint --type specs` 与 `mstar compound validate <doc>` 行为不变，文档化为**可选**校验器，无需 store 即可运行。
- **issue store 为“主体已删除”的条目新增一个诚实的终态：`obsolete`。** `packages/engine/src/issue.ts` 的单一权威元组现在定义处置词表，所有服务端 schema、过滤器、聚合、历史查询与外发映射都从它派生，不再各自重复维护列表。`obsolete` 关闭要求非空原因与至少一条删除证据引用，并在任何变更前拒绝 `canonicalIssueId`（含 `null`/`""`），以 `issue.invalid-disposition` 及精确的补证据恢复路径拒绝。迁移 19 为追加式，保留既有行、关系与触发器；浏览器投影由同一元组生成，外发 Linear 时 `obsolete` 映射为 `Canceled`。
- **迭代 Phase 1 现把 ADR proposals 与 open issues 作为研究来源。** §1.1 新增两步：经 `mstar path resolve` 解析 `{ADR_DIR}` 并读记录层 `proposed/*/*.md` 的 `Problem` / `Proposal` / `Acceptance criteria`（`TEMPLATE.md` 骨架永不是候选），以及经 `mstar status tech-debt` 与 `mstar issue list --disposition open` 读 issue store。proposal 桶缺失、为空或只剩骨架记为 absence；open issue 列表为空是一次成功读取。桶语义与捕获契约仍留在各自权威文档、不复述。
- **autonomous direction lock 的排序覆盖这两个来源。** open issues 紧跟已承诺的 deferral（`critical` / `high` 优先，关联 milestone 的 issue 视为交付证据），proposed ADRs 排在战略对齐之前，且每个入选候选须引用 path 或 issue id。
- **PM Acceptance 报告名：** review bundle 的推荐报告名由 `qa.md` 改为 `pm-acceptance.md`——文件按承载它的 gate 命名，而不是已退役的席位。`mstar-roles` 的 acceptance 落地规则与 `mstar-artifacts` 的报告表 / durable summary 指针改用新默认（仍允许同目录的其他 basename）；完成载荷的 `qa` 成员、`--qa-gate` 参数与历史 `qa.md` 证据不变。
- **移除 dashboard 的对外集成半边。** `sync-binding` 页面、它的 `#sync-binding` 路由与导航项、`/api/sync-binding` 读取、engine 的 `querySyncBinding` 视图、shell chrome 的导航键以及两种语言的文案已端到端删除；旧的 `#sync-binding` 地址现在落在总览页，旧的 `/api/sync-binding` 请求返回 dashboard 的结构化 `not-found`。dashboard 只渲染本地 `store.db` —— issues/detail、issue-flow、workflows/detail、iterations/detail、roadmap、projects 与 overview 读取保持可用。
- **Scaffold 引导布局：** `mstar harness scaffold` 现在产出 harness 推荐的布局。canonical `.mstar` 片段整体忽略进程根，不再列出 `.mstarc`——进程产物留在本地，布局声明随仓库共享。`scaffoldHarness` 在仓库内无可解析声明、且 harness 目录父目录位于 scaffold 根内时，于该父目录写入 tracked `.mstarc`（`harness_dir` 加 `knowledge_dir` / `specs_dir` / `adr_dir` = `.agents/*`）；在 harness 目录下创建 `plans/` `iterations/` `sdd/` `reviews/` `projects/_default/`；按解析结果（而非硬编码 `.mstar/knowledge` / `.mstar/specs`）创建 `.agents/knowledge|specs|adr` 语料；并为 ADR 树种子 `README.md`、两个模板与四个桶目录（class 目录由首条记录创建）。`harness.scaffold` 将 harness 规则文件写到 `.agents/AGENTS.md`——两种布局下唯一被跟踪的位置。重跑不创建也不改写任何内容；作者所有的既有 `.gitignore` 或 `.mstarc` 永不被改动。
- 更新 `mstar-conventions`（路径符号、初始化步骤、git 跟踪契约、bootstrap 分层）、`mstar-roles/references/project-manager/plan-management.md`，以及新增 ADR `docs/adr/implemented/architecture/2026-11-11-scaffold-result-layout.md`。

### Fixed

- **门禁覆盖的真实组合用例不能再「没跑也算过」地放行 dsh 作业。** `isCiEnvironment()` 现在同时接受非空的 `GITHUB_ACTIONS` 与非空的 `CI`（非空字符串语义不变，字面量 `"false"` 也算已设置），因此未设置 `CI` 的 runner 子进程依旧会执行这十个 `test.if(...)` 真实组合用例，而不是把它们降级为 skip。
- **限定范围的 JUnit 校验只统计受门禁用例。** `Test dsh` 会输出 `.junit-dsh.xml`，紧随其后的 `check:composition-report` 步骤只针对两个带门禁的 spec 文件要求：suite 存在、被跳过的**受门禁用例**为零、**受门禁用例**的执行数量达到清单钉住的下限（2 与 8，与文件清单位于同一处）。受门禁用例以「报告标题带记录在案的 skip 原因」为准，因此这两个文件里同时存在的普通用例不能顶替被删掉的受门禁用例：报告缺失、没有任何已执行的受门禁用例（包括用例很多但受门禁用例被全部删掉的文件）、任一受门禁用例被跳过，或受门禁用例少一个，都会让作业变红。受门禁用例多于下限则放行，参数化不会卡死门禁。普通用例的 skip（包括这两个文件内部的）以及其它文件里的 skip 仍然允许；因为校验是独立步骤，测试步骤自身的退出状态不受影响。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.5.0**。

## [4.4.1] - 2026-11-10

### Documentation

- **mstar-audit 外部制品审查：** 将 SlowMist Agent Security（MIT，v0.1.2）中的 skill/MCP/仓库/URL 审查透镜，以及 MCP Security Checklist 与 OpenClaw Security Practice Guide（均为 MIT）中的 MCP 共存与再审/完整性要点，蒸馏进 `skills/mstar-audit/references/agent-artifact-review.md`。发现项仍走既有格式与 `informational`…`critical` 锚点；链上 AML、社交分享审查、上游 REJECT 评级、「漏报优先于误报」、OpenClaw 夜间审计剧本，以及利用演示材料均不引入。
- **ADR（proposed）：** 记录增量式 Guard 9–11 skill 语料优化与勘误策略——预算优先的 migrate→compress→raise、关闭三文件 Git NEVER allowlist、在不改 carrier 拼写的前提下修正 v4.4.0 后的席位/专题命名，并排定 Wave A–C（body→references 与触发契约收窄）（`docs/adr/proposed/process/2026-11-10-skill-corpus-optimization-errata.md`）。
- **Skills Wave A 勘误：** 计划质量条中的活席位 `QC/QA` 改为 `QC/PM Acceptance`；知识文档中作为写入 skill 的 `mstar-compound` 改为 `mstar-knowledge`；三角色 Git NEVER 引用改写为 Guard 10 可识别的 `→ … § …` 指针并清空 `scripts/rule-duplication.allowlist.json`（`qa.md` / `qa_gate` 等 carrier 不变）。关闭 #699。
- **Skills Wave B（body→references）：** 将 `mstar-branch-worktree` / `mstar-conventions` / `mstar-use-cli` / `mstar-knowledge` / `mstar-phase-gates` 中顶格的渐进披露块迁入新 `references/`（cleanup / L1 diagnostics / gitignore 跟踪 / task-family 索引 / maintain 流程 / playbook-vs-hotfix），**不**提高 Guard 9 上限；每个被改的 `SKILL.md` 保留 ≥10% 余量。叠在 Wave A 之上。关闭 #700。
- **Skills Wave C（触发契约 + 路由）：** 收窄 `mstar-prose` / `mstar-pr-loop` / `mstar-design-system` / `mstar-knowledge` / `mstar-skill-authoring` 过长 `description`（症状/排除，不写 workflow 摘要）；在 `mstar-harness-core` 的 `@project-manager` 典型追加表写入单任务 1–3 skill 最小化规则。叠在 Wave B 之上。关闭 #701。

### Harness

- 新增 `mstar lint --type specs` 与 `--type adr`。specs 由 `lintSpecsTree` / `lintSpecsDoc` 校验：`{class}/` 位置、禁止 `-v<N>` 后缀与日期前缀、禁止历史目录、必填 `Scope` / `Current state` / `Invariants` / `Where it lives` / `Change obligations` 骨架、禁用 ADR 小节、README 索引链接与本地路径披露。ADR 树由 `lintAdrTree` 校验：四桶（`proposed` / `implemented` / `rejected` / `archived`）、class 成员、`Status` 与目录一致、archived 记录的 `Archived: YYYY-MM-DD — …` 行、必填/禁用小节、文件名形状与围栏闭合。
- 将 `scripts/adr-check.ts` 改为 `lintAdrTree` 的薄壳，使仓库的 Guard 12 门禁与产品命令共享同一实现。
- 在 `mstar-artifacts/references/knowledge-and-designs.md` 定义三层文档：knowledge 为可复用经验与方法论，specs 为随代码保持为真的当前状态，ADR 为单一决策及其真实备选与代价；补充 specs 骨架与准入、ADR 四态生命周期（含 archived 准入与冻结）、按层命名、退化规则（tracked 层不承载版本历史，历史在 Git 与 ADR）以及过程产物表。生命周期规则在此 PR 落地；本仓库自己的 `docs/adr` 合同与归档目录在堆叠 PR 中跟进。
- 将 `mstar-conventions` 与 `mstar-knowledge` 的边界表述收窄为指针，并更新 `mstar-artifacts` 索引。
- 新增 tracked `docs/specs/` 语料，描述项目当前架构（分层与数据流、store 作为状态权威、文档语料与边界），并在 `.mstarc` 声明 `specs_dir=docs/specs`。
- 使本仓库的 ADR 合同与基础变更中定义的四态生命周期一致：`docs/adr/README.md` 现记录 `archived/` 桶、其准入、`Archived:` 行与冻结规则，归档 class 目录随树提交。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.4.1**。

## [4.4.0] - 2026-11-09

### Harness

- 在 `docs/adr/implemented/` 新增 **九条架构决策记录**，覆盖那些已超出其工作规格生命周期的决策：standalone 与 iteration 完成路由的区分、单一命令定义生成 CLI/MCP、recovery-first 意图解析、有界评审席位、完整的无分页 dashboard 项目列表、Markdown roadmap 权威、单一静态 store 升级、PR review 分数带，以及基于 marker 的单向 Linear push。
- 按 fate 与领域（`architecture/`、`feature/`、`process/`）归类，每条记录只保留契约要求的现行 `Problem` / `Decision` / `Alternatives considered` / `Consequences` 结构；不搬运实现期的计划正文与本地过程标识。
- 新增可选 Assignment 字段 **`Write domain: control`**（取值 `control` | `work`；缺省 `work`）及其配套字段 **`Control write paths`**：列出该 Assignment 实际写入的过程目标（绝对路径，或相对 `Worktree path` 解析；结尾的 `/` 显式声明目录，因此适用 Git 目录规则如 `!.mstar/notes/`；其余条目**同时**按文件与目录两条规则核验，**两种形状都必须被忽略**——只按文件探测会放过目录内容仍会提交的位置，例如 `.mstar/**` + `!.mstar/notes/` + `!.mstar/notes/**` 下的 `.mstar/notes`，因此任一形状会提交即按 `dispatch.control-write.target-committable` 拒绝；`.mstar/plans/run.md` 在 `.mstar/**` 下两种形状都被忽略）。只写控制检出 gitignored 过程目标的 Assignment 可写 `Worktree path` = 控制根、`Working branch` = 该检出**当前检出**的分支（默认 `main` 的仓库即 `main`；`main` 只是示例，不是字面指令），并豁免默认分支保护；三种分支写法仍全部有效，含 `Branch policy: direct on <branch> — <reason>`。`mstar dispatch validate` 核验 worktree 路径等于控制根、声明的分支（三种写法任一）等于其当前检出分支，并**逐个探测声明的目标**：每个目标必须在两种形状下都被 Git 忽略（结尾带 `/` 的只探目录）且位于控制根内——仓库只忽略 `.mstar/plans/` 时，声明 `plans/` 下的目标即通过；声明被跟踪的目标（如 `.mstar/specs/…`）会被拒。拒绝码为 `dispatch.control-write.control-root-unresolved`、`dispatch.control-write.worktree-not-control`、`dispatch.control-write.branch-mismatch`、`dispatch.control-write.target-committable`、`dispatch.control-write.target-outside-control` 与 `dispatch.control-write.target-unverifiable`，各带明确修复路径。同一核验现已进入共享宿主 dispatch 门禁（`composeDispatchGate`，OpenCode v2 / dsh / omp 的 hard enforcement）——宿主硬门禁不能靠声明该字段绕过；控制根不可核验时 dispatch 仍然被拒，并附修复路径。
- **engine**：`parseAssignmentFields` 用同一 header 语法解析 `Worktree path` / `Write domain` / `Control write paths`；`validateAssignmentFields` 报 `assignment.field.write-domain-unknown`、`assignment.field.control-write-missing-worktree`、`assignment.field.control-write-missing-branch` 与 `assignment.field.control-write-paths-missing`；`dispatch.validate` 与 `composeDispatchGate` 共用 `validateControlWriteAssignment`：通过 `readMainWorktree` 解析控制根、要求 `Worktree path` 等于控制根、把声明的分支（三种写法任一）与控制检出当前分支比对，并用 `probePathOwnership` 逐目标探测（结尾带 `/` 只探目录，其余同时按文件与目录探测，任一形状可提交即拒）；两者都对控制域文本跳过 `assertDefaultBranchProtected`，控制根不可解析或 Git 探测失败仍是带修复路径的拒绝，绝不静默放行。
- **cli**：`mstar dispatch validate` 接受 `main` 上的控制域 Assignment，并以拒绝码 + 修复路径报出新失败。
- 更新 `mstar-branch-worktree`（控制域写入小节）、`mstar-dispatch-gates`（Assignment 字段清单）与 `mstar-roles/references/project-manager/dispatch-and-assignment.md`（模板 + 字段表）。
- **存量 `delivery.proof` 块重新按历史读取。** 中间版本曾持久化这个 close 自有的成员，导致那时写入的 store 在持久状态校验时报 `unknown member(s) proof`，进而变成 gate 的 `PHASE6_INVALID_SNAPSHOT` 与 `mstar status validate` 的 invalid workflow。`storedDeliveryEvidence` 现在在每条读取路径上像 `pr` / `completion` / 自由文本 `merge` 一样丢弃它；delivery patch 写入依旧拒绝这四者。
- **证明的归属只在一处陈述。** §4f 段落标题、`verifyDeliveryEvidence` 文档注释、生命周期 transition 的头注释与契约 §4(g) 现在都描述代码实际行为：终态 close 只跑一次 merge 证明，只读 Phase-6 gate 读取已存的终态事实。
- merge 证明的拒绝文案不再建议 `mstar workflow reopen` —— 该命令对这条路径能到达的所有终态都拒绝。
- **一份容忍，所有读者共用。** store、projection、Phase-6 gate 与各 host 的文件门禁都以同样的方式把退役成员读作历史 —— 手写文件中已存在的成员保持有效可写，因为改写历史不是修复。仍然拒绝它们的是 delivery patch 写入（`deliveryEvidenceMembers` + 严格的 delivery 形状），因此没有任何 verb 会记录它们；整文档路径（手写文件，或原样携带 header 的 legacy import）仍可能带进来，把它读回属于保留历史而非修复。
- **`plan complete` 从记录的工作树推导 source/review 提交。** `source_sha` 与 `review_head` 原本是引擎在放行完成前就已重读的 checkout `HEAD` 的两个名字：两者在证据文档中改为可选，写入完成记录的是推导出的 `HEAD`。
- **`review_base` 变为可选出处，不再是必需锚点。** 提供时仍校验其为该 checkout 的提交且为 source 的祖先；省略时记录 `null`，不再凭空生成一个在目标分支合入后就错误的 merge-base。
- **提供的提交只做校验、不被信任：** `source_sha`/`review_head` 必须等于工作树 `HEAD`，提供的 `review_base` 必须是祖先，否则 complete 以 `coordination.git-proof` 拒绝；任何提供值仍校验格式。迭代与 report-only 路由保持原有的「需证明 / 无需证明」划分。
- 更新 `mstar-use-cli/references/plan-and-workflow.md`（complete 载荷）与 `mstar-roles/references/project-manager/plan-management.md`（行完成路由）。
- **交付证据不再携带手工记录的 PR 身份。** `delivery.pr` 成员删除：PR head/target 就是注册的 `branch.work` / `branch.target` 锚点（契约 §4d），记录副本会被当作未使用成员拒绝，修锚点也不会再撞上冻结的身份。
- **`delivery.merge` 只保留一个可选事实：provider commit。** 形状为 `{ commit?: string }`（小写 40/64 位完整 commit id）。原先只是自由文本、却被用来放行 `completed` 的 `provider` / `evidence` 自述已删除。
- **merge 由本地 Git 关联证明，close 与 Phase-6 gate 共用同一条规则。** `verifyDeliveryEvidence` 先跑纯证据规则，再在 plan 行记录的 `metadata.worktree_path` 内做关联证明（多个记录中优先能解析目标引用的那个，被重指向别的 clone 的路径无法决定结论）：目标引用**远端优先**（`refs/remotes/origin/<target>`，缺失则取 `refs/heads/<target>`），因为 provider merge 落在远端，`git fetch` 推进的是远端引用而本地 head 可能滞后；`branch.work` tip（本地引用优先）是祖先即通过；否则每个交付提交都已有 patch 等价的上游提交（`git cherry <target> <tip>` 非空且每行 `-`）即通过，无需任何记录值——但仅限不含 merge commit 的交付历史（`<target>..<tip>` 无 merge 提交；`git cherry` 从不上报 merge，只有 merge 引入的内容会被它隐藏）；否则记录的 `merge.commit` 只有在「真实存在 + 被目标包含 + 携带本次交付的 diff（`<commit>^..<commit>` 与 `fork..tip` 的 `git patch-id --stable` 相等）」时才通过。仅“从目标可达”不构成证明。两者不可能给出不同结论；未证明的 merge 在两条路径上都是 `PHASE6_DELIVERY_MERGE_UNPROVEN`。
- **已存记录保持可读。** 旧形状写入的快照保留其 `delivery.pr` 与自由文本 `merge` 作为历史：持久状态校验把这些成员视为不存在，而不是判整份快照无效（与改名前的 `branch.source` 同一种读兼容）。写路径依旧拒绝它们。
- **拒绝既说原因也给可执行恢复。** 明确区分失败的那条关联：交付分支无引用、tip 不在目标内、提交在上游没有 patch 等价副本、记录的 commit 不存在、或记录的 commit patch id 与交付 diff 不同；并指向：先在 plan checkout 内 fetch 目标分支、恢复交付分支引用、重试，或通过 `mstar workflow evidence` 记录 provider merge/squash commit。不新增任何网络/provider 调用，Git 读取全部沿用既有 argv 数组 helper。
- **已知边界写进文档而不是藏起来：** 无 merge commit 的 rebase 与单提交 squash 由 `git cherry` 自证（交付历史一旦含 merge commit，该捷径不适用，需记录 provider commit 或被拒绝）；多提交 squash 无法靠 patch 等价证明（逐提交 patch id 与合并后的单一 patch 不同），必须记录 provider commit；解决冲突后内容改变的 squash 没有本地证明，终态走 `mstar workflow lifecycle --status stopped|failed --reason`；目标在本地与远端都没有引用时是拒绝而非放行（单纯本地 head 滞后不算，因为先读远端引用）。证明只属于 close，且只做一次：只读 Phase-6 gate 读取已存的终态事实，不再重审 checkout 已被常规清理移除的 merge，因此 completed lifecycle 在 `worktree cleanup --apply` 之后仍然通过。
- `mstar workflow evidence` 发布新形状（`merge { commit? }`：成员可选，但一旦提供就必须带 `commit`，CLI schema 现在同样要求；无 `pr`）与对应 help；随重复身份一起删除的还有锚点/PR 不一致的告警与 close 时的不变性拒绝。
- 更新 `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`（§3 阶段表、§4d/§4f/§4g）、`mstar-iteration/references/phase-6-post-merge-close.md`、`mstar-artifacts/references/status-and-residuals.md`、`mstar-artifacts/templates/plan.main.md`。
- **report-only 的履行门禁删除。** `verification/report-only` 不再要求在 `plan complete` 或终端 close 之前记录 `delivery.completion`。`completion` 成员从 `WorkflowDeliveryEvidence`、结构校验器与 `mstar workflow evidence` 载荷中删除；记录它会被当作未使用成员拒绝。
- **`completion_policy` 保留为注册期声明。** 注册的策略声明交付物是什么，而不是一个用无人校验的自述句去履行的运行时产物。该路由的 `verifyDeliveryEvidence` 只返回纯 consult 结果——没有 Git 证明，也没有履行查询。
- **该路由上 `completed` 的含义现在是明确的：** 所有行 `Done` 加 QC/QA。report-only 的 `completed` 不再声称存在已记录的自述证据；真实环境或外部产物证明不在本路由范围内，也不再被一个字符串模仿。
- **已存记录保持可读。** 旧形状写入的快照保留其 `delivery.completion` 作为历史：持久状态校验会丢弃它（与 `delivery.pr`、自由文本 `merge` 相同的读兼容），而所有写路径都拒绝它。
- 更新 `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`（§1、§3 路由表、§4g、§7、绑定负面清单）、`mstar-roles/references/project-manager/plan-management.md`、`mstar-iteration/references/phase-6-post-merge-close.md` 与 `mstar-use-cli/references/plan-and-workflow.md`。
- **harness 根只从主 worktree 解析。** `resolveHarnessDir` 不再采用 linked worktree 里被跟踪的 `.mstarc` 副本：起点所在的 Git checkout 与主 worktree 不同时经主根解析，worktree 不会再被当成进程根。主 checkout 的子目录保持原有向上探测阶梯，`opts.localProbe` 保留"只看调用方 checkout"的本地探测。
- **tracked 结果跟随调用方 checkout。** `resolveTrackedResultDir`（`mstar path resolve`、`mstar path check` 与 catalog 使用）先按主 checkout 计算目标，再在该路径未被 Git 忽略时映射到调用方 checkout；被忽略的目标、harness 目录内的目标，以及另一仓库的 checkout 都留在主 checkout。`StoreContext` 新增可选 `checkoutRoot` 供 catalog 根使用。
- **Git 探测收敛为一份实现。** 路径解析器、`path check`、worktree 检查与 host 写入门禁共用 `engine/src/git-probe.ts`，取代三份分歧副本：`mainWorktreeRoot` 解析 `git worktree list --porcelain -z`（C-quote 路径不再产生错误根），`checkoutRoot` 是唯一的 `rev-parse --show-toplevel` 探测，`gitIgnored` 保留明确的"Git 无法回答"状态。所有探测受 `MSTAR_GIT_PROBE_TIMEOUT_MS` 约束。
- **探测失败 fail-closed。** `resolveHarnessDir` 只在能改变答案时运行主根/checkout 探测（`localProbe`/`workspaceRoot` 短路）；当调用方 checkout 已知而主根不可读时返回无 harness 根，而不是静默采用 worktree 自身。
- **catalog 的 `repository` 根跟随调用方 checkout。** linked worktree 调用在同仓库时按自己的 checkout 解析 `repository`；`harness`、`plans`、`iterations` 仍在 control checkout，一次 catalog 操作只回答一个 checkout。
- **知识库迁移到 `docs/knowledge/`。** 仓库在 `.mstarc` 声明 `knowledge_dir=docs/knowledge`，知识语料从被忽略的 harness 产物变为可跟踪结果；13 篇已退役文档仍留在本地（被 Git 忽略）的归档树 `.mstar/archived/knowledge/`。
- 引用旧 `.mstar/knowledge/` 路径的 live 文档已改指新位置，一处引用该路径的已跟踪 changelog fragment 同步修正。
- **omp 宿主基线 `18.16.0` → `18.18.3`**（根与 `@mstar-harness/omp` 开发依赖）。可选 peer 保持 `^18.3.0`（任意 18.x 宿主），消费者约束不变；`bun.lock` 将 `@oh-my-pi/*` 栈重新解析到 `18.18.3`，并移除该版本线不再携带的 provider 依赖。
- 无需适配层改动：插件消费的是扩展/插件加载器、session manager、event bus、MCP 工具桥与 legacy pi-ai shim 面，这些在 `18.16.0` → `18.18.3` 之间未变形（该版本线的破坏性条目是 `ask` 工具形态、`logoutCredential`、`SessionStorage.hasAssistantTurn` 与 Rust SDK 类型）。
- **保留检查输出重新变为可选。** 任务报告中的命令 + 实测结果即默认证据；仅当 Assignment 要求、或原始文本对评审确实重要（很长、被截断、有争议）时，才值得把检查重定向到 `{SDD_DIR}/evidence/<task-id>.log`。
- 更新 `mstar-sdd`（`file-handoffs.md` § Optional retained output、两份 implementer prompt、`SKILL.md`）、`mstar-review-qc` 与 `qa-engineer`（含 `acceptance-gate.md`）：评审者与 QA 仅在任务报告引用日志时套用保留日志映射，完整性、覆盖、复用与绝不重跑规则保持不变。
- 新增 **`mstar path check [path]`**：只读、按 Git 实况判定的路径归属检查（exit `0` 干净、`1` 有 findings）。判定所有者的是「是否被忽略」而非目录名：被忽略的路径落在 control checkout 之外报 `path.process-outside-control`，可提交的路径落在调用方自己的 checkout 之外报 `path.result-outside-worktree`，git 无法给出结论报 `path.unverifiable`——三者都是 finding。tracked 结果域（`specs` / `knowledge` / `adr`）被 Git 忽略时只产生 **warning** 而非失败（`path.result-ignored`，exit `0`）：这类内容永远无法提交或共享，因此被全量 gitignore 的 `.mstar/specs` 只要正确留在 control checkout 就是「干净 + warning」，warning 指向 `.agents/` 或 `.mstarc`。不带参数时 envelope 分别报告 `trackedHarness` 与 `processHarness`，且 `findings` 与 `warnings` 分开；带 `path` 时按同样规则只核该目标。
- **engine**：`resolveSpecsDir` 在 harness 目录与 `docs/specs` 之间新增 `.agents/specs`（完整链：`.mstarc` `specs_dir` → `{HARNESS_DIR}/specs` → `.agents/specs` → `docs/specs` → 根 `specs` → legacy `designs`）；`resolveKnowledgeDir` 新增 `.agents/knowledge` 候选；新增 `resolveAdrDir`，链为 `.mstarc` `adr_dir` → `{HARNESS_DIR}/adr` → `.agents/adr` → `docs/adr`。`.mstarc` 新增 `adr_dir` 键（`MstarcStringKey` `adrDir`）。`.mstar/` 被全量 gitignore 的仓库因此可在 `.agents/` 下解析 tracked 结果。canonical `.gitignore` snippet 现在与 specs、knowledge 对称地重新包含 `adr/`（`!.mstar/adr/` + `!.mstar/adr/**`，`.agents` 侧同理），scaffold 出的仓库因此可以提交 ADR；已由作者声明的 `.gitignore` 仍保持原样不动。`resolveHarnessDir` 新增 `ignoreEnvOverride` 选项，调用方可解析 checkout 本地的 tracked 结果而不被 `MSTAR_HARNESS_DIR` 重定向。
- **cli**：`mstar path resolve` 输出新增 `knowledgeDir` 与 `adrDir`。`mstar_path --action check` 在 MCP harness-root 契约中被归类为 root-free（`ROOT_FREE_COMMANDS` 成员，并带 launch-directory 默认 subject），因此在未固定 root 的连接上可调用，且当调用路径会取自宿主 launch directory 时按调用拒绝；`path check` 现在用 `ignoreEnvOverride` 从调用方 checkout 解析 tracked 结果 harness，指向控制 harness 的 `MSTAR_HARNESS_DIR` 不再重定向所报告的 checkout。
- 更新 `mstar-conventions`（`{ADR_DIR}` 符号、`.mstarc` `adr_dir` 键、specs/knowledge/adr 解析链、harness 根全量忽略时的 `.agents/` 规则与 `mstar path check`）、其 `references/artifact-storage-paths.md`、`mstar-use-cli/references/checks-and-lints.md`、`mstar-artifacts/references/knowledge-and-designs.md` 与 `docs/runtime-reference.md`。
- **PM Acceptance 替代 QA 角色：**移除专职 `qa-engineer` 与风险分级派发。所有规模功能、缺陷修复、UI／残留问题及 report-only 范围均由主 PM 负责证据驱动验收，L2 review 与独立 QC 保持不变。
- **有界检查、保留证据：**PM 可为具名验收缺口直接执行短小有界检查，但不得代做实现、编写测试、长套件或运维。每条必需 AC 保留证据、结果、适用性与 issue 处置。沿用 `qa` 完成载体；历史在途 `mandatory` 行通过普通 prepare 的 `--qa-gate pm-acceptance` 恢复，保留旧记录与真实作者。
- **历史完成回执重放：**对已提交的 `mandatory` 完成请求精确重试时返回原回执；新的 `mandatory` 完成请求仍会被拒绝。
- **交付策略对齐：**路由标识主 PM 而非验收流程；report-only 按已登记政策与 QC／PM Acceptance 完成，无需额外 fulfilment payload；reprepare 省略 `findingsCleanup` 时保留已记录的清理策略。
- **安全退役 Codex 角色：**init 将可识别的旧 QA 路由文件备份到 agent 发现范围之外；doctor 提示残留文件，来源不明或自定义的文件保留供用户检查。
- **删除 `mstar sdd evidence capture|verify`。** 没有任何门禁读取所保留的证据包：记录 schema、输入摘要、工具指纹与复用评估一并移除，CLI capture 运行器及其 MCP effects 同样删除。
- 保留一次检查的输出现在就是重定向到 `{SDD_DIR}/evidence/` 下的日志文件，并在报告中引用该路径；评审者读取原始日志，绝不重跑命令。
- 其余 `mstar sdd` 动词（`workspace`、`task-brief`、`review-package`、`check-context`）保持不变。
- **PR 审查只接纳缺陷，不收润色建议。** Finding 必须指出本次变更新增或加剧的可观察错误后果，唯一例外是本次变更新增、有仓库范例引用且修复不改变行为的约定不一致 `nit`；测试和文档仍须满足错误产物限制。缺失或薄弱测试、覆盖率要求、文档润色、命名、格式或抽象偏好，以及依赖执行才能确定的声明均不接纳。合成阶段对 `may-fix` 和 `nit` 先判断准入，再核对证据。
- **从 engine、commands 命令族及 CLI 移除 `unverified` 结果通道。** 删除 `--unverified` 参数、报告键、计数桶、扣分及展示行。运行时证明归 CI、QA 和显式请求的 E2E；审查不再保留或计分依赖执行才能确定的声明。
- **engine-check callout 收敛为单一契约。** `skills/**` 中 46 处 `**Engine check (when available):**` 引用块改为一行式 callout（只写确切命令），契约集中到 `mstar-use-cli/references/checks-and-lints.md` 的 § Engine check callouts。callout 标记与指针形态现由 `scripts/skill-callout-contract.ts` 独占，`drift-lint.ts` 与 `standalone-smoke.ts` 共同消费，因此 Guard 1（CLI 引用与 engine 导出校验）与 Guard 6（重复 body 检测）覆盖 **48** 处而非 46 处——原先两处既有的 `**Engine check:**` 引用块对两个守卫都不可见——且 standalone 检查现在断言 callout 数量非零、每处都带共享契约指针，扫描被改名或损坏时不再可能空转通过。`CONCEPTS.md` 定义已改为受守卫的形态。
- **PM 派发仪式改为条件清单。** `mstar-roles/references/project-manager.md` 删除可打印的 14 问自检与 16 字段 `Pre-implement Gate Check` 回执，保留的条件合并为一份 `## Dispatch preconditions (hard block)`；Task Board 一节只保留 plan 行没有承载的内容。`mstar-dispatch-gates` 的两节承接方反递归文本折叠为一段，指向 `mstar-roles/references/_shared/leaf-executor-core.md` 中既有的所有者。`.cursor/skills/mstar-routing-eval/assets/routing-evals.json` 重定向四条引用了已删除回执字段的断言，其 `hard_fail_if` 触发条件仍然生效。
- **证据选择与测试可靠性有了归属。** `mstar-coding-behavior/references/evidence-selection.md` 给出「变更类型 → 最小充分证据」映射；`references/test-reliability.md` 承载执行拓扑、资源原子分配、进程全局状态收容、超时预算、静默销毁、回归证明以及拒绝掩盖 flake——对 `docs/knowledge/testing-patterns/verification-redundancy-and-unholdable-gates.md` 已拥有的主题只做指针，不重复陈述。
- **上下文经济、散文真实性与删除判据。** `mstar-skill-authoring/references/context-economy.md` 承载面向模型文本的逐轮成本（最小起始、显式可发现、约束前置、有界输出、局部上下文、总工作量核算，外加三条工具定义规则与改动前后度量规则）。`mstar-prose` 新增事实核查规则（关于操作、默认值或错误的断言，只有在当前树上真跑过才可写入；该规则判真实，HEAD 测试判可解）。`mstar-knowledge` Maintain 新增「未来决策价值」判据（删除 / 保留 / 归档 / 活提案永不归档 / 拒绝项仍需有诱惑力才保留），并把原本散在该处的三段碎片合并为一处。
- **simplify 审计的证明门槛。** `mstar-audit/references/audit-playbook.md` § 5 给出移除候选的六项证明（当前 owner、生产者到消费者路径、消失的部分、保留的部分、放弃的能力或兼容性、最强保留理由），并把每条拒绝判定分级为：移除不可达行为、收窄公开行为并声明损失、或受保护义务。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.4.0**。

## [4.3.0] - 2026-11-08

### Harness

- 在 `bun run validation:drift` 中新增 **Guard 12**：遍历 `docs/adr/`，执行 ADR 记录契约——`{bucket}/{class}/yyyy-mm-dd-topic.md` 归属、`Status: <bucket> — <why>` 行与所在 bucket 一致、各生命周期的必需与禁用小节，以及禁止 `INDEX.md`。被批准的非记录文件（`README.md`、`{bucket}/TEMPLATE.md`、`.gitkeep`）忽略。
- 每条拒绝都携带八个契约码之一（`adr.bucket-unknown`、`adr.class-unknown`、`adr.status-mismatch`、`adr.section-missing`、`adr.section-banned`、`adr.index-forbidden`、`adr.name-shape`、`adr.fence-unclosed`），点明出错文件，并附 `recovery` 字符串指明确切修法——三个合法 bucket、六个合法 class、`yyyy-mm-dd-topic.md` 与合法示例、缺失的小节标题、被禁小节的折叠/删除、bucket 移动或索引删除。
- 未闭合的代码围栏以 `adr.fence-unclosed` 判该记录失败，而不是隐去其尾部：检查通过共享的 CommonMark 围栏扫描器读取标题，遇到不配对的围栏即停止，因此被禁小节不会逃逸，必需小节也不会被误报缺失。
- 该守卫在 drift 页脚输出 `Guard 12 ADR format N records, M failures`。在目录树建立之前它报告零条记录——这是空语料的正确读数，不是关闭守卫的理由。
- `scripts/adr-check.test.ts` 覆盖全部错误码加一个格式正确的正例，并已列入 CI `Test scripts` 文件集，语义不会静默停止运行。
- 新增 **ADR 常驻规则**：`AGENTS.md` 增加一行 `Where to edit` 表项与一条 working rule，明确 `docs/adr/` 是「必须比 plan 更长寿的决策理由」的唯一归属地；`mstar-artifacts` 的 durable-summaries 参考与 `mstar-knowledge` 的归档/删除判定，各以一句指针指向同一棵树，而不是把理由留在自己身上。
- 三处新增均为指针：记录契约、骨架与生命周期仍只在 `docs/adr/README.md` 中陈述。
- 新增 **`docs/adr/` 决策记录树**：三个 bucket（`proposed`、`implemented`、`rejected`）× 六个 class（`feature`、`bug-fix`、`simplification`、`architecture`、`process`、`testing`）；`docs/adr/README.md` 写明持久决策三问、三类豁免、目录形状、生命周期迁移与被明确排除的结构（`archived/`、`INDEX.md`、双语副本）。
- 新增两套骨架：`proposed/TEMPLATE.md`（`Problem` → `Proposal` → `Alternatives considered` → `Acceptance criteria` → `Risks`）与 `implemented/TEMPLATE.md`（`Problem` → `Decision` → `Alternatives considered` → `Consequences`）。`rejected/` 不设第三套模板——它复用 proposed 骨架并冻结正文，因此否决理由落在 status 行而不是新增小节。
- 迁移唯一一条既有记录至 `docs/adr/implemented/architecture/2026-10-19-dsh-native-identity-channels.md`：`Context` 改为 `Problem`，`Superseded rationale: /mstar-execution` 改为 `Alternatives considered`，并以现在时 `Decision` 陈述正文早已确立的原生身份设计。其状态改为裸 `Status: implemented — …` 行，自述路径指向新位置。
- 同步旧路径的全部入站引用——dsh 包 README 双语对及其 i18n 记录、leaf-seat 门禁注释，以及引用旧小节名的 dsh reference-extraction 片段。
- **移除测试套件中所有的字节快照、digest 相等与硬编码内容断言。** 这类断言在构造上就不稳定 —— 只读打开 SQLite 会在库旁留下 `-wal`/`-shm`，未落盘的写入可能只存在于 WAL，构建产物随 bun 版本不同，空白与键序会变 —— 而且它们描述的是实现字节，不是被测行为。`AGENTS.md` 现以同样措辞写明该禁令，包括：hash 仍可作为**输入**计算，但绝不能是断言比较的对象。
- `MCP control-root admission class > an absolute harness B from a host launched in A touches only B`（I-001050）改为断言 store 的 `issues` 与 `store_operations` 行数，不再做目录快照。已做红验证：把 capture 指向 `A` 时报 `issues: 1`。
- `prreview-execution-cli`、`sdd-evidence`、`migrate`、`projection`、`execution-ledgers`、`store-upgrade-minimal`、`execution-consumers`、`evaluation-integrity`、`review-advice`、`runtime`、`execution-host-inventory`、`prepare-release`、`core` 及 skill-eval 套件去掉了 digest 与写死版本断言；每个测试保留其行为断言。
- 新增一个伴随测试锁定新行数断言所依赖的契约：只读打开 store 不会改变这些行数。
- `@mstar-harness/omp` 不再计算或返回 inventory 摘要：`historyExportBodyDigest`、`historyExportDigest` 与 `inventoryDigest` 已移除，`export` 只带文档本身。仓库内没有任何代码读取或比较它们，而它们唯一的测试表达形式就是摘要比较。
- 删除 `skills/mstar-design-md/references/vercel-example.md`：那份带注释的 Geist `DESIGN.md` 复述了模板已经承载的骨架，而它所参照的外部项目本身可链接。`SKILL.md` 的两处引用与其 Guard 9 预算条目一并移除。
- 将 `references/design-md-spec.md` 从 508 行压缩到 176 行，只保留规范条款。引擎强制的每条规则都保留：必需的 frontmatter 分组及其 map 形态、颜色取值格式、五属性 typography 对象（`fontFamily`/`fontSize` 非空）、`spacing.base` 加数字倍数键与 px 值、px 的 `rounded` 值、必须能在 `colors`/`typography`/`rounded` 内解析的 `{path}` 引用、`"[...]"` 占位规则，以及 light/dark 双向 parity 要求；十步色阶语义、各节约定与实现映射表同样保留。删除的是模板已提供的示例块与各节的层级提示。
- 完整性层级现在只有一个家：`design-md-spec.md` 新增 §7，定义 Level 1–3、逐级累计的通过规则、`BELOW_MVP`/`MVP`/`Standard`/`Production` 判定词表、仅凭 frontmatter 的审计最高只到 Standard 的正文确认上限，以及占位标记的升级路径。`references/completeness-checklist.md` 保留其可勾选项，改为引用 §7，不再复述各层级的目的、判定与能力清单；`SKILL.md` 的 Evidence 节同样收敛为指针。
- `SKILL.md` 明确本 skill 内部文件冲突时的裁决：规则以 spec 为准，形态以 template 为准；与已述规则冲突的模板即缺陷。
- **`mstar-host` → `references/dsh.md` 现在只保留编排者实际要行动的内容**：识别 token、委派通道选择、派发形态、`roleGate` / `dispatchBinding`、QC 与 SDD 派发默认值、以及 gotchas。所有插件内部事实改为指向 `packages/dsh/README.md`，每个迁出块留一行指针——`§ Web client plugin (workflow panel)`、`§ Gates`、`§ Native command surface`、`§ Agent-flow ledger`。1034 → 573 行。
- README 只收其既有节缺失的增量，绝不整段搬运：面板的 settle-派发配对、无 compass 时的迭代推断与当前面板 QA 范围；受门禁的载体清单、`.mstarc` enforcement 来源、store 权威拒绝类、register 类型分类，以及新增的 **`§ Execution read route`**（engine 解析器、DB 权威、五梯级生命周期顺序与 `unbound-multi-active`）；MCP 参数拒绝的聚合；账本的单记录路径、结算分支、子身份关联边界、立即缓存失效、逐事件边界的目标准校验与维护者视角。`README.zh.md` 逐项镜像，`README.i18n.yaml` 重录两侧 blob 哈希。
- 直接删除、不迁移：十二个已移除的 `mstar_<family>_<action>` 镜像与已退役的 `mstar/engineStatus` 叙述。其理由已记录于 `docs/adr/implemented/architecture/2026-10-19-dsh-native-identity-channels.md` § Alternatives considered，HEAD 上的读者不再面对一份不存在的工具清单。
- `dsh.md` 仍高于 plan 的 300 行目标，实测 **573 行**：存活章节均为编排文本（委派通道、PM dispatch、只读扇出、harness 目录 / `dispatchBinding`），抽取过程不得裁剪。
- **dsh 四个只读扇出脚本现在是真实文件。** `mstar-qc-tri`、`mstar-audit-fanout`、`mstar-pr-seats` 与 `mstar-review-single` 从 `dsh-workflow-scripts.md` 的围栏块**逐字节**迁入 `packages/dsh/workflows/*.js`（创建文件前先记录每个正文的 SHA-256）。内联在 skill 里时，这份已发布产物既不能被当作脚本读取或 diff，也能在无审查的情况下被改写。
- **参考文档变为调用契约。** `skills/mstar-host/references/dsh-workflow-scripts.md` 由 626 行降至 115 行：每个脚本保留何时使用、`meta` 身份、必需 `args` 及其守卫、只读保证、席位数路由摘要——包括不得占用 roster 席位的单席 SDD task 审查——以及失败面。编排指令一条未删。
- **`reportsDir` 不再是必填参数。** `mstar-pr-seats` 从未读取它——席位是只读的，findings 由结果返回，review run 目录归调用方所有。守卫不再因调用缺省该参数而拒绝。
- **交付面由源派生，而非钉死。** `scripts/dsh-workflow-files-contract.test.ts` 从 `packages/dsh/workflows/` 读取已发布集合，断言每个正文可解析、`package.json` 会发布该目录、且 skill 的 `meta` 身份与 `**File**` 锚点正好指向这些文件——重命名、新增脚本或目录未发布都会失败，无需改测试。`scripts/dsh-workflow-script-bounds.test.ts` 改为执行已发布的 `mstar-audit-fanout.js`，不再从 Markdown 抽取文本，因此池深行为测量的是真正运行的那份文件。
- `packages/dsh/README.md` 新增 `§ Workflow scripts`——文件、用途与必需 `args`——中文侧同步镜像，`README.i18n.yaml` 已重录。该包 `files` 现包含 `workflows`，因此发布的 tarball 会带上这四个脚本（`npm pack --dry-run` 四个全列），`scripts/packaging-manifests/{manifest,dsh}.json` 中记录的包摘要同步该清单改动。
- **`mstar-engine-legacy` 现在是一份 39 行的执行状态边界，不再是散文档案。** 四份逐字重述的文件已删除，规则保留在其活着的 owner 上：`qc-seat-n-restatements.md`（`mstar-review-qc/SKILL.md` + `mstar-dispatch-gates`）、`anti-recursion-checklists.md`（`mstar-roles/references/_shared/leaf-executor-core.md` + `mstar-dispatch-gates`）、`lease-protocol.md`（`mstar-branch-worktree` + `mstar-harness-core` § 定向执行与验证边界），以及没有任何消费方的 `engine-check-boilerplate.md`。加载条件收紧到唯一剩下的那件事：engine-absent 宿主上执行状态即对话追踪（no-plan mode），不重建任何文件执行路径。
- **`migration-source-shapes.md` 并入 `status-field-history.md` 后迁至 `skills/mstar-project-governance/references/`**（185 行）。迁移跟随读者：唯一消费方是 `mstar store upgrade` 操作者，按构造必然 engine-present，而归档的加载门禁恰好排除该宿主。v1 root / `plans[]` / `plans[].metadata` / root-`metadata` 字段表、v1 archive 形状与 v1→v2 目的地映射逐字搬入；residual 条目契约、severity/lifecycle 表、jq 示例、plan-key 与 v2 root 的重复段不再搬运，因为 shapes 文档已自带。归档不点名目的地——其 inbound-only 规则禁止指向其它专题 skill。
- **所有指针跟随文件迁移**：七个 skill 文件、`status.ts` / `workflow.ts` / `iteration.ts` 的十二条 spec 注释行，以及 `drift-lint` 的 archive 引用红探针（现以 `SKILL.md` 为 fixture）。`scripts/skill-budgets.manifest.json` 删除五个条目并为新位置声明 190 行上限，Guard 9 的双向漂移检查因此仍然诚实。
- **Guard 10 失去最后一个 engine-legacy 例外**：删除 `anti-recursion-checklists.md` 后，`Blocked — recursive dispatch refused` 组（`cd86ebe41f51`）的两处位点只剩一处；Guard 10 没有陈旧检测，因此白名单条目在同一提交中移除。`validation:drift` 报告 0 个重复组，仅余 1 条白名单条目。
- 合并 `mstar-compound`（结晶）与 `mstar-compound-refresh`（维护）为一个 **`mstar-knowledge`** skill：两者拥有同一族产物（`{KNOWLEDGE_DIR}` 文档 + `CONCEPTS.md`）、同一张字段表（`references/schema.yaml`）与相邻的触发条件，因此结晶与维护改为同一 skill 的两个 workflow 节，不再需要跨 skill 解析引用路径。正文按五问顺序组织：`Load order` → `Purpose` → `When to use / Skip` → `Workflow — Capture` → `Workflow — Maintain` → `Decision Rules` → `Evidence` → `References`。
- 这是**结构性**合并而非改写：两个输入的行为规则一条不少。完整搬入的有 Q1–Q8 自检与决策矩阵、「Iteration package promotion」锚点及其五步表、HARD 调用方/执行方接口边界、五种维护结论与「拒绝方案」护栏和校准注记、Core rules 1–7（含 iteration-start §1.6 归档门禁例外与「Not adopted」注记）、维护写面与禁止目录、维护六阶段，以及两处 engine-check。消失的只有身份面、重复的 `Load order`、`## Support files` 标题与跨 skill 路径解析块，其内容均已重新落位。
- 字段表只有一个家：`references/schema.yaml` 仍是唯一的字段枚举。Phase 3.2 的 frontmatter 块改为指向该 schema 的一行一字段速查表，`assets/resolution-template.md` 的两处 frontmatter 块改为指针；正文骨架结构不变。
- Capture Phase 7 的 flag、中度重叠的 consolidation flag 与 Phase 5 的全仓 bootstrap 指针，现指向本 skill 的 `## Workflow — Maintain`，不再指向第二个 skill。`## When to use / Skip` 明确了触发边界：per-plan `Done` 不触发任何一条 workflow；迭代中途的读者只能更新单篇重叠文档（加 `last_updated`），不得发起维护巡检。
- 引用文件名保持不变（`references/compound-workflow.md`、`references/project-knowledge-bootstrap.md`），因此所有指向工作流细节与 bootstrap 流程的既有路径在合并后的目录下仍然成立。「compound disposition」交付尾段阶段名、`mstar compound validate` CLI 家族、`mstar_compound` MCP 工具与引擎 `compound.*` 违规码均未改动 —— 它们命名的是生命周期/引擎/API 表面，不是被删除的两个 skill。
- 修复了整份语料中对两个被删 skill 的全部引用：`mstar-harness-core` 的加载矩阵与专题索引（两行并为一行，26 → 25 个 skill）、`mstar-roles` 的 PM preset、`mstar-artifacts`、`mstar-conventions`（skill 正文与 artifact-storage-paths 的写入方列）、`mstar-iteration`（skill 正文、Phase 1/3 细则、产物边界、语料卫生、compass 模板、command 不变量）、`mstar-phase-gates`、`mstar-dispatch-gates`、`mstar-host/references/dsh.md`、`mstar-use-cli/references/checks-and-lints.md`、`mstar-skill-authoring/references/skillsbench-authoring.md`、`mstar-roles/references/{code-reviewer,writing-specialist,project-manager/plan-management}.md`、`INSTALL.md`、`docs/runtime-reference.md`、`compound` CLI 家族的 owning-skill 映射、引擎 `compound` 模块的注释与违规文本，以及一个 skill-eval fixture。
- `mstar-artifacts/references/plan-workflow-lifecycle-contract.md` 由 161 行 append-only 改写为 59 行全 live 条文：三条带日期的 amendment 内联进各自统辖的章节；被 amendment 自身宣布冻结/历史化的条款（§3 文件证据与顺序、§4(a) 文件注册原语、§4(g) 文件关闭顺序、§6 文件路线 seam 成员、§7 答案已在正文复述的决策表）删除；所有 `packages/engine/src/*:<lines>` 锚点改为符号名——文件自己的头部就声明这些区间仅为导览。
- 已退役的文件执行路线保留为一行历史陈述（存在至 2026-10），而非约 80 行冻结描述；ACTIVE store 路线、delivery-kind 声明、§3 路由表、§4a–g 证据契约、§5 失败语义与 §6 seam S1–S3 全部保留且章节编号不变，语料中既有的 `§1`/`§4a`/`§5` 指针继续可解析。
- `mstar migrate` 矛盾按源码裁定：2026-10-10 的「保留迁移工具经 `mstar migrate` 写 staging」条款与 2026-10-12 amendment 及 `status-and-residuals.md` 相互矛盾。实测行为（2026-11-08 运行 CLI）：`mstar migrate` 以 `migrate.verb-retired` 拒绝（exit 1）并指名 `mstar store upgrade --operator <name> --harness <control-root>` 恢复路径；契约现在如实陈述，与 `status-and-residuals.md` 一致。
- 依赖方改指存活章节：`SKILL.md`（4 处指针，删除 "closing amendment File-route retirement" 措辞）、`status-and-residuals.md`（root-register close → §4g；删除 "structural-amendment writer" 措辞）、`plan-quality-bar.md` §8（→ §3 路由 / §4 证据契约）、`templates/plan.main.md`（→ §3–§5）。
- 在 `bun run validation:drift` 中新增 **Guard 11**：报告所有位置跨多个物理行的 GFM `paragraph` 节点，并给出 `file:startLine-endLine`，让被折行的段落始终在 diff 中可见、可数。只判定 `paragraph` 节点——列表、表格、围栏代码块与 YAML frontmatter 永不报告——也不判定行宽，因此单行再长也通过。硬换行（`\` 或行尾两个空格）属于内容而非段落边界，带硬换行的段落仍按多行报告。
- 本次发布中 Guard 11 为**建议级**：它打印实测数量及 `file:startLine-endLine` 样例，但不让 `validation:drift` 失败。当前语料共有 **142 个多行段落，分布在 127 个 `skills/**` 文件中的 45 个**。规则立即约束**新增与修改**的段落——必须单行；存量段落在其所在文件下次被编辑时顺势重排，因此计数随文件被触碰而递减，无需一次全仓重排提交。
- `scripts/markdown-wrap.test.ts` 已加入 CI `Test scripts` 文件集，该守卫的语义不会静默停止运行。
- 新增 **`mstar-prose`**（散文可解性 skill）：一条测试（HEAD 上的读者，在没有会话记录、PR 讨论串与未提交草稿的前提下，能否解析每个引用并验证每个声明？）、八类泄漏、九条 keep 规则，以及把存活理由送去 `docs/adr/`、把存活待办送去 issue 的路由规则——而不是把它们留成关于会话的散文。适用范围是**任意表面**——Markdown、代码注释、JSDoc、prompt、描述、诊断、CLI 与 UI 文案、agent 指令——因为此前承载该判断的两处只约束 knowledge / plan / README 正文，`skills/**` 因此无人看管。
- 注册方式**仅按需**：`mstar-harness-core` 增加一行专题索引，`mstar-roles` 为 `writing-specialist` 与「判断散文的 PM 轮次」各加一处按需成员。任何默认加载路径都不选它，与 `mstar-design-system` 的 opt-in 形态一致。
- `scripts/skill-budgets.manifest.json` 增加该文件上限（100 行；文件实际 94 行），因此 Guard 9 从第一次提交起即覆盖。
- **`mstar-host` → `references/_shared/host-runtime-contract.md` 是所有无宿主原生席位的主机逐字相同内容的唯一归属**：Node 地板（`>=24.18.0` + 原生 `node:sqlite`、已安装二进制自身的 entrypoint、无 transport / JSON 回退）、MCP 交付（`npx @mstar-harness/cli mcp`、需要已发布的 CLI 版本、上下文边界，以及 `doctor` 能证明什么）、协作传输（共享 CLI、独立取得的执行身份、`--session-ref` + `--expect` + `--operation`、引用是查询而非凭据、重启不等于重新签发、恢复动词），以及升级前的就绪动作。`cursor.md`、`codex.md`、`kimi.md`、`zcode.md`、`omp.md`、`opencode.md` 各自只留一行指针加属于自身的事实——配置文件、安装命令、挂载形态、`--target <id>`、运行时形态、升级机制。没有任何字段名、拒绝码、入口命令或 resume 句柄被搬走。
- **`references/omp.md` 由 409 行降至 200 行**，且每条规则只陈述一次。Assignment 模板块已删除（模板归 `mstar-roles/references/project-manager/dispatch-and-assignment.md`，仅留一行指针）；C5/C5b 角色绑定规则收敛为一份正文——`tasks[]` 条目上的 `agent`、选择顺序、回退清单与必需的提示词绑定——`task` 形态与 PM 派发两节改为指向它，不再复述。四个 host hook 锚点小节去掉了重复的 `When` 条目：时机由锚点表承载，逐锚点条目只保留参数、前置条件、拒绝码与成功码。
- `scripts/skill-budgets.manifest.json` 记录新文件的行数上限，并将 `omp.md` 冻结在新尺寸上，两条收缩护栏因此成立：`bun run validation:drift` 报告 0 个文件超限、0 组重复 HARD 规则。
- 语料探针 `rg -n "\bno longer\b|\bused to\b|\bformerly\b|\bretired\b|\bis gone\b|\bthe former\b" skills/` 从 67 行降到 57 行，剩余每一行都在 `{ITERATION_DIR}/<iteration-id>/guides/prose-sweep.md` 中登记为 edited / already-clear / kept-with-reason。
- 八个文件共十四个段落去掉了变更叙述而保留全部命题：`mstar-audit/references/pr-review.md`（review `body` 遵循报告模板；单 PR 并发模型自足；posting 归 Stage 3 且三处规则一致；backlog 动词直接拒绝）、`mstar-host/references/omp.md`（shell 路由拒绝与 terminal workflow 通知改为现在时，删去 per-call env revision 与跨宿主旁注）、`mstar-artifacts/SKILL.md`（迁移条目收敛为只读契约 + 指针，不再复述 shapes 参考），以及 `plan-workflow-lifecycle-contract.md`、`opencode.md`、`mstar-knowledge/SKILL.md`、`checks-and-lints.md`、`status-and-registers.md`。
- 计划点名的六处中有三处已被宿主参考抽取清除：`dsh.md` 的十二工具考古（`d0838b65`）、其 `engineStatus` 读方法叙述（`ac20583f`）、以及 `mstar-engine-legacy/references/status-field-history.md`（`b008fdea`，已并入 `mstar-project-governance/references/migration-source-shapes.md`）。这些以证据登记为 already-clear，而非重做一遍。
- 此处的 `kept` 是正常终态而非遗留：引擎拒绝码（`migrate.verb-retired`、`persist.kind-retired`、`compound.index.retired`）、迁移面生命周期标签、绑定在运行期报告的状态、以及审计类别都应保留，删掉它们等于丢掉读者在 HEAD 依赖的保证。
- 新增 **`mstar-prose` → `references/calibrated-examples.md`**：四组合成的 `over-trimmed / over-detailed / balanced` 三元示例（变更叙述、面向评审者的自我论证、带对冲的规划残留、必须保留的抑制理由），外加两组带词数的删除/保留对照。每组三元示例都写明 balanced 形式仍然承载的命题，读者由此校准判断，而不是照抄措辞。
- 采用三元而非 bad/better 二元，是因为二元对比防不住**过度压缩**——压缩轮次真正会产生的失效模式：规则丢掉否定性保证或条件，句子变短，diff 看上去像改进。带词数的对照给出两个方向：38 词被保留而 24 词被删除，10 词被保留而 40 词被删除。
- `scripts/skill-budgets.manifest.json` 增加该文件上限（150 行；文件实际 145 行），因此 Guard 9 从第一次提交起即覆盖。
- 在 `bun run validation:drift` 中新增 **Guard 10**：跨文件 HARD 规则指纹。它把两个及以上 `skills/**` 文件共享的规则文本归为一组并整组报告，让被重复搬运的规则句在副本彼此漂移之前就暴露出来。判定条件为：连续 ≥3 行的紧凑块携带规则信号，或单行 ≥8 词且包含 `NEVER` / `MUST` / `MUST NOT` / `HARD`（或整行仅由大写单词构成）。归一化会去掉列表标记、引用标记、多余空白与行内代码反引号，但保留规则文本的大小写。指针标注（``→ `<skill>` § <小节>``）在计算指纹前会被剥离：保留规则句并在其后追加指针的行仍然是重复位点，只有剥离后不剩任何自身措辞的行才算指针；行首 BOM 也不再影响第 1 行的指纹。
- Guard 10 现在**阻断** `validation:drift`：两个及以上 `skills/**` 文件共享同一句规则措辞时，每个重复组各产生一行失败，给出该组指纹与全部位点；规则只写一处，其余文件指向其 owner（``→ `<skill>` § <小节>``）。`scripts/rule-duplication.allowlist.json` 以 `{ file, normalizedHash, reason }` 记录已接受的例外（`reason` 必须点明所覆盖的文件，否则该条目本身失败），白名单组只报告、不失败。现存两处例外均点明 owner：三个角色文件各自保留的 `Repo-write Git discipline` 指针行（归属 `skills/mstar-roles/references/_shared/leaf-executor-core.md`），以及 `Blocked — recursive dispatch refused` 自检行——归属 `skills/mstar-dispatch-gates/SKILL.md`，`skills/mstar-engine-legacy/references/anti-recursion-checklists.md` 在该归档文件删除前保留同一句。
- Guard 9 的行数上限按逻辑行计数：无尾换行的文件比 `wc -l` 多算一行。现存两个不合规的 skill 文件现已补齐恰好一个尾换行。
- `docs/runtime-reference.md` 的主题技能表补上 `mstar-prose`。引入该技能的那一轮迭代已把它登记进 harness 索引与两个角色 preset，但漏了这张面向读者的技能清单，导致表中 22 个主题技能与实际 23 个不符。
- 该表现在与 `skills/mstar-*-/` 一一对应：harness 会加载的每个主题技能都有一行说明它拥有什么。
- **`mstar-skill-authoring` 去重**：六条原则与 5 问 body 契约只有一处（`SKILL.md`）；`references/skillsbench-authoring.md` 只保留 writer 流程、撰写装置与反模式——重复处改为指向父文件，不再复述原则或 body 骨架。
- 13 行的运行时别名表压缩为一句，指明引擎的 `lintFiveQuestion(body, "runtime")` 才是归属，`skills/` 下不再有引擎常量的副本；ship-note 契约、body heading 顺序与 review 模板各有一处归属，模板压到三行且保留 `Unconfirmed` verdict。
- `## Workflow` 由一条 5 阶段、4 箭头长句改为三条 bullet，`## 默认 Body 结构` 代码块改为一行 heading 顺序，两个 engine-check 块合并为一个 `## Engine checks` 章节。该 skill 由 189 行降至 137 行，参考文件由 154 行降至 75 行。
- `skills/mstar-roles/references/writing-specialist.md` 的 preset 成员补上 `mstar-prose` 与 `mstar-skill-authoring`，与 `mstar-roles` hub 中已有的 writer 行一致。
- `mstar-skill-authoring` 现在改用 `skills/**` 语料门禁取代原先不可执行的"过长 body 几乎无提升"一句：`scripts/skill-budgets.manifest.json` 中的逐文件行数上限（Guard 9）、跨文件重复 HARD 规则（Guard 10）与段落锚定（Guard 11），全部由 `bun run validation:drift` 执行。**Guard 9 为阻断级**：文件超过自身上限、manifest 条目过期、或随包 skill 文件没有条目都会失败；**Guard 10 为阻断级**：重复的 HARD 规则组即失败；**Guard 11 今天为建议级**，打印实测数量及违规位置。
- 上限政策以可执行规则而非历史叙述写就：上限是护栏而非缩减目标，处于或低于上限的文件永不要求缩短；对上限的唯一合法响应是 **迁移 → 压缩 → 提高上限**，且提高上限须在同一 PR 内说明理由。**Guard 10 的阻断规则**即刻约束新增与修改的文字——重复的 HARD 规则句必须改写为指向规范处的指针；**Guard 11 仍为建议级**：新增或修改的段落写成单个物理行。
- `AGENTS.md` 指明 `bun run validation:drift` 是 `skills/**` 的执行面，并指向 manifest 查看上限、指向 `mstar-skill-authoring` 查看规则本身。
- 在 `bun run validation:drift` 中新增 **Guard 9**：每个随包发布的 `skills/**` Markdown 文件由 `scripts/skill-budgets.manifest.json` 设定行数上限，上限取文件引入时的体积（向上取整到 10 的倍数，下限 20）。超过上限的文件失败；manifest 双向漂移同样失败——过期条目（`manifest-stale`）或未登记上限的发布文件（`budget-missing`）。行数按逻辑行统计：LF、CRLF 与单独的 CR 都会结束一行，因此仅用 CR 换行的文件不会被当成单行通过。
- 上限是冻结在当下体积的护栏，不是缩减目标：处于或低于上限的文件永远不需要缩短；只要 PR 说明了新增文字的理由，"迁移 → 压缩 → 提高上限"中的提高上限就是允许的。
- 删除 `mstar-strategy`，其产物归属 `mstar-knowledge`：该 skill 与 `references/project-knowledge-bootstrap.md` 互相委派 —— skill 把读者送去「bootstrap Phase 2」，bootstrap 又送回该 skill，且 bootstrap 引用了从不存在的 `mstar-strategy § Phase 2`。现在由 bootstrap 单向拥有创建流程。
- 新增 `mstar-knowledge/references/strategy-document.md` 承载 `STRATEGY.md` 产物契约：六个必需节 + 三个可选节及各节必含内容、`mstar lint` 六节校验、五问创建访谈、维护触发与更新规则、`Not to do` 清单，以及 `STRATEGY.md` 与 `AGENTS.md`/`CONCEPTS.md`/plan 的边界表。行为规则一条未丢。
- bootstrap Phase 2 获得四个具名小节（`STRATEGY.md shape`、`Six-section validation`、`Creation interview`、`Maintenance triggers`），absent/stale/current 处理保留为一段。文件在 170 行上限不变的前提下停在 167 行：细节移入独立 reference，而不是抬高上限。
- 修复全部活跃引用：`mstar-harness-core` 的 PM preset 与专题索引（25 → 24 个 skill）、`mstar-roles` 的 PM/architect/product-manager preset、`mstar-conventions`（skill 正文与 `artifact-storage-paths.md` 两处写入方）、`mstar-iteration` 的 Phase 1 上下文步骤、`mstar-use-cli` 的 `mstar lint` 归属列、`docs/runtime-reference.md`、`scripts/skill-budgets.manifest.json`，以及引擎 `lintStrategySections` 注释与 `lint.strategy.missing-section` 消息（drift 护栏会把引擎 spec 引用解析到 `skills/<skill>/SKILL.md`，故该引用必须随节迁移）。
- 折入 T2 评审修复 F1：`mstar-knowledge` 的 `### Never` 清单恢复 `Do not "archive" — delete instead` —— 该规范以 Core rule 6 存活，但合并契约 §6 仅允许对逐字节相同的文本去重，故恢复该条。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.3.0**。

## [4.2.3] - 2026-11-06

### Harness

- 新增 **`pr_merge_policy: reviewed-bot`**，作为 `reviewed-auto` 之外的第二条 review 路径：挂载的 review bot（mstar-inspector、Greptile、Bugbot 或等价物）会按其触发模式跟随每次 push 自行 review，Phase 5 只接收并监控该 review，不再自起本地 loop。该 bot 在当前 head 上最新一次 review 达到其自身门——mstar-inspector 为 `mstar-inspector review` check 判定 `success`——即构成 merge 授权；无 bot 挂载属于配置失效并回到 Phase 1，而不是记 `N/A`。
- **`mstar-pr-loop` 现在只属于 `reviewed-auto` 路径。** `reviewed-bot` 下该 loop 不启动；bot 的 findings 与其他第三方 reviewer 一样，经 Phase 5 第 4 步 triage 处理。
- **bot 路径具备可执行证据闭环。** Phase 5 第 4 步读取 bot 的三处产物——check 结论、整体 review comment（verdict、tally、全部 finding 含被折叠的 omitted 集合、以及完整的 reviewed `sha=`）、anchored line comments——不再把未解决线程当作全部 findings。merge 前的 head 对账比较 `check.head_sha` 与 comment 的 `publication:v1 … sha=` 是否都等于 `gh pr view --json headRefOid`；`failure`、`neutral`、进行中或缺 run 都不算通过，且 `reviewed-bot` 下没有 delta ack。
- **bot 以 check-run 名与发布 marker 识别，绝不按 bot 登录名**，其 comment 正文即普通 PR review 报告：verdict token、按 merge class 的 tally、`## 📋 Review` 与逐条 finding 块，均按 `mstar-audit` → `references/pr-review.md` 读取，而不是另造 bot 专用解析器。
- **空增量走继承而不是卡死。** bot 对没有新内容的 head 只 ack：该 head 上的 check 以被审 head 的结果 terminalize，但不发布新 review，因此 comment 仍带旧的 `sha=`。Phase 5 仅在两 head 内容完全相同时接受这一对——`compare/<comment-sha>...<head>` 的 `files == 0` 且 `status` 为 `identical`/`ahead`——并同时记录两个 head。
- 更新 `mstar-iteration` 的 Phase 1 选择项、Phase 4/5 的 review 路径与 merge 授权、helper 发现、`mstar-harness-core`、`mstar-roles`、迭代命令、`docs/runtime-reference.md` 与两份 README。
- **运行中工作流的操作回执不再有数量上限。** `execution.receipt-retention-exhausted` 与导出的 `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` 常量均已移除，且不提供兼容层：此前 RUNNING 工作流在保留 256 条回执后，会拒绝其下一条普通计划或工作流级操作，且给出的唯一恢复路径是关闭或收养该工作流再新建——未完成的生命周期无法采用，因为那会丢弃它仍然持有的工作。当前 epoch 可重放的每条回执都是重放锚点，引擎绝不会为腾空间丢弃任何一条。因此保留是逻辑上的、按生命周期界定的，而非按数量：活动生命周期中每个已提交操作保留一行回执——写入方持久化的重放元数据，以及在写入方保存了完整结果时的记录结果载荷；其中 slim 回执只持久化重放地址，并在同一 epoch 下重建实时状态，而不保存完整结果。该集合随操作数量与实际保存的载荷增长，直到工作流进入终态——终态变更会把集合裁剪为恰好它自己的回执。没有任何受支持的就地 epoch 推进能为运行中的生命周期界定回执数量：restore 会刻意把先前 epoch 的回执行作为历史保留，且位于当前 epoch 的重放范围之外；而仅用于创建空域的初始化事务中的 epoch 删除也不可能移除回执，因为该事务在任何回执行存在时即以非空域拒绝。终态裁剪是 SQL `DELETE`，只界定 store 对外提供的内容，既不承诺常数空间，也不承诺 SQLite 文件在磁盘上变小。精确重放、变更意图冲突、CAS、授权与正常终态行为完全不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.2.3**。

## [4.2.2] - 2026-11-05

### Harness

- **PR 评审对非法合并等级直接拒绝，不再静默计入 `nit`。** `computePrTally` 现对不属于四个 harness 等级的 `mergeClass` 抛出 `TypeError`，与其它输入守卫一致；此前拼错的等级会丢失一个阻断性 finding，而 tally 表面仍然自洽。
- 修正 PR 评审参考文档的表面矩阵，使错误的 `low` 档文档归为 `may-fix`；在 tally 旁说明 AC 条目形状（`unsafeToShip` 必填布尔、`surface` 可选）；重新测量 MCP 已发布表面并钉定为 33,629。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.2.2**。

## [4.2.1] - 2026-11-04

### Harness

- **PR 评审新增第四类合并等级 `may-fix`，并引入表面门禁。** 测试类与文档类 finding 的上限一律为 `may-fix`，无论底层缺口看起来多严重——这是评审契约而非 lint 强制：lint 只检查类字段是否存在、取值是否合法、位置是否正确，等级归属本身仍由席位/PM 判断。`may-fix` 会计数、完整列出、落为 issue 并从分数中扣分，但**不参与 verdict 推导**——一次评审若只有测试/文档类 finding，结论仍是 `ship it`。未完成的验收标准（leftover AC）同样受该上限约束：测试/文档类 AC 计入 `may-fix`，永远不会选出 `needs fixes` 或 `blocked`；实现类 AC 仍按 unsafe/safe 分流。实现类 finding 在低影响档以上沿用原有档位（`critical` → `must-fix`；`high` / `medium` → `should-fix`），而 `low` 由 `nit` 改为 `may-fix`。锁定扣分表新增 `may-fix` `max(6 − 2·(n−1), 1)` → 6,4,2,1,1…，类上限 15。聊天头部与报告 tally 增加 `may-fix` 计数；该类出现之前写下的报告与 envelope 仍然有效，读取为 0。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.2.1**。

## [4.2.0] - 2026-11-04

### Harness

- **PR review 分类下限：** 文档措辞、示例与格式问题上限为 `nit`——仅当文档内容本身错误到改变读者行为时才可上浮；要求新增校验、门禁、限制、回退或极端条件处理的 finding 必须证明该条件可达，否则进入 considered & rejected，而不是 `should-fix`。
- 更新 `mstar-audit` 的 `pr-review.md` § Merge class、`finding-format.md` § What disqualifies a finding 与 `audit-playbook.md` §5。
- **发布准备现在会重写 `bun.lock`**：`bun run release:prepare` 同步锁文件记录的各 workspace 版本与根 `@mstar-harness/engine` 版本范围，`release:validate` 也会在锁文件仍记录其他 workspace 版本或 engine 版本范围时判失败。发布后执行 `bun i` 不再留下脏改动。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.2.0**。

## [4.1.6] - 2026-11-03

### Changed

- 引擎新增 **`renderReviewMarkdown(review, { surface })`**：`mstar.review/v1` 信封的正文由同一布局所有者渲染（verdict 头、tally 表、incomplete 事实对、`## 📋 Review`、按信封影响序排列的 `### Findings`）。`surface` 的两个取值渲染同一个模板正文——该选项只为调用方兼容而保留，并不用于选择布局，因为 § Local report archive 要求归档正文与已发布正文逐字一致。
- 引擎不再**自行生成** review summary。`summary_md` 是可选的席位叙述：缺失即表示没有席位产出，调用方提供的叙述则原样发布——引擎既不会剥离也不会复制它。若提供的值为空白或非字符串，则抛出 `TypeError`，而不是静默丢弃。
- 空叙述的校验码由 **`review.missing-summary` 更名为 `review.blank-summary`**：缺少 `summary_md` 现已合法，该码只表示它仍在报告的唯一条条件（存在但为空）。依赖旧码的机器消费者需要同步切换。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.1.6**。

## [4.1.5] - 2026-11-02

### Harness

- **合并依赖刷新。** 六项待处理更新一次性落地：`@opencode-ai/plugin` 1.4.8 → 1.19.5、`@opencode/plugin` 与
  `@opencode/schema` 2.1.3 → 2.2.1、`effect` 4.0.1 → 4.1.0、`@modelcontextprotocol/client` 2.3.1 → 2.4.0、
  开发依赖组（`@oh-my-pi/pi-coding-agent` 18.13.3、`@types/node` 26.6.6、`@tanstack/react-virtual` 3.14.23、
  `katex` 0.19.1、`simple-icons` 16.36.0），以及 `ai-plugin-scanner-action` 的提交钉。`bun.lock` 基于 `main`
  重新生成，其余依赖不动。
- `dsh-llm-fallbacks` 同组齐动：`packages/dsh` 升到 0.6.13 的同时，CLI 的 `mstar.dshLlmFallbacks` 钉一并跟随，
  因此 `mstar init --target dsh` 安装的是 0.6.13，不再出现插件依赖已升级、安装钉仍指向旧版的情况。
- **`mstar path resolve` 现在报告 control 事实。** 除本地探测结果外，它新增 `controlRoot`（Git 主 worktree）、`controlHarnessDir`（该检出的 `{HARNESS_DIR}`，或 `null`）与 `linkedWorktree`。在 linked worktree 中，顶层成员即生效答案——`harnessDir` 与四个目录成员均从 control root 解析——本 checkout 自身的探测留在 `local` 下。linked checkout 由其 Git worktree 身份判定，因此嵌套在主 checkout 目录树内的工作区与兄弟目录的同等对待；无法识别的起始路径以 control root 为锚、不回退到本地探测，并报告 `linkedWorktree: true`——该标志表示「从 control root 作答」，而非已证实的独立检出。非 Git 与独立仓库的答案与以往一致。当 linked checkout 的主 worktree 不可读时，命令**拒绝**（`coordination.not-in-git`，exit 1），原因以 `controlUnavailable` 放在拒绝的 details 中——绝不回退到本地探测。同一 walk-up 上的文件系统不可用错误（`EACCES`/`EPERM`）以 `path.control-root-unreadable` 拒绝，不会伪装成 Git 判定。发现路径已写入 `mstar-conventions`、`mstar-use-cli/references/preconditions.md` 与 `mstar-branch-worktree`。
- **审查席位通道覆盖两种 terminal-agent 载体，并只从已加载的载体发现命令。** `mstar-pr-loop` → `references/terminal-agent-channel.md` 取代产品专用的 `references/herdr.md`：`herdr-core`（CLI `hc`）与 `herdr`（CLI `herdr`）是同一通道可互换的载体，已加载的 skill 是命令与生命周期的唯一权威。文件只记录通道形状；载体入口（`hc --skill`、`herdr --skill`、逐命令帮助）通过发现获得而非复制，两种命令模型不得混用。
- **门禁、派发与恢复按已加载载体执行。** 三道门禁使用该载体自身的环境检查；agent 目标优先取模板/kind，并有 host→目标回退表；载体支持时首轮 prompt 放入启动任务；等待语义按载体区分：`hc send --wait --timeout` 是 check-in，而 `herdr agent prompt --wait --timeout` 是本次等待的总上限。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.1.5**。

## [4.1.4] - 2026-10-31

### Harness

- **Attestation 自动生成，不再要求人工撰写。** `mstar session recover`、`mstar store upgrade`、`mstar store activate`、`mstar workflow reopen` 与 `mstar workflow adopt-terminal` 不再要求 `--attestation <path>` 操作者文档：各消费动词在自己的事务内以实时、已记录的事实自动生成 operator attestation——调用 operator、操作自身的持久记录、事务时钟，以及恰好被该事务处置的会话行（激活屏障额外取执行进程事实；Bun 运行时直接拒绝并指向已安装 Node CLI）。`workflow adopt-terminal` 会在回执中记录生成的处置文档（每个被处置的 ACTIVE holder 一条 stop）；`workflow reopen` 因不撤销任何会话行而生成空 stop 列表。`--attestation <absolute-json>` 保留为 1:1 显式覆盖；引擎校验器不变，仍是唯一验收权威。`store activate` 新增必填 `--operator`；omp `recover` 工具的 attestation 输入改为可选。
- **dsh 本地套件确定性：** 三个具名表面上的十个依赖启动的真实组合用例，现在只在环境确定的地方运行。`packages/dsh/tests/harness.ts` 导出唯一的 CI 判定（`isCiEnvironment()`）与两条记录化的原因；skills 真实组合 describe 中每个依赖 `bootApp` 的用例、完整应用启动用例以及 launch-cwd 子进程启动用例都改用 `test.if(isCiEnvironment())`，并在标题中携带 `LOCAL_SKILL_MOUNT_SKIP_REASON`，于是本地运行会把它们报告为显式 skip，而不再是 `timed out after 5000ms`；CI 则原样执行每一条断言。`assertPackedEntryCurrent()` 在 CI 下返回其 skip 原因而不再静默返回，既有测试现在断言该返回值，并在两种环境下照旧运行全部打包产物断言。未改动任何断言、超时或产品代码；本地 skip 不等于通过，被门控用例的唯一执行证据仍是 CI。陈旧安装这一共同因素（已装 `dsh-skill*` rc.4 与锁定 rc.5）记录为未被单独排除，不声称已修复。
Bump `@deepseek-ai/dsh-*` peers to `^0.2.1-rc.5` (corridor rc.4 → rc.5; thinking-block rendering; no plugin source changes).
- **被处置的退役租约记录其授权依据。** 一次模式切换若同时处置多个退役 plan-PM holder，只保留一个文档级 `authorizationRef`（`retired-plan-pm-seat:` 加排序去重后的 holder），每个墓志铭原样复制到 `release_reason`，holder 身份仍保留在 `prior_holder`——因此每个墓志铭都与授权它的文档一致。
- **每个被处置 holder 只产生一条 stop 行。** 同一 holder 遗留多个集成租约时只认证一次：处置过程按排序后的 holder 逐条生成 stop 行，而不是按租约逐条生成。
- **激活 operator 在恢复点之前校验。** 自动生成 operator 文档的激活在写入备份之前就拒绝缺少 `--operator`，被拒绝的激活不会留下孤立恢复点。拒绝码、消息与恢复方式保持不变。
- **生成的文档使用同一个事务时钟。** 处置事务与 `store activate` 各自只读取一次注入的 `now`，其生成的文档与衡量的每个租约时间窗口共用同一时刻。同一事务仍从环境时钟取得的戳——`schema_version.applied_at` 以及外部提供文档的墓志铭 `released_at`（即该文档自身的 `attestedAt`）——不受该注入影响。该时钟是引擎层注入点（测试与直连调用方），CLI 不暴露该参数；`store init` 自身的 `activated_at` 仍取系统时钟。
- **`processFacts` 接缝是已记录的限界，而非已安装消费方证据。** 它仍是可选的直连引擎/测试注入输入，生产 CLI 调用方不传；该限界记录在 `ProvisionProcessFacts` 并由激活屏障引用，不新增第二个注入接缝。
- **store 的追加式台账现在有明确上限。** 运行中的工作流最多保留 `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT`（256）条操作回执：该上限在“插入新的非终态回执”的同一事务内校验，超限即以 `execution.receipt-retention-exhausted` 拒绝，且不留下任何回执、修订或副作用。引擎绝不会为腾空间而丢弃回执（每个保留的 operation id 的重放与变更意图冲突语义完全不变），拒绝文本同时给出恢复路径（用新的 operation id adopt/close 该工作流，然后为新工作新建工作流）。终态变更仍然豁免，其裁剪仍只保留 close 回执本身。协调者恢复（`recoverExecutionCoordinator`）是另一个豁免的非终态写入，理由相同：它是从已停止持有者回到可用的唯一路径，因此在上限处仍会写入其回执，随后该工作流可以被关闭，而不会因为缺少可用绑定而无法关闭。该上限本身以 `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` 从包入口导出。`notes.jsonl` 台账在超过 `WORKFLOW_NOTES_LEDGER_MAX_BYTES`（4 MiB）时，在 store 自身的 `BEGIN IMMEDIATE` 写锁下压缩：同目录临时文件、fsync、原子 rename、再 fsync 目录；保留能放进读窗口的最新完整行，触发本次压缩的 note 始终整条保留，并以 `workflow-notes-compaction` 标记作为最后一行，记录被丢弃的字节/行/记录计数与该前缀的 sha256。coverage 只读 `WORKFLOW_NOTES_LEDGER_READ_BYTES`（1 MiB）尾部窗口，丢弃被截断的首行，并返回 `readWindow: {offset, totalBytes, truncated}` 与 `compaction`，因此被截断的读取会被明示，而不会被当作整份台账。只有当台账仍保持被分类的那份快照时才会发布重写：无锁 peer 帧使文件变长时，压缩会丢弃临时文件而不是删掉那一帧，并在下一次越过上限的追加时再试；所有旧标记也会一并剔除并计入已披露的被丢弃字节，最终只保留一个作为末行的标记。该标记会一直留在读窗口内，直到后续追加把台账推出窗口；此后 coverage 会报告被截断的窗口且 `compaction` 为 null，而不会重新浮现更早的披露。同一问题中记录的 codex `.bak` 增长此前已收敛为每次安装一份备份，无需改动代码。
- PR review 合同新增**线程生命周期**：re-review POST 成功后，解决被复核为 `fixed` 的发现的 review thread，并把本流程此前的 review 正文折叠为指向最新 review 的一行指针；仍未解决的发现保持其 inline 线程原样可见。
- 更新 `mstar-audit/references/pr-review.md`（新增 § Thread lifecycle、Procedure 步骤、输出计数）与 `mstar-pr-loop/SKILL.md`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.1.4**。

## [4.1.3] - 2026-10-30

### Harness

- **Focus 把空闲会话当作一种状态而非闸门报错**：没有进行中的生命周期是两次迭代之间的常态，因此界面只显示一行紧凑状态与工作流面板中的一行提示。工作流选择闸门的内部句子不再出现在界面上，孤立的计划看板标题也已移除。
- 其他绑定错误仍保留信息，但改为一行次要文本（截断显示，悬停可看全文）并保留修复用的选择器，不再占据整页。
- Focus 各面板明确**作用域**：未关闭遗留项标注「全部项目」，里程碑保留其项目标识并对存储的未归属桶单独标注，交付行保持「无迭代」措辞——相邻数字不会被误读为彼此。
- 不新增设计令牌或依赖；新增文案两种语言齐备。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.1.3**。

## [4.1.2] - 2026-10-29

### Harness

- **Focus** 现在渲染确认基线的四个面板——Active workflow（含计划看板）、Open residual issues、Milestones、Latest iteration（含五步闸门）；其中三个项目面板共用**一次** `overview` 仪表盘视图读取。既有会话事实全部保留，每个面板独立解析自己的空缺臂，overview 读取失败只降级这三个面板，无活动生命周期时不轮询。
- **Overview** 移除「有日期历史（表格替代）」折叠块及其文案：Issue 流走势图、图例、差异说明与区间元信息保留。
- **项目页**：路线图方向移入页头（无方向时回落到 catalog 描述）；catalog 身份、路线图权威、存储 Markdown、存储事实四个文档块移除；Roadmap 功能新增按目标日期排序的里程碑时间线（每节点含 open / total，无目标者排末尾，另加一个未归属事项节点），其下保持原里程碑板。
- **里程碑写通道**（项目页）：创建、编辑名称/目标/状态、分配与取消分配事项、移除空里程碑——每个动作对应一个引擎写命令并携带读取到的存储版本，存储自身的拒绝原文就地呈现，成功或拒绝之后都重新发起读取。传输结果不明的写会以**相同的**操作 ID 重试，由引擎回放已记录回执而非重复写入。
- **Iterations** 列表与详情读取引擎 DTO：生命周期列与筛选使用执行生命周期（`active` / `completed` / `stopped`，catalog 归档状态留在详情页），新增 Projects 列呈现迭代的项目成员关系，计划计数取自 DTO 自身组合的成员关系（不做本地 join），终态迭代也能给出其投影执行状态。基于 attribution 的空缺臂与项目范围筛选保持不变。
- `packages/ui/design-system/prototype.html`、`snapshot.json` 与 `DESIGN.md` 按「原型优先」顺序同步：项目详情与迭代模板已载入确认基线，时间线与写控件的样式声明在原型与产品样式表中逐一相同。
- **Leaf-seat shell 信号（#548）：** leaf/subagent 会话现在能把自身 seat 带进 shell 传输层，弥补"leaf 以父级 ambient identity 启动 CLI"的缺口（对正常使用 shell 的 leaf 生效）。dsh 插件注册 `shellEnv` 贡献者，在 leaf 执行上导出 `DSH_MSTAR_LEAF_SEAT=1`（复用共享的 `isLeafSeatHeader` 判定——leaf 规则只有一份）；omp 在 task 会话的 bash 命令前加 `export MSTAR_LEAF_SEAT=1;`；CLI 读取任一标记，并在其交给引擎的每份协调者 **注册** 元组上声明 `leafSeat: true`（bind、recover、register、adopt、close、reopen 及涉及 seat 的读取；leaf 允许的写入如 `workflow-note.append` 有意不声明），使引擎的 `coordination.leaf-seat` 拒绝在 CLI 传输层生效。边界：这是环境变量通道——leaf 若在调用 CLI 前主动去除标记（`env -u`）仍不可区分；非 `1` 的值一律忽略，不构成 leaf 声明。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.1.2**。

## [4.1.1] - 2026-10-28

### Harness

- 在 CI 中守护内联 dashboard 资源：重新生成 `packages/commands/src/dashboard/assets.generated.ts` 若产生差异，`build` 任务会在 `typecheck` 之后立即失败（issue #532）。
- 打通设计系统校验链:`packages/ui` 的 `check:snapshot`、`check:declarations`、`check:selectors`、`check:tones` 改为读取**仓库内被跟踪**的 `packages/ui/design-system/prototype.html`,不再依赖仓库外的本地原型;基线不可读时各自以 `exit 1` 结束并点明该路径。比对脚本不可能再在"什么都没比"的情况下报绿。
- 从这四个设计系统校验中移除 `STRICT_SNAPSHOT` / `STRICT_DECLARATIONS` / `STRICT_SELECTORS` / `STRICT_TONES` 这些可选开关:基线不可读即失败,没有退出口。
- 新增 `test-ui` CI 作业(`.github/workflows/ci.yml`),把 `packages/ui` 的测试套件与四个校验各自作为具名步骤运行,失败的比对项在日志中可直接定位。
- 删除无人引用的 `packages/ui/src/styles/prototype-structure.ts`(`PROTOTYPE_PANELS`、`PROTOTYPE_DISCLOSURE_ANCESTRY`、`PROTOTYPE_FLOW_TABLE_ANCESTRY`):无导入方、无使用方。
- `packages/ui/design-system/README.md` 与 `DESIGN.md` 同步描述当前链路,删除 `.mstar` 时代的过时说法。
- 新增 **`mstar-design-system`** 方法 skill（SKILL.md + `references/baseline.md`、`parity.md`、`triage.md`）：把既有实现收敛到可追踪 baseline —— baseline 种类与「已提交 → 默认 strict → CI 调用」三段链、结构/外观/行为三层 parity 及逐层计数、defect / decision / phantom 分诊。
- **`mstar-design-md`** 新增「原型 vs 文档」权威章节（单向 `baseline → fixture → document` 同步、fixture 必须可追踪、文档滞后属 review 义务），并加入 `mstar-design-system` load-order 行。
- 在 **`mstar-harness-core`** 专题索引、**`mstar-roles`** 的 dev / QC / QA preset 及 `docs/runtime-reference.md` 中登记新 skill。
- 澄清 `mstar-design-system` triage 措辞：Row-meta 确认步骤现指明 grep 的对象是实现的源码或组件文档中基线缺失的 documented default，而非含混的 "the source"；且由于 Row-meta 行已是条件分支，phantom 目录引言不再夸大为 "and was not"。
Bump `@deepseek-ai/dsh-*` peers to `^0.2.1-rc.4` (corridor rc.3 → rc.4; ACP/MCP stdout hygiene + UI tooltip fixes; no plugin source changes).
- 为 `mstar-pr-loop` 新增**可选的外部审查席位通道**，仅在可加载 `herdr` skill、其环境探针通过且检测到的宿主有对应 agent kind 时启用；任一条件不满足，原有会话内路径保持不变。
- 每轮通过 `/amazing-pr-review` 在相邻 pane 的独立宿主会话中运行审查，跨轮复用该会话，循环会话仅协调修复。
- 新增 `mstar-pr-loop` → `references/herdr.md` 说明通道流程与恢复，并在 `mstar-audit` → `references/pr-review.md` 增加一句归属规则，将合成、发布、捕获和归档留在审查会话。
- 在 `mstar-host` § Host hooks 增加受控的 **authorized optional-capability reference** 例外，使该通道的 adapter 可保留在 `mstar-pr-loop/references/herdr.md`，条件是：已加载的外部 skill 是命令与生命周期的唯一权威且差异时以其为准、adapter 专有词仅留在所属文件、默认路径保持完整且每个门禁条件失败都有明确回退。
- QC 席位 Assignment 现在无论 `Execution mode` 如何都必须给出**具体报告路径**（`QC report path`）：由席位自己写入报告文件（如 `{SDD_DIR}/review/qc.md`）；仅当 Assignment 显式声明 conversation-only review 且无 plan row 时才允许 `N/A`。
- 更新 `mstar-roles/references/project-manager/dispatch-and-assignment.md`（Assignment 字段契约）与 `mstar-review-qc/SKILL.md`（inline 模式行），避免 coordinator 转录席位报告为 `qc-round*.md` 证据文件。
- 按 `QC report path` 字段路由 dsh QC 通道（`mstar-host/references/dsh.md` § QC default、`dsh-workflow-scripts.md` § `mstar-qc-tri`）：需自写报告的 plan-backed QC 席位走可写通道；只读 `workflow` fan-out 仅在 Assignment 显式声明 conversation-only review 时承载 tri，由调用方持久化返回的 envelope。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.1.1**。

## [4.1.0] - 2026-10-27

### Harness

- 将三组依赖升级合并为一次维护性改动：开发依赖组（`@oh-my-pi/pi-coding-agent` 18.12.6、`bun-types` 1.4.4、`@tanstack/react-virtual` 3.14.22、`dsh-llm-fallbacks` 0.6.8、`immer` 11.2.9）、OpenCode V2 SDK 组（`@opencode/plugin` / `@opencode/schema` 2.1.3 与 `effect` 4.0.1），以及 **react 19**（`packages/cli`、`packages/dsh`、`packages/ui` 中的 `react` / `react-dom` 19.3.1 与 `@types/react` / `@types/react-dom` 19.3.0）。
- 对齐 `packages/cli/package.json` 的 `mstar.dshLlmFallbacks` 与实际安装的 `dsh-llm-fallbacks` 版本，使 CLI 安装 spec 与固定重装落到同一发布版本。
- 移除测试套件对依赖版本的钉死：fallbacks 探针改为断言所消费的 `llm-fallbacks` **服务表面**（成员存在性与形态），而不是已安装包版本——后者在每次常规升级时都会变红，却无法证明 mstar 实际调用的成员仍然存在。钉版本与实装的漂移仍由 `dshFallbacksVersion()` 与 install/doctor 漂移行覆盖。
- **问题详情页现在渲染原型有、而 §8.1 曾移除的六个面板**：`标识键`、`来源`、`出现记录`、`处置历史`、`关联`、`溯源`。数据从未缺失——`store-read.ts` 早已返回 `occurrences`、`transitions`、`relations`、`provenance`、`provider` 与 `identityKey`，是视图模型只转发了十六个字段就停住了。该页现在是原型的两栏（`detail-grid`，`1.15fr : 1fr`，1440 px 下实测一致，720 与 375 下折叠为单栏），九个区块改用原型自己的 `.sec` 节奏，而不是一个在任何样式表里都不存在的类名。
- **关联读取会 join 出另一端的标题**，因此 `标题` 列是该 issue 自己的标题，而不再是永久破折号；未知项目以 `null` 表示日期，而不是一个读起来像「记录了一个空白日期」的空串。
- **四个样式表里不存在的类名已移除**：`fact-block`（问题详情的九个区块，因此丢掉了全部分隔线）、`detail-text`（四处段落）、`screen-sub`（概览副标题）与 `attribution`（迭代列表的说明）。新增 `bun run --cwd packages/ui check:classes`，扫描每个组件里不在 `tokens.css`、`base.css`、`product.css` 中的 `className` 字面量并使其失败。
- **gate track 现在写出五个步骤名**（`Start · Execute · Close · PR delivery · Merge ready`）——`copy.gateStepLabels` 在两份字典里都存在却无人读取，因此轨道只打印 `step 1 of 5 … step 5 of 5`；**里程碑计数单元格改为 `已退休/总数 · N 未关闭`**（`5/14 · 9 open`），原先渲染的是 `已解决/总数` 且没有尾部，使每个存在「退役未解决」issue 的里程碑进度被低估。
- 新增 **`mstar issue move`**：在 issue revision 与 store revision 双重 CAS（`--expect` 与 `--expect-store`）下把 issue 改挂到另一个已登记项目，重算 project-scoped identity key（目标项目已持有该 identity 时拒绝、点名冲突 issue，并给出“退役被移动 issue”的路径），并清除 milestone 关联（含已 delivered / dropped 的；`milestone assign` 是 assignment 的唯一写入面，异项目 milestone 不能保留），被清除的 id 记为收据上的 `clearedMilestoneId`（同项目 no-op 为 `null`）。每次真实移动还以 actor 与 reason 记入新的追加式 `issue_project_moves` 账本（migration 13），可通过 `issue show` / `issue export` 的 `projectMoves` 读取。
- `milestone.project-mismatch` 拒绝现在写明原因（issue 与 milestone 必须同项目）及两条修复路径：issue 错了用 `mstar issue move`，milestone 错了改用目标项目的 milestone。目标项目未登记时点名 `mstar catalog register` 作为修复入口。
- 同步更新 `mstar-project-governance` 与 `mstar-use-cli`。
- 修复**产品中所有容器查询失效**的问题。CSS Module 打包会把具名查询的前导改写成按模块哈希的名字（`@container pane_8f31a`），而唯一的 `container: pane / inline-size` 声明仍以原名留在全局样式表里，于是没有任何规则命中，400–900px 面板实际渲染的是被压扁的宽布局。组件与屏幕里的查询现在一律**不具名**（`@container (max-width: 619px)`），折叠、两栏折叠与 chrome 堆叠全部恢复。`build-web.test.ts` 断言产物中不存在具名容器查询，组件层套件断言没有模块写出具名查询。
- 为**列表表格声明列宽**。`table-layout: fixed` 会把未声明的列均分，八列各约 90px 于是渲染成 `I-…`、`d…` 与 `● runningplan…`；折叠规则里的 20%/80% 位置宽度还会让存在第三个主列的屏幕把该列压成零宽。现在每个列表为除标题外的列声明 px 宽度，标题列占剩余空间；`DataTable` 计算 *已声明宽度 + 120px* 的下限，卡片主体在自身内部横向滚动而不是把某列压到看不清身份，折叠态按规则隐藏次要列并把事实放到行的第二行。`<colgroup>` 已移除，被隐藏的列不再留下宽度。400px 容器实测：最窄单元格 80–112px，截断单元格为 0，页面无横向溢出。
- 在共享层新增**面板框架**（`MS_PANE_HEAD_CLASS`、`MS_PANE_BODY_CLASS`）：原型中以发丝线收口的表面带，以及主体底部的内边距。dsh 侧席在面板内同时挂载两者（标签条仍是面板的顶边），dashboard 的窗口头部就是同一个带 —— 它原来的 `currentColor` 边框改为共享发丝线。`DESIGN.md` 记录了窄带决策：原型没有定义窄列列表，因此产品选择在 619px 以下使用优先列、其上使用声明列宽，并以滚动下限作为兜底。
- 屏幕标题在折叠带**独占一行**，超长时在框内截断。与摘要同排时，两字中文标题会被压成一字一行；随后用 `max-content` 下限又让长标题撑出画框（实测 360px 框内 852px）。现在标题行可换行、标题占满整行，下限为零，放不下的部分以省略号收尾。
- 折叠行的第二行现在是该记录的**同一个激活目标**：它带上主行的指针处理器、悬停与光标，而 tab 停靠点与键盘处理器仍只在主行，键盘顺序依旧一条记录一站。`DESIGN.md` 记录了多出的 `<tr>` 的代价（读屏把每条记录读成两行）与边界（仅列表变体、仅 620px 以下、单个跨列格、事实本身非交互）。
- 把**渲染门**扩展到此前从未被测的宽度：五个目的地各测 760px 与 420px，断言没有单元格被压到不可读、卡片填满容器、标题不被截断、正文每行至少 10 个字符、头部控件可达且有可访问名称、页面无横向溢出，以及区分「真折叠」与「溢出」的关键锚点 —— 表格卡片内部不得横向滚动。同时播种一条 catalog iteration，使 Iterations 屏有真实表格可压。
- 每个列表表格采用**原型自己的列宽**，宽面板不再挤压：720px 下 Issues 表的最后一列被切在面板边缘，project 显示 `dsh-inte…`、kind 显示 `imp…`。列宽现在按 `design-v1.html:1196-1198`（id 86、project 128、kind 112、severity 100、disposition 104、last activity 116，按产品标识符所需取整），标题列吸收余量，弹性列下限由 120px 降为 96px。720 下实测：678px 表格落在 678px 卡片内，七列完整，标题最宽 146px。里程碑列改为**宽屏专属**（`wide: true`）：容器窄于 900px 时隐藏且不在第二行重述，因为原型侧栏显示七列，第八列正是把表格挤出卡片的原因。
- 所有列表的列序改为**原型的顺序** —— Issues 表原先读作 `编号 | 标题 | 严重度 | 处置 | 类型 | 项目 | 最近活动`，原型为 `ID | Title | Project | Kind | Severity | Disposition | Last activity`（`design-v1.html:1199-1207`）；Projects 原先标题在前，原型 id 在前（`:1757-1762`）。宽度随事实列移动。渲染门现在断言列序本身，而不只是列数。
- 残留项面板改为原型的**紧凑两列 tally**（`design-v1.html:2424-2434`）：每行两个严重度、计数右对齐，窄于 480px 时单列，合计总数移入面板 meta 位（`26 open · all projects`），不再是五行平铺列表。
- Overview 在任意宽度下改为**单列满宽区块的垂直序列**，顺序取自原型侧栏（进行中的工作流、未关闭遗留、里程碑、最近迭代），替换掉在 1900px 下把第二张卡的文字挤成一字一行的两列网格。
- 通过共享外壳给**面板顶部带加上内缩**：`.ms-pane-head` 在表面色与细线之上携带原型的 `padding-inline: 12px` 导航内缩（`design-v1.html:487`），dsh 面板的导航不再贴着面板边缘。dashboard 的窗口头部挂同一个类并保留自己的 20px 外边距，与原型窗口头部一致。宿主标签条仍是面板的顶边。
- 渲染门新增这些偏差本应被抓住的锚点：720px 下每个列表的列数与表格无溢出、Overview 在 720 与 1900 都是满宽单列、顶部带的水平内缩。
- 在 `@mstar-harness/ui` 中新增**卡片原语**（`Panel`、`PanelHead`、`PanelBody`、`PanelFoot`），并把每个列表屏放进卡片：dashboard 的 Issues 屏现在是筛选卡片**加**表格卡片，Overview、Workflows、Iterations、Projects 也从裸 section 变成卡片。表面、发丝边框、`--ms-radius-md` 以及头部/主体/底栏的内边距都取自原型自身的规则，而不是各屏各写一套。屏幕外围的框架（最大宽度、内边距、标题字号）位于共享基础层，**两个**挂载这些屏幕的宿主现在都提供它的锚点：dashboard 在根元素上，dsh 面板在产品滚动区上 —— 此前 dsh 侧席没有该锚点，屏幕因此完全没有框架。
- 在表格上方新增**摘要行**：结果数、**当前选中的处置状态**及其项目范围、排序合成一句；列表单元格改用同一个格式化器 `formatShortDate` 输出短日期（`10-24 09:06`）。只有在整页持有完整结果集时才声明项目跨度 —— 部分结果页不能统计它从未见到的项目。
- 用原型的分段式**语言组**与**主题图标按钮**替换外壳里的两个原生 `<select>`：都是真正的按钮，文案来自词典，用 `aria-pressed` 表达状态，并靠两种图标形状而非色块区分，因此在强制颜色模式下仍然可用。窄宽度下换行而不是消失。
- 统一时间戳形式：同一个格式化器（`formatDate`）在所有出现时间戳的地方输出 `2026-10-23 09:14`，详情行同样如此；列表单元格则省略年份与秒。
- 新增**渲染门**（`packages/cli/test/render-gate.test.ts`）：在临时端口启动 dashboard，用真实浏览器以固定视口走完五个目的地与一个详情屏，把 PNG 写入 `.tmp/render-gate/`，并断言卡片、摘要行、状态只用色点表达、头部控件成对存在以及日期形式。当 `PATH` 上没有浏览器时（`Bun.which("agent-browser")`）干净跳过，因此没有任何 CI 作业依赖浏览器。
- **`mstar status validate` 改为返回当前状态而非历史。** 顶层两个 terminal 镜像已删除（与 `data.authority` 逐字节重复），关闭的 lifecycle 仅以身份行 `{ id, status, revision }` 发布在 `data.authority.terminalUnregistered[]` / `data.authority.terminalAdoptions[]`。root token（`data.token`）、workflow token（`data.workflows[].token`）与 plan token（`data.authority.workflows[].planTokens[<planId>]`）保持不变。参考控制根输出由 172,762 B 降至 20,604 B，且随 terminal 数量而非记录历史增长。
- **`mstar catalog list` 不再逐行泄露文件系统信息。** `absolutePath` 与 `sourceHash` 已从分页结果中移除（参考控制根 50 行：41,429 B → 32,213 B）；`catalog show`、`catalog export` 与 dashboard 仍返回完整条目。
- **terminal 的 CAS 期望改为自行推导。** `mstar session recover --expect` 与 `workflow reopen`、`workflow adopt-terminal` 一致改为可选：省略时在受保护事务内推导目标 header 的当前 token，Phase-6 held-lease 释放不再需要已发布的 token。`workflow.reopen` 契约文本与 `PHASE6_DANGLING_LEASE` 修复指引同步改为身份行 + 推导路径。
- 更新 `mstar-use-cli` 参考文档（`status-and-registers.md`、`plan-and-workflow.md`）的 token 位置与推导规则。
- 新增共享 UI 包 **`@mstar-harness/ui`**（private，以源码消费、只产出声明）及其**统一设计系统**：`DESIGN.md` 成为独立 dashboard 与 dsh 面板唯一的令牌权威 —— 一套 `--ms-*` 名称，`:root` 为浅色值、`[data-ms-theme="dark"]` 为深色值，只在 `packages/ui/src/styles/tokens.css` 实现一次，并在 `base.css` 提供元素层。
- 新增两条由设计系统强制、而非依赖约定的可访问性规则：**状态色亮度分离**（五个状态色的 L\* 分别落在固定且互不重叠的亮度带内，实测最小间隔 3 L\*，因此在灰度下仍可区分），以及**状态点在强制颜色模式下的行为**（`@media (forced-colors: active)` 下每种状态改用不同形状，状态永不只靠颜色）。所有文字、边框与状态角色的实测对比度都记录在 `DESIGN.md`。
- 新增 `packages/ui/src/styles/tokens.test.ts` 作为令牌契约：浅/深色角色对等、每个声明令牌要么被消费要么被后续任务认领、令牌文件之外不得出现裸颜色字面量、配色由属性而非 `prefers-color-scheme` 选择、强制颜色块存在、`DESIGN.md` 与 `tokens.css` 名称集合一致。退役 `packages/dsh/DESIGN.md` 与 `packages/dsh/DESIGN.dark.md`，避免出现第二套竞争令牌；并在 `scripts/release-surfaces.ts` 注册新包。

### Changed

- Overview 恢复**问题走势**：两条累计阶梯线由 `overview.issueFlow` 绘制（捕获实线、退役虚线，灰度下仍可区分），含首/中/末日期轴、带「有日期未关闭 / 记录未关闭」两个计数的图例、有日期差距说明，以及同一批 bucket 的 `有日期历史` 表格（折叠展示）。读模型从未改变，缺的只是视图。有日期 bucket 少于两个时走共享 empty 臂，读取失败时走 unavailable 臂并带上 store 的原因，绝不画空图。
- Overview 在 900px 以上改为**两列** `minmax(0, 1.85fr) minmax(0, 1fr)`：工作与其走势在左，遗留项与里程碑在右，最近迭代横跨两列；窄于阈值时按同一阅读顺序回到侧栏单列。此前的单列形态来自原型的窄屏呈现。
- 恢复原型的**计划表**：工作流摘要行（id、类型、阶段、`打开工作流`）、分支链，以及五列
  `计划 | 标题 | 状态 | 进度 | 完成`，每个计划一行，上方是该工作流自己的计数。`进度` 显示 store
  记录的原样文本：文本本身是分数时才画 `3/6` 与进度条，散文照原样显示，空文本显示「没有记录进度。」，
  不编造百分比。这些字段 DTO 本来就有，是行模型把它们丢掉了。
- 渲染门新增：1900 与 1280 的列比例、720 的折行、走势的两条线与文本替代、flow 成员不可用时的
  unavailable 臂，以及计划表的五个列键、两行数据、行高对照 `--ms-row-h`、分支链。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.1.0**。

## [4.0.9] - 2026-10-24

### Harness

- 新增 `scripts/dsh-contract-lint.ts`（由 `drift-lint` CI 任务执行）：对受跟踪的 dsh 宿主文档做三道机器门禁 —— 审查席位的 `Budget` + `Return shape` 必填、carrier 字段词表、以及 `packages/dsh` README 语言对哈希 pin。每条违规输出一行 `file:line` 具名记录。
- 从 engine dispatch 模块与源码入口导出 `REVIEW_SEAT_ROLES`、`BUDGET_LABELS`、`RETURN_SHAPE_LABELS`，使检查器读取 Assignment 解析器消费的同一份权威，而不是重写一份。
- 修正 dsh workflow 脚本中的席位模板：`Budget (review / QC seats)` / `Return shape (review / QC seats)` 标签改为加粗形式 —— 这是引擎解析器唯一接受的括号形式，此前的普通形式在派发时被静默拒绝。
- 补充 **dsh PR review 发布入口**（MCP 和 CLI），链接 audit 所属的报告正文与归档契约，并明确包括 Team-only profile 在内均仅由主代理发布。
- **引擎权威守卫按操作类别统一陈述原因。** 已提交的 `workflow.compass-ref` 重试在 staged 权威下现在给出与其他操作相同的 transition 原因（其他 reader 文案逐字节不变；ACTIVE 重放行为不变）。`store execution export|restore|restore-preview` 的 control-root 守卫改为按文件系统身份比较——`realpath`，以 `dev`+`ino` 作为并列判定——因此指向活根的 symlink 拼写会被拒绝；无法解析的比较会拒绝而非放行；而显式配置但尚未脚手架化的 control root 因不存在受保护的活 store 而被允许。
- **拒绝质量 lint 可静态证明插值恢复文本。** 由 helper 或模板构造的恢复文本，在插值全部属于显式声明的安全标识符（`workflow`、`holderList`）时通过静态证明；计算表达式、被遮蔽的 helper 及其他标识符一律 fail closed。`I-000865` 的两条 allowlist 条目已移除，过期的 allowlist 哈希现在会报出对应 issue 与需要执行的刷新。
- **拒绝质量 lint：12 个引擎提供的恢复文本站点以 `I-000872` 说明豁免。** `packages/commands/src/families/family-refusal.ts` 只校验字符串类型，无法证明可到达命令，因此严格静态证明覆盖不到这些拒绝；它们以 11 条内容哈希 allowlist 条目（一个签名覆盖两个调用点）记录，并为每个站点写明实际原因。可静态证明的恢复文本仍无需任何条目即可通过。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.9**。

## [4.0.8] - 2026-10-24

### Changed

- **已注册的 delivery compass 指针现在在注册时即被接纳校验，且事后可修复（I-000863）。** `mstar iteration register --compass-ref` 与新增的 `mstar workflow compass-ref` 都会把所命名的文档按 harness 根解析，并且只存储其规范的 harness 相对形式；仓库相对写法 `.mstar/...`、不指向任何文档的指针、空文档或无法解析的 compass、非法的 frontmatter 字段集合，以及声明了其它 `iteration_id` 的 compass，都会在注册事务开启之前被拒绝，因此不会发布任何 workflow 行、plan 行或 catalog 实体。`workflow compass-ref --workflow <id> --compass <ref> --reason <why>` 用于修复此前被错误写入者存下的指针：它保留 workflow/session/plan 身份、其行记录与历史，相同 operation id 会重放，reason 不同则冲突。
- **`phase-1-lock` 就绪检查会指名它所拒绝的指针。** 未存指针的行、解析到另一份文档的指针（包括 `.mstar/.mstar/...` 双重拼接），以及与已注册 workflow 不一致的各个已编写锚点镜像，现在各自报告自己的诊断并给出 `mstar workflow compass-ref` 修复路径，而不再是单个静默的 `binding-invalid`。扩展会渲染每一条不同的诊断与每一个不同的下一步，而不仅是第一条。
- **被启动的子进程不能再寻址其身份未声明的工作流（I-000866）。** 当继承身份声明了另一个工作流时，`mstar session run` 会拒绝；该命令现在也纳入适配器的 coordinator-seat 范围门禁，因此请求的工作流必须与其启动身份一致。
- **启动要求当前纪元的 coordinator 绑定（I-000867）。** `mstar session run` 会比较绑定纪元与权威纪元；被取代的持有者会被拒绝，恢复路径指向 `mstar session recover`。
- **已提交的迭代注册在文档变化后仍可重放（I-000868）。** compass 与 plan 文档的存在性证明改为在注册生产者的 operation replay 查询之后执行（CLI 传输层同理），因此相同重试即使 compass 或 plan markdown 已被清空、删除或修改也会返回其收据；新 operation id 仍会被拒绝且不写入任何行。
- **升级后已保存的注册仍可重放。** 请求身份对 plan 行指针沿用旧版本的规范化，仅 compass 拼写保持调用方原样；重放同时接受新指纹与升级前指纹，因此未变更的重试（显式或派生 operation id）会返回已保存的收据，而不是 `execution.operation-conflict`。派生 id 也会按升级前的身份再计算一次并同时查询两者，因此以非规范 compass 拼写记录的收据同样可以重放。
- **符号链接形式的 `--harness` 不再拒绝合法的绝对 compass。** `iteration register` 把包含性检查交给生产者基于真实路径的证明，因此符号链接 harness 下的绝对 `--compass-ref` 以及指向根内 compass 的外部别名都能注册，越界指针仍被拒绝。

### Harness

- **dsh 委派契约现在只在一处陈述通道选择。** `skills/mstar-host/references/dsh.md` 的 PM dispatch、SDD implement 与 1–2 只读席位段落改为指向 Delegation channels 契约，不再强制「每个 Assignment 一次 `subagent` 调用」，并点名每种 1–2 席位只读工作实际使用的脚本（PR 评审用 `mstar-pr-seats`，代码库审计用 `mstar-audit-fanout`，SDD task 评审用 `mstar-review-single`）。
- **board scope 与 prompt 路径是两条不同通道。** `dsh-agent-teams.md` 显式写明兄弟工作区的情形：工作区之外的检出（`…/{repo}.worktrees/<track>` 这一常规形态）无法表达为 `write_scopes` 值，因此由 prompt 承载其绝对路径并省略该字段；而落在工作区内的检出则记录其仓库相对前缀。
- **统一的 `On dsh:` 指针块**取代原先五种不同形态（`mstar-roles/references/project-manager.md`、`mstar-dispatch-gates`、`mstar-review-qc`、`mstar-iteration`、`mstar-sdd` —— 最后一个由相邻两块合并）：先给通道决策，再指向 `dsh.md` § Delegation channels + `dsh-agent-teams.md`，不重述任何数量上限。
- **sticky implementer SSOT 补上 dsh 行**（`skills/mstar-sdd/references/sticky-implementer-session.md`）：Agent Teams 以 `send_message` 按名恢复持久 teammate，direct-`subagent` 档经记录 id 做 continuation resume，会话台账的 `host_agent_id` 对两种模式都有定义。
- **dsh README 改为陈述叶席位拒绝的「类」**而非逐个命令，并指向 CLI `--seat` 帮助所读取的共享派生（`packages/commands/src/coordinator-seat.ts`，由 `packages/dsh/src/gates/coordinator-seat.ts` 镜像），使文档中的集合跟随命令层。
- `@deepseek-ai/dsh-*` peer 依赖整组升级到 `^0.2.1-rc.3`（走廊 `dsh-v0.2.1-rc.2` → `dsh-v0.2.1-rc.3`：侧栏／会话／右侧栏「更多」菜单便于浏览与创建插件；切换会话后「新会话」草稿找回修复；DeepSeek API Key 适配器模型列表更新方式与账号登录一致）。Session 格式仍为 v4。
- **Phase 5 现在要求外部 AI review loop 与自家 PR loop 同时满足。** 附带的 review bot（Greptile、Bugbot 或同类）是第二个 review 面，且是一个 loop：它必须在当前 head 上达到自身通过线（Greptile 为 5/5 分数）、检查不失败、且没有未解决的 blocking finding，此外还要有 PR loop 在当前 head 上 settled、已 posted 的 `ship it`。`ship it` 不能豁免未解决或未达线的外部结论；即使自家 loop 通过，bot 为红也不得 merge。因基础设施原因失败同样不算通过——需重新触发，或取得写明 review 面、finding/分数与 head 的书面 waive。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.8**。

## [4.0.7] - 2026-10-23

### Harness

- **解释生成式 dashboard 模块的两处 CI 注释改为点名生成器真正写出的路径。** `CLI smoke check` 与 `Build CLI` 两处原先指向 `src/dashboard/assets.generated.ts`——两个包中都不存在该文件——而 `packages/cli/scripts/build-web.ts` 实际产出的是 `packages/commands/src/dashboard/assets.generated.ts`，即 `packages/commands/src/dashboard/server.ts` 所导入的模块。各步骤必须排在其前置步骤之后的原因（smoke check 依赖 typecheck，CLI build 依赖 commands 构建）保持不变。
- 在 sticky implementer 的宿主映射（`mstar-sdd/references/sticky-implementer-session.md`）中补充 **dsh 行**：dsh 轨道通过 `send_message` 延续同一个派发目标 —— Team 队友用 `target`，仅挂 direct 层时用 `subagent` 子会话的 `agent_id` —— 没有 resume token，也绝不为同一份工作再开第二个子会话。
- **两个偶发失败的套件改为断言自身属性，不再断言库文件的字节镜像。** `packages/dsh/tests/native-commands.spec.ts` 在 fixture 建立 store 时为每个根目录取得唯一一条连接，贯穿用例断言并在清理阶段关闭，于是 clear 与持久槽读取面对的是一个仍然打开的 store，而不是刚关闭的 writer 留给下一次只读打开的「无 journal WAL」形态；持久槽读取器也改为以 store 自身的原因失败，不再把无法读取的 store 折叠成「没有记录」。`packages/engine/src/host-state-store.test.ts` 通过逻辑内容证明「schema 被拒的读取不改变任何东西」——在读取前后经同一条保活连接比较共享的 `store_meta.revision` 与已记录的 `dsh_status_emissions` 行，并点明变化的是哪一个元素，而不是比较读取前后库文件的字节。
- 两个套件都没有加入重试、sleep 或第二次尝试：产生失败的顺序被移除，而不是被等待掉。
- 迭代 Phase 1 新增 **`pr_merge_policy`** 问题，答案记入 compass frontmatter，取值仅两个：`reviewed-auto` 让 Phase 5 走 PR 级 review 循环，且只在当前 PR head 上产生、已定稿并发布的 `ship it` 报告下 merge；`owner-gated` 不跑 PR 级 review 循环，停在 merge-ready 等 owner 对当前 PR head 的显式书面批准。
- 把 **merge 变为独立的授权动作**：merge-ready、CI 绿、QC Approve 与 review `ship it` 都不再单独构成 merge 授权；`pr_merge_policy` 缺失即硬停并回到 Phase 1，不得推断默认值。
- 扩宽 **`mstar-pr-loop`** 的唯一新进入场景：现可在迭代 Phase 1 被选定为该次迭代的 `reviewed-auto` review 路径；其余场景仍是 opt-in，且从不执行 merge。
- 修复 **bounded-resolution 覆盖门禁**：`workflow.delivery-anchors` 现带有显式 `excluded` 处置，所有 live 命令路由均有归属。
- 清理 **closure 清单**：逐行 `afterSha256` 当前字节 pin 及其三处断言已删除而非重新冻结；BASE `beforeSha256` 溯源与 anchor 守卫仍是冻结证据。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.7**。

## [4.0.6] - 2026-10-23

### Harness

- 修正 `status-and-residuals.md` 与 `plan-management.md` 中三处现行语义文档位置的**交付分支命名**：将旧拼写 `branch.source` / `--branch-source` 改为 `branch.work` / `--branch-work`，与独立 development plan 登记的分支一致；冻结的生命周期契约及旧版兼容读取保持不变。
- 在 `mstar-host/references/dsh.md` 前置**派发通道选择**：先读实况工具集而非 profile 名，因为 Agent Teams profile 与重新插入 `subagent` 的 agent preset 可能同时挂载。
- 纠正「shipped Team profile 只暴露一个直接派发面」的断言：在其后叠加的 preset 可重新插入直接派发行，因此通道表改为读取实况工具集。**挂载 Team 层**时，`list_agents` / `send_message` / `interrupt_agent` 只解析 roster 目标，对 `subagent` 子会话会以 `TEAM_MEMBER_NOT_FOUND` 拒绝；**仅挂 direct 层**时，同样三个名字可直达子会话（`send_message` 取 `agent_id`）。
- **随发行的 dsh 行显式 opt-in 调用方会话身份。** 它现在传 `mstar mcp --trust-caller-session-id`（omp 的行本来就有），因此 dsh 连接会发布按调用的 `sessionId` 选择器，需要身份的动作——`plan progress`、`plan complete`、`workflow register/evidence/phase`、`session recover`、`workflow-note.append`——直接在 MCP 面执行，而不是被推回 CLI。此前 dsh 行没有这个开关，于是这类动作一律以「requires an acquired runtime session identity」拒绝，而原生面只覆盖 plan bind、审计报告校验与 execution clear。该开关仍是部署方对「本连接的信任边界归我所有」的显式声明：不带它的连接依旧不发布选择器，也依旧拒绝传入的 id。
- **在 opt-in 连接上该值是 bearer 身份，文档照此表述。** `executionContextFor` 把 `sessionId` 变成 `context.caller`，引擎据此解析调用方**自己**的 coordinator 绑定，省略 `--expect` 时令牌由引擎推导——因此知道一个活跃会话的 id 就足以以它行事。授权仍是那条绑定行加上 CAS 令牌；没有任何绑定查找、角色校验或 CAS 校验被放宽。ADR、两个包的 README、bundle 注释与两份 host 参考都改为陈述这一点，而不再称其为单纯的归属标注。
- **store 级命令只在 CLI。** 所有 `store.*` 命令（`init`、`upgrade`、`migrate`、`backup`、`activate`、`retire`、`execution.restore`、`execution.restore-preview`、`execution.export`）不再发布在 MCP 连接上：它们搬运或重塑整个 store，其中 `execution_sessions` 行的 `session_id` 在 opt-in 连接上是 bearer 身份，而该 payload 一旦脱敏就无法恢复备份。它们属于针对检出的运维操作，不是运行时工作。MCP 只承载运行时面——计划、工作流、issue、ledger 读取。
- **身份缺失拒绝与 `mstar schema` 的 MCP 要求现在给出调用方真正能走的路**：在 `--trust-caller-session-id` 连接上传 `sessionId`（随发行的 dsh 与 omp 行即是），CLI 上用 `--session-id` 或 `MSTAR_HOST_SESSION_ID`（dsh shell 还会导出 `DSH_SESSION_ID`，CLI 会读），否则走原生工具或 CLI。共享句不再声称所有命令都由 `--expect` 授权：`workflow-note.append` 用的是 `sessionRef`，根本没有 `--expect` 输入。
- **拒绝不再顺手交出可用身份。** `coordination.identity-mismatch` 过去会在 message、`current_facts`、`needed` 与 `details` 里回显 ACTIVE holder 的 `sessionId`；现在只报告 holder 的状态与 epoch。选择器一旦发布，那处回显就是可直接重放的 coordinator 写入输入。
- 新增 **`mstar-pr-loop`**：仅在用户显式请求时，为已有 ready PR 执行评审 → 修复循环，遵循 tally 派生结论、隔离修复 worktree 和波次空闲后推送纪律；不会自动进入 plan/iteration 流程。
- 在核心索引、PM preset 与运行时参考表中登记该 skill；复用现有评审和交付契约，不新增 command，也不修改 engine 或 CLI。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.6**。

## [4.0.5] - 2026-10-22

### Harness

- **dsh 重新只发布三个原生工具，其余 mstar 命令都走 MCP 家族 action。** 原生面从十五个工具降到三个，只保留 MCP 路线做不到的事——`mstar_plan_bind`（dsh 本地持久 `executionBinding` 槽及其采纳收据的唯一写入者）、`mstar_audit_validate`（评审报告凭据扫描，`mstar_audit` 家族没有任何 action 提供）与 `mstar_execution_clear`（不存在共享的 `execution.clear` 命令）。被移除的十二个镜像与 MCP 工具 1:1 重复，每个请求固定消耗约 10k 字符上下文；早先 `dsh native-command-surface` 片段列出的「具名可写工具集」由本条取代。**「1:1」有一处例外：**被移除的 compound-validate 镜像还发布了一个 dsh 独有的 `repo_root` 引用存在性检查，`compound.validate` 并不携带它，这项能力因此没有 MCP 对应物（它属于 `mstar-compound-refresh` 的写入 seam）。
- **手里还握着旧工具名？** 没有别名、没有兼容工具，也不计划提供：改调折叠后的家族——`mcp__mstar__mstar_<family>` 配对应 `action`（旧的 `mstar_plan_prepare` 即 `mstar_plan` + `action: "prepare"`，其余同理）——并用 `mcp__mstar__mstar_schema`（`"action": "schema"` 配 `family: <name>`，或单个叶子契约的 `command: <family>.<action>`）读取家族真实的 action 与字段。同一折叠在整个 MCP 服务器上把 `tools/list` 从 113 个工具 / 173,340 字符描述加输入 schema 降到 33 个工具 / 32,670 字符。
- **模型可见的 `<mstar_engine_status>` 行合并为一条 delta 行。** 在最丰富的 payload 上实测：899 字符 / 15 行 → 212 字符 / 3 行。行内携带选中的工作流、其非 Done plans、分支锚点与相位闸门判定；residuals 汇总、branch policy、spec 集成锚点、plan 行 row scope、知识摘要、compass 方向与 agent-flow ledger 改为 payload-only（由面板渲染），并仍可从 engine 权威读取。保留一处披露：当 issue 权威**完全读不到**时，行内渲染固定形状的 `issues: unavailable (…)`，写明原因与恢复路径——仅失败时出现，因此可读权威不渲染任何内容、计数变化也无法移动它，从而让「权威读不到」与「没有开放 issue」保持可区分。常驻 system prompt 摘要保留版本、活动工作流、其非 Done plans、分支锚点与闸门判定，因此没有该行的步骤也不会缺少这些事实。
- **技能描述回归触发契约。** 24 个 `skills/*/SKILL.md` frontmatter 描述从 11,281 字符压到 4,242（最长文件 932 → 198）：删掉正文已承担的方法学摘要、阶段清单与路径枚举，保留每一个让技能可被发现的路由词。dsh Agent Teams reference 同时写清报告预算：持久结论落文件，teammate 回复只带状态 + 产物路径 + 简短摘要且控制在约 15 行 / 1,200 字符以内，因为 lead 在会话的每一个后续 turn 都会重读每条回复（实测：单会话 110 条回复 / 240k 字符）。
- **多个 ACTIVE lifecycle 并存不再让 session 的写入全面停摆。** 当不止一个 lifecycle 处于 active、且 session cwd 命中其中多个（这是并行 worktree 的常态）时，dsh 的选择解析器对所有 lifecycle 相关操作都以 `workflow.selection.unbound-multi-active` 拒绝。现在在"session 显式选择"与"仅有一个 entry"之间新增一级：**操作自身命名的 plan row**（Assignment 的 `Plan Path` / `SDD dir`，命令的 `--plan`）。plan row 只属于一个 lifecycle，因此指名它即可确定归属，既不需要选择、也不需要能区分归属的 cwd。显式选择的优先级仍高于该级——显式选中了不含该 plan row 的 lifecycle 时，仍以自己的 `lease.dispatch.plan-not-found` 暴露矛盾，而不是静默切换 lifecycle；指名了任何 lifecycle 都不持有的 plan id 仍保持未解析，而不是猜测。
- **该拒绝只作用于单个操作，不是 session 级暂停。** 当没有任何一级可用时，错误现在列出 active id 以及指明其一的方式（`--workflow`、plan row、worktree），而不再宣称写入被暂停；其余操作照常工作，同一 session 可通过每次指名 plan 来驱动多个 lifecycle。
- **挂载 Agent Teams 时它就是默认派遣通道。** 宿主规则此前把通道写成形状过滤器（"one-shot Assignment → `subagent`"、"不适用于隔离的可写轨"），致使带独立可写轨的多任务 plan 即便加载了 Team 层也被迫走串行 `subagent` 派发。现在挂载后 Agent Teams 即起始通道：先把 plan 的 task 列到共享板上，再为每条轨派一个 teammate。`subagent` 是未挂载时的文档化回退（或板上不跟踪的一次性席位），`workflow` 仍只负责只读 fan-out。
- **并行可写轨属于 Team 的工作负载。** teammate 是携带普通 agent 工具面的 subagent 子代理，因此通道缺少 `cwd` 字段意味着共享**起始**目录，而不是无法隔离。checkout 仍由 worktree 流程负责创建（每条可写轨一个 worktree，L2）；Lead 在 prompt 中把绝对 checkout 路径交给成员，并在该 task 的 `write_scopes` 记录其可修改的**仓库内相对前缀**——该字段只接受 workspace-relative 并拒绝绝对路径，因此 checkout 路径绝不写入它。
- **各执行段落现在遵循同一通道。** PM dispatch、SDD implement 与 1–2 席段落此前无论挂载了什么 profile 都指示"每个 Assignment 一次 `subagent` 调用"，与 Team 挂载（此时 direct 行被禁用）相矛盾；现在它们指名所挂载的通道，并把 `subagent` 保留为 direct profile 的形态。dispatch-gate 表格也列出它已覆盖的 Agent Teams 载体。
- **每个 Assignment 恰好一个受门禁载体。** Team 的四个调用都是 dispatch carrier（`spawn_teammate.prompt`、`team_task_create.description`、`team_task_update.description`、`send_message.message`），两个失败方向现在都已封堵：重复 `## Assignment` header 的 board 行会记录**第二条** dispatch（永不 settle，留下永久未解决的重复项）；而在同一轨上复用的 teammate 若只收到不含 header 的消息，则该 task **完全没有载体**——字段、lease 与 worktree 门禁都不会运行，也不会留下任何记录。现在 board 的 `description` 始终是协调文本（id、scope、验收），每个 task 的 Assignment 恰好走一个载体：该轨的首个 task 走 `spawn_teammate` 的 prompt，该轨后续每个 task 走启动它的 `send_message`。
- **席位按轨预算，而非按 task。** roster 是有限且**没有移除操作**的，而 Team profile 会禁用 direct `subagent` 行——所以"每个 task 一个全新 teammate"的策略会在 plan 中途耗尽 roster，使剩余的强制实现与审查工作无法派发。现在**一条可写轨由一个持久 teammate 负责**，通过 `send_message` 跨该轨的多个 task 复用；task reviewer 不占席位，改以 fresh-context 的 `workflow` 单席运行，既保持审查隔离又不消耗 roster。首次 spawn 前按 `maxMembers` 预算团队宽度，容量到顶时执行文档化的恢复路径，而不是尝试第九次 spawn。
- **单席只读 `workflow` 运行是受支持的路径。** 把 task reviewer 移出 roster 只有在 reviewer 有别的去处时才成立：宿主契约此前把 `workflow` 限定为 N≥3，而 Team profile 又禁用了 direct `subagent` 行，于是承诺的"无 roster"路径没有合法载体。现在契约明确：当没有 direct delegation 能承载该席位时，单个只读席可以走 `workflow`——代价是一个 `workflow-run` node 而非 subagent card；可写 fan-out 仍绝不使用它（没有 per-child pre-start veto seam）。
- **单席模板改为 Mode A，并携带 canonical 报告负载。** 模板初版因携带 `Task category: audit` 而选中 `code-reviewer` 的 Mode B（审计执行器），且只返回 verdict 与未分类 findings——既无法表达强制的 Mode A 报告，也使调用方在子代理无法写文件时无从持久化 `{SDD_DIR}/task-N-review.md`。现在模板选择 Mode A（非 `audit` 类目），接收 Mode A 的四个输入（task brief、implementer report、diff artifact、逐字 Global Constraints），并返回 canonical 各节加完整的 `reportMarkdown` 供调用方落盘。
- **单席路径现在有可执行模板。** 仅声明"单席 `workflow` 受支持"并不够：权威脚本参考此前仍告诉调用方把 1–2 席委派留在 `subagent`，且没有提供任何单席 script——合规的 PM 无从调用该审查路径。新增 `mstar-review-single`（`dsh-workflow-scripts.md` § 4：`meta`、`args`、`script` 与 verdict schema），操作表按 task 增加对应行，并在宿主规则中指向它。
- **review/audit 席位声明轮次边界；波次只迁移成员。** 每个 review 或 audit 角色的 `workflow` 席位模板现在都带 `Budget (review / QC seats)` 与 `Return shape (review / QC seats)`——`validateAssignmentFields` 对 `qc-specialist*` / `code-reviewer` / `qa-engineer` 以及任何 `Task category: audit` 都强制要求这两项，而 `workflow` 没有 per-child pre-start gate，此前遗漏会被静默放过、席位无界运行。另外，超宽 plan 的恢复不再宣称"波次完成会腾出容量"：`maxMembers` 统计的是已创建 teammate 且 roster 不可回收，因此受支持的做法是把一个 idle 成员 `reassign` 到后续轨，并用 `send_message` 把新的绝对 checkout、分支与完整 Assignment 发给它（该消息即后续 task 的受门禁载体）。
- **回归覆盖。** `packages/dsh/tests/execution-read.spec.ts` 锁定 plan-row 这一级、它低于 cwd 证据的优先级，以及未知 plan 的情形；`packages/dsh/tests/dispatch-gate.spec.ts` 锁定"两个 lifecycle 处于 active 时，SDD 派发仅凭 Assignment 解析出自己的 lifecycle"。
- **整个宿主只共享一条 MCP 连接；按 agent 的 scoped mount 已移除。** dsh bundle 的 `mstar-mcp` 行就是宿主的全部 MCP 通道：插件不自行注册任何 MCP client，subagent 共用父级已有的那条连接。按 agent 的实例本来也拿不到按调用参数（dsh 闸门无法改写工具参数），因此换不来任何能力——只会每个 agent 多一个 Node 进程。
- **control 根是「声明」出来的，绝不推断。** 它按一条有序规则解析：启动钉（`mstar mcp --harness <绝对路径>`，否则非空的 `MSTAR_HARNESS_DIR`），再是被准入这次调用的 `harness` 字段；`harness.scaffold` 保留其空根 bootstrap 例外，契约不读取 control 根的命令（`schema`、`path.resolve`、`host.*`、`doctor` 与只读校验器）改为以空根运行而不是被拒绝，其余未声明根的调用一律以 `[mcp.control-root-unresolved]` 拒绝，并点名原因与恢复路径——两条启动方恢复路径对任何命令都成立，按调用的 `harness` 选择器则依工具而定。启动 cwd 属于**宿主**，不再是任何候选根——采用它会把写入落到不相干的项目上。连接钉优先于按调用的 `harness`，且调用工作区现在锚定在实际使用的那个根上，因此由 cwd 派生的路径落在已声明的 harness 下。已声明的根以**解析后**的 harness 目录传给各 handler（无论由哪条启动事实声明），因此相对的 `MSTAR_HARNESS_DIR` 只解析一次：`harness.scaffold` 直接创建该目录，而不是拿它再对由自己派生出的工作区锚点重新读一遍变量、悄悄造出第二个不同的 harness。
- **未钉的连接上 `harness` 为必填**：凡是根不另有来源的已发布工具都如此，调用方无法漏掉解析所需的这唯一事实；已钉的连接保持该字段可选，因为钉本身就是默认值。
- **声明的根选择器就是本次调用的根，无论是否已钉。** 未钉的连接上，命令声明的每个根选择器都会作为本次调用的根传给解析器——包括非 `harness` 的选择器（如 `sdd.workspace` 的 `controlRoot`）：此前它被接收却从不转发，于是即使调用方点明了真实根，该 action 仍以 `mcp.control-root-unresolved` 拒绝。已钉的连接仍会用钉覆盖 `harness` 并移除其他根选择器，钉继续说了算。
- **union 输入漏写 `harness` 时，它与准入已拒绝的字段一并上报**，绝不互相替代：该要求在选定拒绝分支之前就先算出，因此同时还带了一个 action 不接受的 key 的调用也能在同一次响应里得知，而不必再试一轮。
- **不读 control 根的命令也不能从启动目录取答案。** 空根同时把调用工作区留在服务器的启动目录上，因此那些会把路径**默认**到该目录的成员，在未声明工作区的连接上一律改为要求该输入、且必须是绝对路径：`harness.scaffold`（bootstrap 例外只允许空根，绝不允许一个没被点名的目录，故不会在宿主检出里创建任何东西）、`roles.validate`、`path.resolve`、`plugin.validate`、`audit.secret-scan` / `supply-chain`、`pr-review.seat-prompt` 与 `doctor` 的 project scope；`pr-review.size` / `post` 直接拒绝，因为它们的主体就是这个检出，`gh` 会解析出宿主的仓库。相对路径同样被拒绝——包括必填的 `reportFile`（`pr-review.validate-report`、`qc.validate-report`），否则它会从宿主检出里被读出；也包括 `pr-review.tally` 的 `findings` 载荷（否则会就错误的 run 给出自信结论）、`pr-review.seat-prompt` 的 folded-diff 文件，以及 `pr-review.worktree-cleanup` 的 worktree 路径（否则会把删除对准宿主检出）。一次拒绝即列出全部此类字段，漏写两个路径的调用不必分两轮才知道。每处拒绝都点名原因与启动方恢复路径，`doctor --scope global` 仍可用，而显式声明的 workspace（`mstar mcp --workspace`）或已钉的根会解除全部限制。整个类别在**命令**层面由 `test/mcp-harness-root.test.ts` 的第二条分类轴钉住：每个空根命令都必须出现在该表中，并以真实调用覆盖；某个命令里哪些字段算路径输入由 `pathInputs` 手工声明，因此已有命令上新增的路径字段只有登记进该表后才被覆盖。
- **读 project 根的命令读取的是「已声明」的工作区。** `doctor` 的 project scope 与 `plugin.validate` 围绕 `context.cwd` 解析 project 根：用 `--workspace` 启动（或钉到某个根、以根的父目录为工作区）的 MCP 服务器，因此诊断/校验的正是**那个**检出，而不是宿主进程所在目录。相对的 `--root` 也相对同一工作区解析。CLI 行为不变：它的 `context.cwd` 就是操作者运行的地方。
- **校验器的相对路径参数属于「已声明的工作区」。** `review.seats` 与 `worktree.qc-alignment` 改为通过调用工作区读取其 assignment 文件，而不再用进程自身目录；validation 家族其余路径（`lint`、`skill.lint`、`roles.validate`、`design-md.validate`、`compound.validate`、`dispatch.validate`、`qc.validate-report`）也从同一工作区解析：`mstar mcp --workspace /caller` 现在读的是 `/caller` 下的文件，而不是宿主检出的。在未声明工作区的连接上，本家族读取的**每个**路径输入都在唯一一处声明、且必须是绝对路径：两个 assignment 输入、`lint` 的 target、`design-md.validate` 的目录、`skill.lint` 的 skill 目录与 `dispatch.validate` 的 assignment 文件，凡相对值都以点名原因与启动方恢复路径的形态拒绝，与其他启动目录成员一致。该声明（`pathInputs`）手工列出的正是这些路径输入，并在任何 handler 分支之前统一执行，因此列出的输入都会一并检查；命令新增路径字段时必须先登记进该表，CLI 行为不变（其调用目录就是操作者运行的位置）。
- **未钉连接上的必填规则跟随「声明的」根选择器。** 未声明根时，命令公布的根选择器即为必填——不论字段名：多数命令是 `harness`，`sdd.workspace` 则是 `controlRoot`（此前它把解析器拒绝省去的字段公布为可选）。`tools/list` 与准入现在与执行一致；已钉的连接保持该选择器可选，因为钉本身就是默认值。
- **操作 TARGET 同样是显式输入。** `store.execution.export` / `restore-preview` / `restore` 要求用绝对路径 `harness` 指明要读取或恢复的那个 store；连接未声明根时 `path.resolve` 也要求显式传入起始 `path`：两者都不再从启动目录推断，因此漏写 target 既不会读到、也不会（对 `restore`）写到宿主检出自身的 store。`harness` 在所有路由上都发布为必填字段，使 CLI help、`schema` 与 MCP 工具契约与执行一致，而不是宣传一个只会被拒绝的调用。两处拒绝都点名字段并给出恢复路径。
- **仅属 MCP 的身份接线已从 CLI（`mstar mcp`）退役。** `--identity-env`、已声明身份锁、选择器剥离与连接级默认 session id 全部移除。连接不携带身份，默认也不接受调用方声明的身份：传入 `sessionId` 的调用以 `mcp.caller-identity-unavailable` 被拒绝，只有显式启动开关（`mstar mcp --trust-caller-session-id`，随发行的行中为 OFF）才会发布该选择器；该拒绝与本次调用的其他输入诊断合并上报，一次响应列出全部问题。**需要**会话身份的操作走 dsh 原生命令面（身份来自 `exec.agent.id`）或走 CLI——原生工具只覆盖 plan bind、审计报告校验与 execution clear，故 plan prepare/progress/complete 目前只能走 CLI。
- **宿主的 leaf-seat 闸门读的是折叠后的工具名，而不是数分隔符。** 连接的 server 名由部署方决定：它可能包含 `__`，而 `dsh-mcp-client` 会把需要替换字符或超过 64 字符上限的折叠名改写为 `<51 字符前缀>_<身份哈希的 12 位十六进制>`。闸门改为匹配已知的 mstar family 工具名、不再按最后一个分隔符切分，因此在共享行上，leaf 调用 `plan.complete` / `workflow.evidence` 无论该行叫什么名字都会被拒绝——而不是取决于共享行并不携带的 `--seat`。被截断的名字完全无法归属，因此其上任何 seat 形态的 action 同样被拒绝（`leaf-seat.unattributed-tool`），并点名恢复路径：改由非 leaf 的协调会话执行，并把该行的 `serverName` 取成能让折叠名保持可归属的名字。
- 更新 `packages/dsh/README.md`（含 `.zh.md`、`bundle/README.md`）与 `skills/mstar-host/references/dsh.md`，使其描述实际发布的表面。
- **`create <branch> from <base>` 声明现在记录分支本身，而不是声明字符串。** `plan prepare` 之前将 `workingBranch` 原样存储，因此以 `Working branch: create feature/x from main` 准备的行走 `metadata.working_branch` 里记的是 `create feature/x from main`；由此派生的每个 `source_branch` 都通不过交付源比较，workflow 卡在完成阶段（`I-000280`）。`prepare` 现在通过引擎唯一的 Assignment 分支文法解析声明：文档化的 `create <branch> from <base>` 形式记录 `<branch>`，纯分支名原样保存，其他多词值以 `coordination.invalid-input` 拒绝（details 给出 `workingBranch` 字段、该值与接受的形式），不再被当作 scope 记录。已持久化的 lease 不改写——卡住的行通过重新执行 `plan prepare` 恢复。
- **回归覆盖。** `packages/engine/src/execution-workflow.test.ts` 让 create-from 声明走完 `prepare` → `progress` → `complete`，断言记录的 `source_branch` 与 `Done`，并覆盖纯分支名与拒绝声明两种情形。
- **report-only 行现在能沿文档化路径关单。** 在 workflow 记录其注册 `completion_policy` 的履行之前，`plan complete` 以 `coordination.invalid-transition` 拒绝，且该拒绝现在把 `mstar workflow evidence` 指为恢复路径，而不是要求再次 `plan complete`。新增回归让一个从未 prepare 的 `verification/report-only` 行走完 `progress` → `complete` → `status workflow-close`，最终 `Done` 并关闭生命周期。
- **plan 区域证据拒绝会指出出错的 payload 字段。** `assertEvidenceInsidePlanArea` 现在连同承载该值的字段接收每个证据值（`qc.reports[]`、`qc.consolidated`、`qa.report`、`evidence_paths[]`、`progress.evidence_paths[]`），并在 details 与消息中报告 `field`、`value` 与允许的根目录，散文值或越界路径不再让调用者猜是哪一项出错。
- **`plan complete` 公开证据路径规则。** `qc.reports[]`、`qc.consolidated`、`qa.report`、`evidence_paths[]` 的 schema 描述与 `--evidence` / `--file` 帮助现在声明：每个值都是 plan 区域内某个已存在文件的绝对路径。
- **斜杠命令入口重新变成瘦启动器。** `commands/` 从 418 行 / 46.9 kB 压到 169 行 / 13.6 kB（−71%），删掉的是所属 skill 已经承载的文字：Phase 流程与门禁复述、Phase 1 预集成清单、tier/verdict/re-review 摘要、仅 dsh 用的扇出说明、执行者路由表，以及逐步骤的 recon/discover/judge/vet 叙述。每个入口只保留触发描述、参数解析、挂载顺序、只有它自己才能承载的补充（`/iteration-loop` 的 bundled `grill-me` 不加载规则、Phase 5 helper 发现、宿主原生扇出指针）与报告形状；所有流程契约指向其 owner（`mstar-iteration`、`mstar-audit/references/*`、`mstar-host`）。
- **Phase 1 完成清单只留一处。** `/iteration-start` 与 `/iteration-loop` 里重复的清单移入 `mstar-iteration/references/phase-1-prepare.md` §1.6，之后改门禁不再需要同时改两个命令文件。
- 同步 `docs/commands.md`（codebase-audit 的 scope/effort 参数、test-audit 的扇出 owner），并清掉过时的 `iteration-start` §6 交叉引用。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.5**。

## [4.0.4] - 2026-10-20

### Harness

- **跨 harness bind 的消费者解析 bind 所选的 harness。** workflow-ledger 归因与原生 `mstar_execution_clear` 工具不再从 workspace 反推 harness：两者都解析会话被选定的 root（bind 采纳时记录的 root），点名另一个 control root 的 bind 从该 root 归因、在该 root 清除，workspace root 全程零写入；ledger target 自带 harness dir，扫描水位与事件追加作用于绑定所在的 store。选定 root 在 workspace 探测之前解析：先读采纳回执，只有从未选择显式 root 的会话才回退到 workspace 探测，因此从完全不声明 harness 的 workspace 绑定到另一个 control root 时归因与清除依然成立（workspace 优先的顺序在那里返回 null，会丢掉有效绑定的所有行并拒绝清除）。相对的显式 `harness` 按共享命令相同的基准、相对会话 workspace 解析为绝对路径，因此存储的 `harnessRoot`、回执与 ledger target 都指向引擎实际绑定的绝对 root。若 bind 在引擎已提交后采纳失败，拒绝信封自身携带引擎铸造的 session reference（`data.resumeRef`，连同 workflow id 与目标 `harness` root）并说明席位仍处于绑定状态——该路径正是持久槽位从未写入之处；clear 在绑定不可达时的 `no-binding` 拒绝同时点名跨 root 情形（绑定被采纳进另一个 control root，其进程内回执随 host 重启或插件重载丢失）与在清除前重新记录选定 root 的 resume 重跑路径（原始 reference + 相同 `harness`），并保留从未采纳过跨 root 绑定的无需操作情形。
- **`--identity-env` 文档对齐身份锁定。** `bundle/README.md` 与 `bundle/cordis.patch.yml` 不再把声明的身份描述为可被按调覆盖的默认值：声明的通道若变量解析出可用的 session id——按引擎规则即单个安全路径组件——即锁定连接（不发布 session selector、调用方提供的 sessionId 被剥离），每调用者身份是每个 mount 的事实；未设置、空白或不安全的声明解析不出身份，连接保持通用，并由启动时的一行警告指明变量名、成因与恢复方式。
- **workflow ledger 在 bind 所选的 harness 内自守门。** 绑定可读性守卫与排除水位此前仍从 workspace harness 解析，而追加已改用采纳回执的 root：跨 harness bind（workspace A、bind 到 B）时 B 的行被 A 的守卫与水位过滤——A 的绑定存储不可读会让有效的 B 绑定暂停归因，A 的水位可能丢掉或放进 B 的行。现在守卫、水位、扫描边界与追加解析同一个选定 root；fork 截断与拒绝语义不变。回执丢失的恢复指引（模块注记 + 采纳拒绝文本）改为指向真正可行的路径——以原始 session reference 和相同 `harness` 以 resume 方式重跑 bind——而不再宣传引擎会拒绝的普通 re-execution bind（live holder 的行永不因 bind 被替换）。
- **dsh 编排技能文本改为通道中立。** 派发、SDD、QC、迭代与 PM 角色指引不再假设 `subagent` 是唯一委派通道：按工作形态选择传输——一次性 Assignment → `subagent`；多席位 / 角色持续 / 多轮工作 → Agent Teams（`spawn_teammate` + 任务板 + `wait_agent` + `send_message`）；只读 N≥3 扇出 → `workflow`——容量与唤醒语义归 `mstar-host/references/dsh-agent-teams.md` 所有，各技能只链接不复述。SDD 实现/评审派发、三审 QC 席位与 Phase 2 循环均在活动通道上运行；sticky 会话在 Agent Teams 模式下映射为按名续接的持久 teammate。
- **唤醒纪律成为 `mstar-iteration` 硬规则。** dsh Agent Teams 上就绪绝不启动归属者：blocker 完成不会启动它，Lead 必须 `send_message`（或 `reassign` + 一条消息）启动下一席位，且 inactive 不是完成——记录 done 前先读 plan 行证据。Phase 2 推进在 native-workflow 路线上跟随子任务 settle 通知，不再假设 goal-round 循环。
- **dsh 委派通道改为能力判定，不再只看 `subagent`。** Engine `ToolSignal` 词表与 CLI `host.detect` token 列表在 `subagent`/`subagent_fork` 之外接受官方 Agent Teams 载体（`spawn_teammate`、`team_task_create`），`detectHost` 对其中任一 token 返回 `dsh`。检测顺序不变（cursor → opencode → omp → dsh → kimi → zcode → codex）；dsh 行只新增可接受 token，其它行判定完全不变。
- **派发门禁覆盖 Agent Teams 工具。** 独立 `TEAM_DISPATCH_TOOLS` 映射（固定名，不新增 Config 键）解析各载体的 Assignment 文本——`spawn_teammate.prompt`、`team_task_create.description`、`team_task_update.description`、`send_message.message`——并进入与 `subagent` 完全相同的门禁核心（形态守卫、一次 hard 解析、advisory/veto 词表、lease + worktree + 反递归检查）。`DEFAULT_DISPATCH_TOOLS` 仍严格为 `['subagent','subagent_fork']`。team 分支对其拥有的名字是终态：即使部署把 team 名也加进 `Config.dispatchTools`，一次调用也只产生一个决策、一条台账行。非 Assignment 的协作文本、缺失载体（仅状态的 `team_task_update`）以及非字符串/空载体一律静默放行。改名后的 team 工具在把固定名加进映射前不可达（与 `DEFAULT_DISPATCH_TOOLS` 对改名实例的既有说明相同）。
- **agent-flow 台账记录 team 派发且绝不虚假结算。** 已经产生 dispatch 行的 team 载体绝不在工具返回时结算：`spawn_teammate` 在成员创建完成时即返回，`send_message` 只代表 inbox 接受，任务板写入根本不是委派完成。成员自身的 turn 才是完成：roster 读取把面向模型的成员名解析为其子会话，经验证的 `subagent/end` 结算按映射记录结果（`completed → ok`，`aborted`/`refusal → denied`，`error`/`max-tokens → error`）。其余形态改为写入显式的 `kind: 'continuation'`、`state: 'unresolved'` 持久标记，而不是伪造的 `ok`。call 配对键现同时携带工具名与会话，因此后续未过门禁、per-message id 相撞的调用绝不可能结算 team 派发；每次 team post-execute 都消费自己的条目（状态有界），成员-子会话映射有容量上限并在淘汰时写显式标记，team 调用不再占用 call-window catalog 槽位。实验性 team 服务缺席时，team 工具完全不记录且不抛错。
- **文档**：`skills/mstar-host/references/dsh.md` 现描述各委派通道形态并修正并发段落（不再要求 `run_in_background`）；新增 `skills/mstar-host/references/dsh-agent-teams.md` 记录 team 协议（roster 命名、plan 行 ⇄ team 任务镜像、唤醒纪律、容量、创建失败处理）。
- **升级说明**：无 Config、状态或 session 格式变更；未挂载实验性 Agent Teams bundle 的安装行为与之前完全一致（team 专属路径均为可选且降级为 no-op），`subagent` 门禁/台账路径不变。未解析续接标记只是持久台账行——本次变更中面板与模型视图保持既有事件种类。无额外恢复步骤：本次变更是纯增量能力覆盖，旧会话与旧台账行保持可读。
- **dsh 获得原生可写 mstar 命令工具。** 具名可写集合——`mstar_plan_bind`、`mstar_plan_prepare`、`mstar_plan_progress`、`mstar_plan_complete`、`mstar_workflow_register`、`mstar_issue_add`、`mstar_issue_close`——注册为 dsh 工具：每个工具经程序化入口在进程内调用共享的 `@mstar-harness/commands` 实现（与 CLI 相同的准入 + 执行路径），从 `exec.agent.id` 注入调用者身份（session id 参数在准入前被剥离，身份永远不可由模型选择），并原样透出引擎拒绝 envelope。路径中无任何 shell：`executeCommand` 进程内运行，注入的 effects 均为拒绝桩，因此需要进程/仪表盘/浏览器的命令按构造拒绝。
- **成功的原生 `plan bind` 自动采纳持久执行绑定。** 两个 bind 臂都会持久化规范 binding 槽位（引用必须点名承载会话、引擎 resume 先于任何写入成功、伪造/复制/过期引用以引擎自身 code 原样拒绝），workflow 台账归因因此无需任何斜杠命令；用户的 workflow 选择与排除下限保持不变。
- **dsh 每个 agent 一个 scoped MCP 挂载。** 每个非叶 agent 获得自己的 scoped `@deepseek-ai/dsh-mcp-client` 实例，其 stdio 子进程携带 `MSTAR_HOST_SESSION_ID = agent.id`，因此每个 agent 的 MCP 工具调用都归因到它自己的 session id，subagent 永远不会继承父级 id。身份归因的代价是每个非叶 agent 一个 stdio 子进程（随并发非叶 agent 线性增长，HMR 重载时全部重启）；叶席位与未安装 MCP client 的部署零成本，后者继续使用单一共享 bundle 行。挂载基线按行自身的身份选取部署的 MStar 行——bundle 行 id，否则配置中的 MStar 服务器身份（`serverName`，或 `@mstar-harness/cli … mcp` 启动参数）——绝不仅凭 MCP client 包名选取，因为 profile 可能在其之前为另一个服务器启用另一条 `dsh-mcp-client` 行；若没有任何行可识别为 MStar 行，则使用内置行镜像，绝不采用另一个服务器的行。
- **`/mstar-execution` 斜杠命令移除——原生路径取代它。** 操作者用原生 `mstar_plan_bind` 工具绑定（成功即自动采纳），用新的 `mstar_execution_clear` 工具清除——后者不带任何参数、身份取自 `exec.agent.id`、保留用户选择，无可清除绑定时以命名错误 `no clearable execution binding` 拒绝。被移除命令的 `run` 臂本次没有原生替代：coordinator 会话改经引擎自己的 `session run` 路径启动。
- **身份锁定的 MCP 连接拒绝身份覆盖。** 以 `--identity-env` 启动的服务器（scoped per-agent 挂载）不再在工具上发布 session selector，并在准入前剥离调用方提供的 `sessionId`，因此每次调用都以 launcher 声明的连接身份运行——调用方无法再传入一个有效的外来 session id 并在该身份的权限内操作。通用未绑定连接保留文档化的 per-call `sessionId` 选择器。锁定的连接一定有已解析的身份：声明的通道若变量未设置或为空白，解析不出 session id，该连接保持通用（per-call 选择器仍是其身份通道），并在启动时输出一行指明变量名、成因与两种恢复方式，而不是锁定一个根本没有身份的连接。声明值若被引擎的 safe-session-id 规则拒绝——不是单个安全路径组件 `[A-Za-z0-9._-]+`，不是 `""`、`.`、`..` 或含 `/`、`\` 的值，或超过引擎的 `SESSION_ID_MAX_LENGTH` 上限——同样解析不出身份：连接保持未锁定并给出警告，而不是锁定一个任何身份消费调用都用不了的身份；该启动行说明这一规则，以及「改正变量，或去掉 `--identity-env` 并重新启动」的恢复方式，且不回显被拒绝的值。声明的身份在连接创建时解析一次，因此锁定既不会比它所锁的身份活得更久，也不会在连接已变为通用之后再出现。锁定连接的已发布工具元数据同样处处省略 session selector——输入 properties、`x-mstar-requirements`、渲染出的 `CLI:` 用法 token 与 caller-supplied 段——因此 agent 读到的契约绝不要求一个工具根本不发布且会静默剥离的参数；通用连接仍然发布它。
- **`MSTAR_HARNESS_DIR` 恢复路径在拒绝消息提及的每种场景下都可用。** 引擎的 harness 根解析在 linked-checkout 拒绝之前先读取非空白的 `MSTAR_HARNESS_DIR`，因此 MCP control-root 拒绝所宣告的恢复方式，在主 worktree 不可读的 linked checkout 上同样生效。
- **PR review 现定义了同一目标的 re-review。** `mstar-audit` → `references/pr-review.md` 新增 § Re-review：当目标已有上一轮报告时，该报告是**输入**而非范围。覆盖型路径（上一轮已 settled 且其 head 仍是新 head 的祖先）下，复核每条既有 accepted finding 与 `- unverified:` 项为 `fixed` / `still present` / `regressed` / `not verifiable`，随后只审增量；其它情况完整审 `base...<new-head>`，同样逐条复核旧 findings。
- **tally 描述当前状态。** `fixed` 的 finding 退出 tally，避免同一缺陷被扣两次分、也让结论有改善空间；`still present` 与 `regressed` 按**当前** merge class 判据重新分类，原 class 只作参考——如今可达数据丢失或鉴权绕过的缺陷一律 `must-fix`；新 finding 只来自受审范围（覆盖型即增量）与修复点。上一轮 `Considered & rejected` 清单顺延，没有新证据不重追已驳回的候选。
- **覆盖必须以 settled 的上一轮报告为前提。** 上一轮 `verdict: incomplete`（diff basis 不可读或席位从未打开）不能使其 hunk 视为已覆盖——仅列出其 `unscanned` 范围并不能补回未审内容——因此本轮完整审 `base...<new-head>`。任意 diff 目标没有稳定身份（`<date>-diff-<short-head-sha>` 内嵌 head），其 re-review 必须显式给出上一轮报告。
- **增量是 two-endpoint diff，重写历史不算增量。** 基准为 `git diff <prior-head>..<new-head>`，仅当上一轮 head 是新 head 的祖先时成立——此处不使用 three-dot，因为 rebase 后它会重放上一轮已判过的内容。祖先判定失败（rebase / force-push）时没有任何 hunk 可视为已覆盖：完整审 `base...<new-head>`，并在 `- notes:` 声明该回退。patch 等价配对从不能作为覆盖依据，也不存在部分覆盖捷径：`- notes:` 无法限定 verdict。
- **席位拿到的是增量包，不是 setup snapshot。** 覆盖型 re-review 由主检出把 `increment-<prior7>-<new7>.diff` 写入该目标 run 目录，并作为 `--diff-file` 传给每个席位，避免完整 `base...<new-head>` snapshot 把已审 hunk 重新摆到席位面前；完整审路径则传完整 diff。席位同时拿到 prior report 路径与分配给它的待复核 findings。setup 的 sidecar 与 snapshot 保持原职责，仅用于解析 base 与发布坐标。
- **席位与 tier 跟随受审范围**，沿用同一分级带：覆盖型按增量，完整审按完整 `base...<new-head>` diff。安全敏感增量不论大小保持 `deep`，既未被受审范围触及也无需复核的领域不派席位。
- **报告与发布。** 发布的 review 正文新增 `### Revalidated findings` 小节（首次 review 写 `none`），frontmatter 增加可选的 `supersedes:` 指向上一轮报告；同目录轮次递增为下一个 `report-r<N>.md` 修订，跨日则新建 run 目录，两者都发布新的 `COMMENT` review，绝不改写或 resolve 既有线程。已捕获 issue 的复核状态在报告中披露——重复出现则追加 occurrence，`fixed` 的关闭仍属 issue 权威的独立授权动作。
- **入口面一致。** `/amazing-pr-review` 第 1 步与 `mstar-audit` 变体表把同一目标的再次运行路由到 § Re-review，而不是重跑整个 diff。
- **PR-review 的 `incomplete` 由 run 事实决定，不再由 wall clock 决定。** 该 token 不再因 tier 预算耗尽而触发：它只在三种情况下触发——run 在综合之前被中止、必需领域席位从未打开、已解析的 diff basis 不可读——超时但覆盖完整的 run 仍视为 settled，发布由 tally 推导的结论（`ship it` / `needs fixes` / `blocked`），并在 `- notes:` 中声明超时。
- **单一权威，各处引用。** 触发清单的唯一出处是 `mstar-audit` → `references/pr-review.md` § Verdict synthesis；tier Budget 列、降级阶梯、席位监督规则与 tally override invariant 各用一句话指向它，入口面（命令 `description` 与启动正文、`docs/commands.md`、两个 README）陈述同样的三种情况。
- **载体不变。** `incomplete` 的 envelope／报告 frontmatter、显示块与 tier 预算数值均未改动；engine 常量注释与边界 fixture 现在记录「耗时不是结算事实」。
- **`tally` 入参被替换。** 自由文本的 `--incomplete-reason` 原因与 `--unscanned` 范围已移除：CLI 改为接收 run 自身的事实——必需的 `--required-domains`、`--opened-domains`（显式空值表示没有打开任何领域）与 `--diff-basis readable|unreadable`，外加可选的 `--stopped`。三个必需事实中任一被省略时会被拒绝，并与其它字段诊断一起在同一次响应中报告，绝不推断。
- **按席位计数，而非领域归属。** `--required-domains` / `--opened-domains` 按多重集处理：每个 required 条目消费一个匹配的 opened 条目，`default` tier 在同一领域中的第二个席位（普通席位加同领域 security lens 席位）不会被兄弟席位的证据满足，未被代表的席位会让 run 保持 `incomplete`。 `--help` 文案与机器可读 constraint 现在陈述同一契约：每个必需席位一条，同一领域两个席位就出现两次，两者都返回时需要两条匹配的 `--opened-domains`。
- **截断的席位范围进入 `unscanned`。** 新增可选 `--partial-scope <scope...>`（engine 事实 `partialSeatScopes`），按席位在 payload 尾部声明的截断覆盖逐项重复；这些条目在 stopped 或缺失席位的 run 中并入派生 `unscanned`（去重，排在缺失席位与不可读 basis 之后），因此「覆盖完整但存在截断」不再显示为 `unscanned: none`。三条件触发清单不变——该选项只扩展 stopped/缺失 run 的范围，绝不产生触发条件。 当 run 反而 settled 时，声明的范围以 `declaredScopes` 形式（去重，保持输入顺序）机器可读地回显——settled run 没有 `unscanned`，报告把截断记在 `- unverified:` / `- notes:` 之下，回显保证它不被丢弃；`declaredScopes` 只是供给报告 `- unverified:` / `- notes:` 的 tally 输出事实，不属于 `mstar.review/v1`，也不是报告 frontmatter 的已声明字段，因此把它复制进任一载体都超出契约（envelope 静默容忍未知键，frontmatter 解析器接受任意标量键——容忍不等于许可）；两行 settled header 保持逐字节不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.4**。

## [4.0.3] - 2026-10-18

### Harness

- **`dsh-llm-fallbacks` 固定版本由 `0.6.6` 升至 `0.6.7`**：两处手写字面量同步移动——`@mstar-harness/dsh` 开发依赖（`packages/dsh/package.json`）与 CLI 安装 spec 常量（`packages/cli/package.json` → `mstar.dshLlmFallbacks`，由 `init` / `doctor --target dsh` 读取）——lock 将该行重新解析为 `0.6.7`，并记录该版本在 registry 上的 integrity。`0.6.7` 的 peer 集合与 `0.6.6` 相同（`^0.2.1-rc.2` 的 dsh 走廊、`@deepseek-ai/cordis` `^4.0.5`、`@deepseek-ai/schemastery` `^3.18.5`、`react` `^18.2.0`），因此工作区 peer 线本就匹配；其服务面变化仅为追加式（一个 dispatch-role getter 与 role-projection 导出），mstar 均未消费——结构镜像及其 real → view 类型门禁无需改动。不会升级任何已安装宿主：在 `init --target dsh` 按新 pin 重新 add 之前，`doctor --target dsh` 会把旧行报为 `drifted`。工作区验证：`tests/peer-deps.spec.ts` 7 项通过，`fallbacks-*` 套件 53 项通过（限定 7 文件集合共 60 项、零跳过），两个类型门禁（`typecheck:src` 与 `typecheck:tests`）均干净退出。

### Changed

- **`init` 现为纯安装**：不再读取、创建或追加项目 `.gitignore`，各宿主安装路径（`.cursor/plugins/morning-star-harness`、`.codex/agents/*.toml`、`.agents/skills/<name>`、`.zcode/plugin-checkout`）保持未跟踪即可。
- 移除随之失效的 `doctor` 检查：`cursor`、`codex`、`zcode` 的项目级忽略项检查，以及 omp 侧已不可达的忽略清单。
- `mstar-harness harness scaffold` 行为不变，仍输出规范 `.gitignore` 片段；需要忽略 harness 产物时运行它或自行添加条目。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.3**。

## [4.0.2] - 2026-10-18

### Harness

- **`dsh-llm-fallbacks` 固定版本由 `0.6.5` 升至 `0.6.6`**：两处手写字面量同步移动——`@mstar-harness/dsh` 开发依赖（`packages/dsh/package.json`）与 CLI 安装 spec 常量（`packages/cli/package.json` → `mstar.dshLlmFallbacks`，由 `init` / `doctor --target dsh` 读取），lock 将该行重新解析为 `0.6.6`。`0.6.6` 要求 `^0.2.1-rc.2` 宿主，因此该 pin 只在带上这一走廊时才完整：lock 仍携带旧的传递依赖 `@deepseek-ai/dsh-client-ui-plugin-manager@0.2.0-rc.2` 副本（其下嵌套 `dsh-timeout` / `dsh-typert-protocol` / `dsh-brand` 的 `0.2.0-rc.2`），因为 `packages/dsh` 未对该包声明直接 peer。不会升级任何已安装宿主：在 `init --target dsh` 按新 pin 重新 add 之前，`doctor --target dsh` 会把旧行报为 `drifted`。工作区验证覆盖的是直接固定行与 peer/类型门禁：`tests/peer-deps.spec.ts` 7 项通过，`fallbacks-*` 套件 53 项通过，两个 `typecheck` 门禁（`typecheck:src` 与 `typecheck:tests`）均干净退出。
- `@deepseek-ai/dsh-*` peer 依赖整组升级到 `^0.2.1-rc.1`（走廊 `dsh-v0.2.0-rc.2` → `dsh-v0.2.1-rc.1`，rollup alpha.1–alpha.5：自定义插件索引、「让 Agent 创建插件」、官方组合包按需安装、实验性 Mods／DevTools／思考链翻译／worktree、密钥脱敏、Web DeepSeek 登录、`engines.dsh` 兼容优先、Slot `conversation.input.model.label`；移除已下线 `@deepseek-ai/dsh-invariants` peer，新增 `@deepseek-ai/dsh-agent-preset-registry`）。Session 格式仍为 v4。
- **dsh 插件——角色身份改由 agent preset 交付**：dsh 0.2.1 移除了 `SubagentStartRequest.persona` 与 `start`/`startContinuable` 对（`startActivation` 成为唯一启动面；`tool-subagent` 直接拒绝 `persona` 配置并指向 preset）。因此角色匹配的派发改为**选择**已部署的 agent preset（`SubagentStartRequest.agentPreset`）——`Config.rolePersonas`（角色 → persona 文本）由 `Config.rolePresets`（角色 → preset id）取代，且由部署方为每个角色声明一份完整 preset（内含 `@deepseek-ai/dsh-persona` 承载身份），因为 preset 拥有子代理的整份组合。选择受能力闸门约束（仅限支持独立选择的提供者），组合未挂载 `agentPresets` registry 时跳过并记一条 debug 日志；配置的 id 每次 apply 校验一次。
- `@mstar-harness/dsh/invariant` 伴随入口保持为文档化的 no-op：上游已移除 `invariants` 服务与 `./invariant` 约定，该入口现为可加载的 no-op，不依赖任何宿主服务。
- `@deepseek-ai/dsh-*` peer 依赖整组升级到 `^0.2.1-rc.2`（走廊 `dsh-v0.2.1-rc.1` → `dsh-v0.2.1-rc.2`：DeepSeek Search/Fetch Web Search 设置 UI；Flash-1017 临时候选标徽章包；RC 钉死）。Session 格式仍为 v4。
- **plan workflow 的交付分支改名为 `branch.work`，并新增 `branch.base`。** plan 形状此前把*交付*分支记作 `branch.source` —— 这个名字读起来是「从哪来」，而 iteration 形状里那个含义叫 `branch.base`。按 `main → worktree → main` 的字面理解注册 `main` 作为交付分支的 operator，会让 `plan complete` 永远无法通过。现在同时记录 `branch.base`（该 workflow 由哪个分支创建）。**此前注册的行继续可用**：读取解析 `branch.work ?? branch.source`，写入只写 `branch.work`，无需迁移。CLI 同步：`workflow register` / `workflow delivery-anchors` 使用 `--branch-work` / `--branch-base` / `--branch-target`，`--branch-source` 仍作为 `--branch-work` 的已弃别名被接受。
- 新增 **`mstar workflow delivery-anchors`**：在 workflow CAS token 之下，受守卫、可重复地修正 workflow 已登记的投递锚点（`branch.work` / `branch.target`，以及 `branch.base`）。三个锚点 flag 各自可选（未提供的保留已登记值），`--reason` 必填并进入该操作的意图指纹；写入**合并**进已存 `branch` 对象，因此未被点名的成员（例如 iteration workflow 的 `base` / `integration`）会被保留。这补上了「锚点登记错误即导致 plan 永远无法完成、且没有任何受支持修复路径」的缺口。
- `mstar workflow register` 现在会在 `development` 注册的 `--branch-work` 与 `--branch-target` 取值相同时给出**非阻断提示**（ok envelope 的 `data.warnings`）；各分支锚点的选项帮助也说明了其含义。
- **拒绝信息现在说明原因与恢复路径**（此前止于通用文案）：`plan complete` 的投递锚点不匹配会列出两个分支值，并由 envelope 的 `recovery` 给出修复路径；`store execution export` 的 control-root 拒绝会说明解析到的目标与被准入的调用方式；`plan progress` 的恢复文案不再把 payload 误述为裸状态。
- **`mstar lint --type plan` 不再误报 plan 自身的 YAML frontmatter**：跳过前导 `---` 块，因此 `status: Todo` 不再被判为占位符，正文中的占位符仍照常报告。
- **`mstar schema --command plan.progress` 现在发布 `PlanProgress` payload 形状**（`status` / `summary` / `evidence_paths` / 可选 `track_branches`），不再是开放对象。
- **交付锚点必须属于被寻址生命周期的类型。** `mstar workflow delivery-anchors` 现在会拒绝被寻址 workflow 自身类型不携带的成员：iteration（其锚点为 `branch.base` / `branch.integration` / `branch.target`）会拒绝 `--branch-work`，拒绝信息给出类型、被拒绝的成员以及该类型允许的成员，一次重试即可改正。该类型确实携带的成员依旧照常可修，`branch.integration` 对两种类型仍不可写。
- **迭代 Phase 1 调研与 Phase 3 收口改为从项目 store 读取 roadmap 与 milestone**（`mstar roadmap show --project <id>`、`mstar milestone list --project <id>`、`mstar milestone status`），不再从 legacy `roadmap.md` Markdown 推导路线范围。项目缺少 roadmap 或 milestone 记录时明确记录为已知 absence；项目文件、README 索引行与 catalog 路径仅作历史/transport，绝不作为读取回退。迭代 compass 的 `## Milestones` 表明确为迭代交付节点，区别于 store 的 `project_milestones`，两者互不替代。
- **`mstar-engine-legacy` 现为 inbound-only 归档，由 load-order lint 强制。** `lintLoadOrder` 按精确名豁免其 core-first（与 standalone `mstar-coding-behavior` 同列），并新增 `roles.loadorder.legacy.archive.reference` 违规：归档文本一旦点名已发布 corpus 中的其它 `mstar-*` topic 即失败。候选名单取自被 lint 的 corpus key，因此关于 `mstar` CLI、`mstar-*` 通配与 `@mstar-harness/engine` 包名的历史散文不构成引用。归档的交叉引用改写为中性描述（"the runtime dispatch rules" / "the current field reference" / "the host references"），字段、安全与 QC 座次事实逐条保留；运行时 core 的加载契约已列出该豁免与 inbound-only 规则。
- **PR review 现在可以报告 `incomplete`，而不必失败或谎称通过**（issue #503 提出）。`PR_VERDICTS` 增加这个中性的第四个 token，`computePrTally` 接受可选的 `incomplete: { reason, unscanned }`：提供后 `verdict` 变为 `incomplete`，而 `scorePct`、`band` 与四个计数保持由计数推导的值，聊天头部变为四行 —— `incomplete · <score>% (<band>, partial)` + 不变的 tally 行 + `cause: <reason>` + `unscanned: <csv|none>`。它既不是通过也不是失败，且**永不**授权合并；未声明时，既有运行保持逐字节不变（verdict、分数、band 与两行头部）。
- **两个已发布表面都强制该声明。** `mstar.review/v1` envelope 仅在 `verdict` 为 `incomplete` 时要求 `incomplete`，并在其他 verdict 上拒绝它（`review.missing-incomplete` / `review.incomplete-malformed` / `review.incomplete-unexpected`，且 `tally.verdict` 仍须等于顶层 verdict）；Markdown 报告在该 verdict 下要求 `incomplete_reason` + `unscanned` frontmatter 组合、其他 verdict 下拒绝（`prreview.report.missing-incomplete_reason` / `invalid-incomplete-reason` / `missing-unscanned` / `invalid-unscanned` / `incomplete-unexpected`），并仅对该 token 跳过 tally 不一致检查，`score_pct` 重算仍照常执行。`mstar pr-review tally` 新增 `--incomplete-reason <text> --unscanned <csv>`（须成对提供），并一次性拒绝全部非法 tally 字段 —— findings payload（文件缺失、无法解析、非数组、`mergeClass` 非法或缺失）、这两个 flag 与三个 count flag；单独的 `--unscanned none`（大小写不敏感）声明 engine 的空 scope，而不再被当作字面条目 `none`；`mstar schema` 发布新的可选 envelope 字段，且畸形 fact 现与生产端共用同一条单行规则（cause 或 unscanned 条目含 CR/LF 即被拒绝）。
- 更新 `mstar-audit` 的 pr-review 参考 —— verdict 列表、唯一的 `incomplete` 触发清单与 settled/declared 规则（**settled** run 指无中断完成、必需领域全部打开且已解析的 diff basis 可读且完整（模式产生快照时即 pinned snapshot，否则为已解析的 `--diff` / `--working-tree` 输入），因此已取消或超时的 run 即使这些资源已打开也永不 settled；时间预算与 Stage 3 改为指向它）、partial 展示、envelope/报告承载字段、override 不变式，以及一行明确标注的 override 示例 —— 同时各入口表面（`commands/amazing-pr-review.md`、`docs/commands.md`、`README.md`、`README_CN.md`）列出全部四个 token 与该规则（沿用同一 settled 限定语）。锁定的扣分表、band 与既有展示契约保持不变。
- 精简 README **Install** 节为各宿主的 CLI + 原生两条安装命令；`init` / scope / `doctor` / 二进制别名等细节只保留在 `INSTALL.md`（双语对应修改同步落地）。
- 评审产出迁入专用 **`{REVIEW_DIR}`** 目录树（默认 `{HARNESS_DIR}/reviews/`，受 `.mstarc` `review_dir` 控制），run 目录名固定：`<date>-codebase-<level>-<round>`、`<date>-pr<N>`、`<date>-branch-<slug>`、`<date>-diff-<short-sha>`；导出 `reviewRunDirName` / `resolveReviewRunDir` / `resolveReviewDir`，`harness scaffold` 创建 `reviews/`。
- **代码库审计产出 review report 而非 plan**：`scaffoldAuditReport` 写入 `<reviewsDir>/<date>-codebase-<level>-<round>/README.md`（findings 门禁不变；README 去掉 plan 执行顺序块）。`mstar audit scaffold` 新增 `--level` / `--round` / `--reviews-dir` / `--dir`，并**移除** `mstar audit` 家族的 `promote` 动词（连同 `scaffoldAuditPlan`、plan Status block 校验与 plan 列表辅助函数）。审计 seam 现扫描 `{REVIEW_DIR}` 下的 markdown，且只保留凭据扫描这一项校验。
- **PR review 报告与证据迁至 `{REVIEW_DIR}/<date>-pr<N>/`**：`prReviewReportPath` 选项由 `reportsDir` 改为 `reviewsDir`；`mstar pr-review report-path` 增加可选 `--reviews-dir`，默认取解析后的 `{REVIEW_DIR}`；dsh `mstar-pr-seats` 的 `reportsDir` 参数即同一 review run 目录。
- 同步更新审计/评审技能、斜杠命令、`docs/commands.md` 与 `docs/runtime-reference.md`、以及 plan 生命周期参考：评审面不再产出 plan 文件、不存在 promotion producer、不再引用 `plan-quality-bar`。
- `mstar path resolve` 同时输出 `reviewDir`；约定技能记录：声明在 `{HARNESS_DIR}` 之外的目录键（如 `review_dir=process/reviews`）不在 canonical ignore 片段的覆盖范围内。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.2**。

## [4.0.1] - 2026-10-16

### Fixed

- **发布的 CLI 重新以 Node 作为入口运行时。** `dist/mstar-harness.js` 之前带的 shebang 指向本仓库的开发运行时，因此每次直接运行 `mstar-harness` 或 `npx @mstar-harness/cli` 都跑在 PATH 上碰巧存在的那个运行时上——即使在已有受支持 Node 的机器上，即使包运行器本就用本机 Node 安装。现在 bin 带 Node shebang（`#!/usr/bin/env node`），且 `@mstar-harness/cli` 只声明一个运行时要求（`node >=24.18.0`）。
- **面向用户的运行时文本只提一个运行时。** `store.runtime-unsupported` 的拒绝、`status validate` 的 recovery、`doctor` 的运行时下限提示，都只指明 Node 下限（`>=24.18.0`，原生 `node:sqlite`）与实际执行该入口的运行时，不再把第二个运行时写成要求。store 的 recovery 也不再拿"修正操作者输入"这类通用文本回应运行时拒绝，而是列出全部 store verb **各自必需的选项**（`store init`、`store backup --out <path>`、`store migrate --manifest <path> --apply`、`store activate --manifest <path> --attestation <absolute-json>`、`store retire --manifest <path>`、`store upgrade --operator <name> --harness <control-root>`），并要求带上相同选项重跑实际调用的那个，而不是被改指 `store upgrade`。SDD 证据记录真正执行 supervisor 的运行时，因此从源码运行的捕获能识别自己的运行器，而不会把该运行器模拟的 Node 版本当成入口运行时。
- **文档随入口对齐。** `INSTALL.md`（前置要求、CLI 安装、MCP 启动、doctor 说明）、`README.md`/`README_CN.md` 与 `docs/runtime-reference.md` 只把 Node 下限写成启动要求；从 checkout 的步骤改为指向拥有这些开发工具链命令的维护者文档，不再直接写出命令。宿主插件 README 把运行时下限归因于加载它的宿主。
- **doctor 改为探测其启动真正会用的 `node`。** 每个宿主 MCP 配置都以 `npx` 启动，而 `npx` 用 PATH 上的 `node` 执行 CLI——doctor 现在探测该可执行文件自身的版本，而不再报告 doctor 进程碰巧暴露的版本（从源码运行时那是该运行器模拟出的 Node 版本，并非本机 Node 安装）。探测失败时，该目标以 **unverified** 的 Node 下限报为 mismatch，而不是把无法启动的配置报成 aligned。
- **`status validate` 的运行时 recovery 不再给出无效重试建议。** 它指明入口的 Node 下限，并说明"不改变执行运行时的重试会复现该拒绝"，让处于不支持运行时的操作者去换运行时，而不是重跑同一条命令。
- 两条都补了回归：低于下限的 CLI 用例断言 store recovery 指出被调用的 verb（upgrade 带其选项、`store init` 作为自身命令），且 `status validate` 的 recovery 含"未改变则复现"这一事实；doctor 套件断言未探测到的启动运行时为 mismatch；SDD 证据套件断言记录的工具指纹标明真正执行捕获的运行时。
- **对未变更的 legacy 源重复执行 `store upgrade` 重新成为普通成功。** 执行导入器此前唯一的 replay 路径是按调用方 operation id 匹配，而 CLI 每次调用都新生成 `randomUUID()` 且从不回传，因此对已导入过的树再次升级必然落入 native-id 冲突拒绝，并要求为每个已导入 id 传 `--ack-skip-workflow`。现在导入器还会读取 store **自己留存的导入收据**：每次已提交的导入本就会写一行 `store_operations`，其 `result_json` 携带本次消费的 `sourceDigest` 与已提交的 `importedIds`，而该表从不被裁剪。**与本次完全相同源字节**的收据已列出的冲突 id 即 **proven replay**——该次运行不导入任何行、不需要任何确认，并在 `dispositions` 中逐个说明该 id 已由 native authority 从这些确切字节的导入中持有。这正是本次变更确立的来源政策：只有当留存来源证明同一来源时，同 ID 匹配才算 replay。
- **未证明的冲突行为不变。** 仅仅是 id 相同的不相关 workflow，或记录导入之后字节已变化（`sourceDigest` 不同）的 legacy 源，仍然拒绝 `execution.migration-conflict` 并指明 `--ack-skip-workflow <该 id>`，其未匹配确认的用法错误（exit 2）也保持不变。候选收据在 JS 中做形状校验（`sourceDigest` 字符串等于当前 digest + `importedIds` 字符串数组），而不是因为 JSON 恰好提到该 digest 就采信；查询也绝不按调用方 operation id 索引。守卫顺序保持不变：未匹配确认 → 不安全源拒绝 → 冲突处理。
- **replay 现在还必须证明“塑造行内容的输入”，而不只是字节。** `sourceDigest` 只覆盖本次读取的 legacy 字节，而 `--delivery` 声明与 `--ack-skip-compass` 确认会在不改动这些字节的前提下改变转换产物——因此此前对未变更字节的重复执行可能接受一份**不同**的声明并静默丢弃它，native 行仍保持此前那次导入留下的状态。收据因此额外记录一个 `inputDigest`，覆盖规范化后的声明（按 lift id 排序、固定键序）与 compass 确认（排序）。**两者都不携带**的运行仍仅凭字节证明即可 replay，故此字段出现之前写入的收据继续有效；**携带任一者**的运行则要求收据记录相同的 `inputDigest`，否则该 id 仍是未证明冲突。该拒绝现在只陈述证据支持的内容——留存收据并不能证明此前的导入消费了本次输入，因此本次运行不把该 id 当作已证明的 replay，并保持 native 行不变——并同时在既有 `--ack-skip-workflow <id>` 恢复路径旁给出。不新增拒绝码、表、迁移或 flag。
- **`MinimalImportResult.verdict` 拓宽为 `"upgraded" | "nothing-to-import"`**（增量），与 DSH 导入器既有的词汇一致：提交了行的运行仍报 `upgraded` 及其 `imported` 计数，而未提交任何行但证明至少一次 replay 的运行则报告当前已是最新状态。`docs/commands.md` § Store CLI upgrade and recovery 描述了 proven-replay 结果，并为未证明的冲突保留 `--ack-skip-workflow`。

### Harness

- **`@mstar-harness/commands` 现为严格内部包。** 它标记为 `private`，作为 workspace `devDependency` 消费并内联进 CLI bundle，因此 Release workflow 不再发布它（该发布步骤永远无法成功：该包从未存在于 npm，且 OIDC 可信发布无法创建新包）。
- **根 manifest 完全不再引用 commands。** 它已从 `dependencies` 和 `devDependencies` 中一并删除——根包即 git 安装入口（`omp plugin install github:btspoony/mstar-harness`、`bun add github:…`），而 `workspace:` 协议在工作区之外无法解析，会安装 devDependencies 的 git 安装将因此失败。workspace 内各包仍直接 link commands，`release:prepare` 仍让它的版本与发布同步。
- **已在 registry 上的版本，其发布步骤会被报告为跳过而非失败。** 发布前检查把每个可发布包分类为 `publish` 或 `skip`（已在 registry 上），并在任何 registry 状态未知时拒绝，因此每个发布步骤要么发布、要么明确说明该版本已存在。它只检查 manifest 可发布性与 registry 状态——无法验证 npm 可信发布者/OIDC 授权，那只能由真实发布尝试证明。CI 还会断言 workflow 的发布集合与非 private 的 workspace 包一致。
- `init` 不再把失败的宿主安装当作成功：link / install / build 任一步被拒都会以非零退出结束，并给出原因与恢复路径。
- omp 安装对已存在的插件树改为确定性处理（先经支持的路径移除陈旧条目再 link，并校验实际安装版本），也不再向会忽略它的 install 路径传 scope。
- omp coordinator 工具的 session 参数改用双参 `record` 形式，使工具 schema 在已验证的各宿主 shim 下都能构造成功。
- dsh 的版本不兼容拒绝现在会给出运行时、插件 spec 与 dsh 自身的 `allow-version` 恢复命令，而不只是转发拒绝信息。
- 版本值一律在运行时从 `package.json` 读取；Bun 版本门禁与版本比较测试已删除。
- 当已发布的最新版比正在运行的版本更新时，`init` 会把该最新版 `@mstar-harness/cli` 全局装上，并在版本不同时打印两者：否则 `npx` 的缓存解析可能让较旧的 CLI 运行，而 `init` 的每一步（包括全局安装）都会跟随那个旧版本。registry 探测有超时上限、`--dry-run` 下跳过、离线时静默，因此既不会阻塞也不会让 init 失败。
- README 的 **Install** 章节改为按宿主的列表：每个宿主把 `init` 命令与原生命令分行给出，`init` 被阻塞时不再卡住 onboarding。同时在 `INSTALL.md` 补齐原先缺失的原生路径（OpenCode 的 `opencode.json` 槽位、Cursor 插件 checkout、Codex marketplace 注册）。
- **Release workflow 不再有手动入口。** `workflow_dispatch` 及其 `commit` 输入已移除：发布任务持有 `id-token: write` + `contents: write`，而手动派发会选定一个 ref，仓库写入者可先修改该 ref 上的 workflow 副本再运行，因此发布路径现在只能经已合并的 `release vX.Y.Z` PR 到达。已在 registry 上的版本仍被报告为跳过；发布过程中部分包已发布而失败的 release，恢复方式是准备下一个 patch 版本，由新版本发布其余包。
- **release 预检套件不再钉死发布版本。** `scripts/release-preflight.test.ts` 断言真实 workspace manifest 携带字面量 `"4.0.0"`，于是 `release:prepare` 把所有 manifest bump 到下一个版本后，release 分支上 CI 必红（`lint-scripts-hooks` → `Test scripts`），而 `main` 保持全绿——这是一个普通 PR 无法暴露的、会阻塞发布的失败。期望版本改为从根 manifest（发布版本自身的来源）读取，断言仍能捕获 bump 时有 publishable 包被遗漏。
- **`AGENTS.md` 现在写明这条被违反的规则：** 测试须从权威来源派生易变仓库事实（发布版本、包/角色/skill 清单或数量、检出路径），字面量只能作为不与现实比较的合成 fixture 输入。

### Added

- **PR review 席位 prompt 现在带上强度与共享时间预算。** `mstar pr-review seat-prompt` 在每个席位的 `## Budget` 块开头给出已解析 tier、**整场 review** 的墙钟软上限（`PR_REVIEW_TIER_BUDGETS[tier].wallClockMinutes`），并在提供时给出派发时刻这只共享时钟的剩余分钟（`--remaining-minutes <n>`，负值渲染为已超出分钟数）。席位不再各自获得一份新额度；软上限条目约定到点返回部分结果并在 payload 尾部声明截断，而不是硬停。
- **席位运行期间的监督。** 新增 engine 常量 `PR_REVIEW_NUDGE_CADENCE`（`normalSeconds` / `overrunSeconds`），由 `mstar pr-review budget` 与 tier 表一并打印，为主 agent 提供统一节奏向仍在运行的席位催办剩余预算——共享上限过后切换到更快节奏。措辞（派发、催办、返回即停、超时不等于硬停，以及席位无法中途投递消息的 host 差异——dsh 的 `mstar-pr-seats` 脚本现在要求显式 `budgetLine`，缺失即拒绝并给出恢复文本）位于 `mstar-audit` `references/pr-review.md` 的 **§ Seat supervision (progress nudges)**；`commands/amazing-pr-review.md` 在 Execute 步骤中要求执行该循环。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.1**。

## [4.0.0] - 2026-10-15

### Fix

- **终态采纳为其终结的 header 写入全新的生命周期时间戳。** 当 `adoptTerminalWorkflow` 结算一个从未关闭的未注册 header 时，采纳时刻现同时成为 `ended_at` 与快照自身的 `updated_at`，而不再复用导入的非终态快照可能仍携带的 `ended_at`、也不再让 `updated_at` 停留在导入时刻。投影与审计不再读到早于后续已记录活动的结束时间。已处于终态的 header 仍逐字节保持其记录的 `status`、`ended_at` 与 `updated_at`。
- 从共享角色 agent 壳中移除 OpenCode 风格的 `tools:` 映射（`write`/`edit`/`bash: true`）：omp 将 agent 的 `tools` 解析为工具名列表，映射形态在 omp 上无效并导致当前 omp 加载 agents 失败。`mode:` 与 `permission:` 未变，因此没有任何宿主丧失席位限制，各宿主回退到自身默认工具面。
- **影子 pack 身份确定性**：来源排序现在使用不受 locale 影响的 code-unit 比较，因此相同的冻结输入无论 locale 行为如何都会生成相同的 `packId`。
- **统一 residual severity 词汇**：文档与引擎使用同一词汇 `critical`、`high`、`medium`、`low` 和 `nit`；枚举外的值会被拒绝，并列出可接受值。
- **唯一 severity 词汇：`critical | high | medium | low | nit`。** 错误的 `info` 已渗入 residual/issue 的 severity 轴 —— 引擎 SSOT、residual 校验、CLI payload 与汇总计数、dsh view/schema，以及 `mstar-artifacts` 参考文档 —— 现在每个 severity 站点重新使用 `nit`，`info` 作为枚举外取值被拒绝。
- **已存储的 severity 由新增 schema 迁移转换**，而非手工改数据：该迁移重建 `issues` 表并使用 `nit` CHECK，在拷贝时将已存的 `info` 改写为 `nit`，保留全部行。更早的迁移语句与 `warning → low` 的 legacy 读取归一化保持不变。

### Harness

- 加固 **opencode-v2 写门**的符号链接别名防护：落点解析器现在沿链接链解析真实落点（8 跳上限，环形/越界以 `write.symlink-resolution-refused` fail-close 拒绝），堵住可经外部别名写入 harness 权威文件（`store.db-wal`）的悬空链接绕过 (#438)。
- 加固 **ZCode git-guard 钩子**的强推检测：对 push argv 做角色分类（选项白名单来自 `git push -h`、值选项消费、首个位置参数为仓库），拒绝 `+refspec` 强推，未知选项形式 fail-close 并指名 token——堵住 `+main:main` 与 `--repo=origin +main:main` 两处绕过 (#439)。
- MCP 与 CLI 的 **spawn 助手可在子进程提前退出时存活**：`child.stdin` 流错误（EPIPE）由助手接管，不再以未处理异常击穿整个进程 (#441)。
- **根 `hooks/` 纳入 CI 覆盖**：CI 运行守卫行为测试与 `node --check`；`hooks/session-context.mjs` 在引擎不可解析时 fail-soft 降级（stderr 诊断 + 不可用权威上下文）而非崩溃 (#445，#446 部分)。
- **status 写锁拒绝信息可诊断**陈旧锁状态（持有者存活 / 确认已死附验证后的移除步骤 / pid 文件缺失），替代裸手改提示；自动接管仍待原子原语后启用 (#447 部分)。
- 精简清理：移除不可达的 CLI target 交互提示与 `@inquirer/prompts` 依赖，删除死导出 `homeRelativeSourcePath`，统一 judgment shadow 的 digest 助手，修正过时的发布脚本注释 (#453 部分)。
- **omp 门钩子现在 fail-close**：门内未预期错误返回显式 deny 信封（门名 + 错误摘要）而非被宿主解读为放行的 `undefined`；deny 信封构造失败则重新抛出 (#443)。
- **dsh `workflow-policy` 获得直接决策测试**：允许清单规范化/边界、各模式行为、未知名称处理、ask 缓存命中/未命中与键规范化、未覆盖计划优先级，附变异咬合证明 (#444)。
- **codex agent 安装器限制备份保留**：每个目标仅保留最新 3 个（按 mtime 排序、尽力而为的清理不会导致安装失败）(#448，部分——engine 回执/台账保留仍开放)。
- **projection 读路径在无变化时跳过重写**：代次指纹未变且已发布行完好时不产生 SQL 写；输入变化时渲染字节等同的旧版输出；已发布行被删/损坏时重建 (#449)。
- **回环 dashboard 现要求每次启动的随机令牌**：CLI 启动时打印带令牌的 URL，有效令牌设置 HttpOnly SameSite=Strict cookie 供页内请求使用，缺失/错误令牌返回无状态泄露的 403；Host/Origin 校验保持不变 (#450)。
- **安装器现在拒绝破坏用户文件**：符号链接/非常规配置目标会被拒绝并给出恢复指引而非静默替换；不完整的 `~/.mstar/harness` 克隆可自愈（保留为 `.broken-<timestamp>` 并重试一次克隆）而非永久阻塞后续安装；成对的 ZCode marketplace 写入失败时恢复两个文件的先前内容 (#452)。
- **发布的命令 schema 如实陈述引擎强制约束**：issue closure 载荷按生效 disposition 发布 `requiredWhen` 分支（`anyOf` 派生自引擎 `ClosureEvidence` 注册表，含 disposition 覆盖），`plan.complete` 发布并校验其声明的完成证据结构——按发布 schema 组装调用的客户端不再撞上不可见的拒绝 (#451)。
- **issue 动作词汇单源化**：engine 导出 `ISSUE_ACTIONS`/`ISSUE_ACTION_NAMES`（每个动作的 payload、read、CAS 与 closure disposition 事实）；CLI 的动词表改为从其派生，替代四份手工清单——漂移现为编译错误，发布 id 由一致性测试钉住。令牌集与行为不变 (#453 余量)。
- **移除了死命令 `judgment review-advice`**（注册、命令族、CLI 适配器/测试、文档、技能路由全链路）。它从未可能成功——唯一的生产调用传了 null evaluator channel，而运行时在读任何输入前就拒绝 null。`packages/judgment` 的影子评估路径不受影响；沙箱校准 worker（scripts/evaluate.ts）已从被删的 CLI spawn 迁移：现导入构建好的 judgment API bundle 并经 connectEvaluatorChannel 提交，沙箱/supervisor 流程不变 (#440)。
- **`hooks/session-context.mjs` 现为打包产物**：源码移至 `hooks/src/session-context.ts`，经 ZCode hooks builder 构建（内联 engine），SessionStart 钩子可在无 `node_modules` 时独立运行；fail-soft 不可用权威诊断保留并有裸拷贝冒烟测试覆盖 (#446)。
- **门路径解析在 engine 单源化**（`host-gate-paths.ts`）并由全部五个执行点采用（opencode v1、opencode-v2、omp、dsh、ZCode 写门）：符号链接链被解析到真实落点并带 8 跳 fail-close 上限——v1/omp/dsh/ZCode 从一跳解析升级，关闭批次 1 在 opencode-v2 修复过的别名绕过类。各宿主保留自己的拒绝信封 (#442)。
- 新增 `/amazing-test-audit` 入口（含 Codex/dsh 项目级命令安装）与 `mstar-audit` 测试套件深度方法 `references/test-audit.md` —— 价值门槛、撰写门禁、junk 模式扫描、保留门槛、逐候选证据字段、发现泳道，以及整子系统 campaign（逐测试 R/F/C/D 台账）；并接入 SKILL.md 变体分发、playbook § 4 与 full-audit 范围变体。
- 新增四个规范 audit 命令定义，保留有界 scaffold/promote 写入效果及现有 secret、supply-chain 扫描器。
- 将 audit CLI 身份接入共享命令定义，并新增基于真实夹具的家族行为覆盖。
- **测试编写审计检查：**代码库、测试套件及 PR 审查现在须报告偶然性、源码形状、接线或环境常量断言，并给出“删除，或替换为产品行为断言”的结论。实现与审查契约同步纳入 PR #280 的四个反例，同时保留产品行为断言与修复前先失败的回归防线；被拒绝的断言不得改名或重新固定期望值。
- **PR 审查分数改为递减扣分制并引入分数档位。** `computePrTally` 按类内逐条发现递减扣分——must-fix 首条 45、此后每条 15；should-fix `max(12 − 3·(n−1), 2)` → 12,9,6,3,2,2…；nit 首条 2、此后每条 1（类上限 8）；unverified 每条 5（类上限 15）——`score_pct` 下限为 0，并为结果标注**分数档位**：`mergeable` ≥ 90 · `good` 80–89 · `pass` 60–79 · `fail` < 60。verdict 推导不变（按计数、三个 token），分数与档位永不覆盖 verdict。engine 新增导出 `PrScoreBand` / `PR_SCORE_BANDS` / `scoreBand()`；`PrTallyResult` 新增 `band`。
- chat 显示首行现为 `{verdict} · {score_pct}% ({band})`，GitHub 报告结论标题现为 `· Score <score_pct>% (<band>)`——该推导值标注为 **Score**（每条发现证据字段中的 `- **Confidence**:` 属另一概念，保持不变）。
- `mstar pr-review validate-report` 依据同一套锁定扣分表重算 `score_pct`（不存在第二套公式）；`mstar.review/v1` 信封接受可选的 `tally.band`——缺省仍合法，存在时必须是合法档位 token。信封 payload schema/帮助文本现已列出这些档位 token，且 `MstarReviewV1.tally` 采用 band 可选的 envelope tally 形状（`MstarReviewTally`），使缺少 band 的历史信封仍可通过类型检查。
- 更新 `mstar-audit/references/pr-review.md`（扣分表、档位定义、worked-example 校验表、显示契约）、`commands/amazing-pr-review.md` 与 `docs/commands.md`。
- 将 CI `test-cli` 任务 —— 在 run 37018503961 实测 **594s**、次慢任务 249s —— 拆为四个独立并行任务，使 CI 墙钟等于最慢分片而非总和：`test-cli-coordination`（`test/plan-coordination.test.ts`，163.6s）、`test-cli-ops`（次重的 8 个文件，合计约 190.4s）、`test-cli-web`（`web/` view-model 批次），以及 `test-cli-suite`（动态余量）。
- 余量分片在运行时自行计算文件清单 —— 在包根递归 `find`，匹配 `bun test` 的四类文档化文件名（`*.test.*`、`*_test.*`、`*.spec.*`、`*_spec.*`，任意扩展名），并剪除 `node_modules`/`dist`/`.git` 与 `web`，再排除 9 个显式路径 —— 新加入的测试文件会自动归入该分片，无需分片清单登记表，也无需守护脚本。发现过程为失败即停：余量为空时会命中显式守卫，以退出码 1 终止并打印自解释错误，绝不退化为裸 `bun test` 而把其他分片静默重跑一遍；`web/` 批次采用同样的发现方式，为空时打印提示并以通过结束。
- 各分片原样保留原任务的 setup 链，并显式构建 CLI（`bun run cli:build`，等价于旧命令 `bun run --cwd packages/cli test` 自行执行的包 `build` 脚本），已在 workflow 头部注释中说明。
- 将 CLI 测试分片从 4 个 job 拆为 6 个（`test-cli-ops` → `test-cli-ops-a` + `test-cli-ops-b`；`test-cli-suite` → `test-cli-suite-a` + `test-cli-suite-b`，动态剩余按 `LC_ALL=C` 排序后的奇偶行对半分配），在两个分片漂移到 5 分钟以上后将 CI 墙钟时间压回约 3 分钟；全量覆盖与空集 fail-closed 守卫语义不变。
- 按**命令属主组织 CLI 子进程测试**，退役历史 `slice4-cli.test.ts` 容器，同时保留全部分组、参数行、断言和夹具内容。迁入分组复用 CLI spawn harness 与包内断言/内容支持模块；既有 skill、lease、worktree 覆盖与各自独立的 sibling 分组并存。
- 提高 `CLI init --target dsh` 适配器用例的超时：每个用例都会 spawn `bun run src/index.ts`（冷启动 TypeScript + 适配器自身的子进程工作），默认 5s 预算与 CI runner 的实际开销过于接近，单次启动偏慢即导致套件失败。
- 从 `packages/engine/test/coordination.test.ts` 移除重新引入的重复 `binding` 测试组（420 行字节级相同副本）；八个 binding 契约继续由 `packages/engine/test/coordination-bind.test.ts` 独家持有，生产 coordination 代码与共享 fixtures 均不变。
- **隔离 actor-only CLI 回归：** 将 close、triage、supersede 和 link 分别放入独立的 active-store 夹具，避免多条独立子进程工作流共用一个测试的超时预算；保留全部状态断言及默认超时，不改变 CLI 行为。
- **完成三类 lint 积压整改**，覆盖约 480 个位置：Rule #341 拒绝恢复、帮助可达性，以及冻结不变量 hash-gate 结构。
- **使门禁真正生效：** refusal-quality 与 help-reachability 现以空 allowlist 通过；hash-gates CI 步骤现会阻断违规。hash-gates 将 3 个已授权门禁和 11 个允许重放的位置与违规项分别报告。
- **明确标记语义：** `// reachability: manual — <reason>` 仅在理由非空时标记该单一位置的人工恢复；`// hash-gate: authorized — <reason>` 仅在理由非空时授权相邻的不变量门禁。标记只分类其自身位置，不会屏蔽相邻位置的发现。
- 跟踪内容未加入任何机器本地 store 标识符。
- 新增**过度设计 lint 家族**在 CI 强制执行 #341/#365 冻结契约：`lint:refusal-quality`（结构化拒绝通道的 cause/recovery 存在性）与 `lint:help-reachability`（恢复文本必须指向可达动词/旗标），并入已接线的 `lint:hash-gates`（`continue-on-error`，待既有 main 违规分诊后翻阻断）；有界豁免清单均以真实跟踪 issue 为凭。
- 新增 **QC 判例透镜**（`overdesign-judge.md`，engine/commands diff 必读）：承载 AST 无法判定的规则——门限对运行模型的必要性、门限与契约一致性、自写记录重验、协议尺度——设计为 advisory，判例席自身不得成为新的过度门禁。
- 新增**已知答案回测套件**，证明该家族能抓住 #340/#341 的历史实例类，未覆盖类如实标注并转入判例审查。
- **Agent 优先的 CLI 可操作性（#393）：** `--help`、`schema` 与准入校验统一由共享注册契约派生（运行时 `tools/list` 实测 118 个命令）；缺失输入以单次聚合拒绝呈现全部缺失字段（path/code/expected/received）、最小必填集、安全默认、条件/备选事实、`helpRoute` 与 `recovery`，CLI 与 MCP 一致。
- **错误保真（本计划触及的族：session、milestone、pr-review、audit、dashboard、status、workflow）：** 本计划触及的拒绝路径上引擎创作的 `code`/`message`/`details` 原样透传。畸形 attestation/proof/evidence/policy 的解析原因经过消毒：真实解析器语法与解析器上报位置保留，提交的操作数与秘密形状内容被隐藏——以真实 Bun 1.4.0 与 Node 24 畸形输入按运行时分别验证，非普遍声明。schema 不兼容拒绝以三个独立机器事实报告最高已应用 schema、支持上限与首个未知 migration。
- **公共操作：** `workflow-note.append`/`workflow-note.coverage` 以 CLI 与 MCP 进入规范注册表；环境 `MSTAR_HOST_SESSION_ID` 或 launcher-minted 身份可在不带 `--session-id` 时满足调用者上下文要求（built bundle 实测），显式选择器优先级保留，无身份/畸形选择器拒绝且不写入。`issue.*` 变更发布数字版本 CAS、拒绝空白 replay id、并在回执返回生成 id。`workflow.evidence` 发布按交付类型的文件内容契约，保留记录时可修订与关闭时冻结。
- **终态恢复与 native coordinator：** `workflow.adopt-terminal` 通过可选操作者证明结算未登记的 ACTIVE 会话，要求目标完备并按操作保留文件恢复指引（保留 POSIX 错误码）；只读 store 打开可跨越 Bun writer 关闭窗口收敛（有界重试，持久损坏仍拒绝）。注册的 `mstar_coordinator` 契约以宿主派生身份绑定/恢复 ACTIVE schema-9 权威，聚合拒绝并携带真实 loadedEntry 溯源——仅在 SDK 18.3 adapter 路由上取证；不替换运行中宿主的缓存注册，其指引不再承诺 reload 式替换。
- 命令准入现在返回**分组结构化诊断**：每条 schema 违规都在 `details.diagnostics` 中携带安全字段路径、稳定 issue code、消息与数组索引，一次调用即可报告全部缺失或畸形字段，而非仅拼接消息。
- **CLI 解析错误指名字段**：缺失参数与选项值在可确定时标明输入字段与叶子帮助路由（`mstar <path> --help`）；未知旗标保留诚实的解析诊断，不猜测字段。usage 响应保持 `usage`/exit 2，与引擎拒绝相区分。
- Plan 写入在已获取身份的 workflow coordinator 下使用明确 plan 地址。稀疏 own-context 推导保留实际 scope、身份、token 与状态冲突的结构化诊断。停止身份恢复仅点名 workflow coordinator 与真实停止见证，不再逐行替换。
- schema 拒绝的 usage 消息构造现在**有界**：当被拒输入产生超过 20 条 issue 时，首行消息携带前 20 条原因加明确的 `…and N more issues` 指针，`details.diagnostics` 保留全部诊断（不设上限，沿用已有的 secret-shape 脱敏）。`rejected` 摘要字段只报告首条 cause 的 flag/expected/received 事实；逐条完整事实在 `details.diagnostics`。
- CLI 与 commands 顶层拒绝共用同一信封，提供帮助路由和恢复指引；输入 schema 错误经过集中校验，根级联合约束指引得以保留，schema discovery 会发布准确的协调者和计划恢复 token 类型。
- 新增运行时 payload schema 与 `mstar-harness schema <TypeName>` 输出；issue 与 plan payload 帮助文本现指向对应 schema。
- 聚合 issue 与已覆盖 plan payload 的校验，使单次拒绝指出全部无效及缺失字段。
- **CLI 命令面**：除安装器以外的命令现由规范的 `@mstar-harness/commands` 定义生成。`mstar init` 仍是安装器。解析失败返回 version-1 用法信封并退出 2；命令结果保留已记录的退出码，包括 SDD task 的 3 以及子进程的 124/127/128+n。
- **运行时会话选择器与生成包**：`plan.bind` 使用调用上下文运行时身份而非请求字段，CLI 声明的会话选择器会传递至处理器上下文（包括 `workflow recover-coordinator --stopped` 多值列表），`packages/commands/dist` 由本地构建生成而不再跟踪。
- 保留结构化引擎错误详情并派生拒绝响应帮助元数据；覆盖省略参数时的 usage/refused 默认行为。
- 未知 MCP 工具调用现在会在适用时返回相近工具名称建议，并引导调用者使用 `tools/list`。
- **提交身份策略**：写仓库的 agent 使用已配置的 Git 作者／提交者身份，禁止编造或逐次提交覆盖。提交前检查 `git config --get user.name` / `git config --get user.email`：空值即 Blocked，防止使用 Git 自动合成的身份；由操作者配置用户身份或改用已配置的检出。完成报告须提供显示作者的 `git log -1 --format='%h %an <%ae>'` 证据。
- **提交入口覆盖**：分支／worktree 指引、首次及 sticky SDD 提示与文件交接、共享及 Cursor 计划模式桥接与规则、迭代收口与知识初始化配方、PM 派发报告均指向共享 leaf Git 规则这一唯一权威。执行消费者测试 fixture 改用中性测试身份；engine、CLI 与 hook 行为不变。
- 新增 coordinator-only `mstar session run --workflow W --role coordinator [--harness H] -- <argv>`：子进程本地身份替换伪造/legacy 输入，继承 stdio 并传播退出码/信号。Session recover 在独立获取身份与停止见证下替换明确停止的 workflow coordinator。
- Plan 文件/ACTIVE 传输保持互斥。普通动作可推导当前 coordinator context；显式 session reference/token/operation 仍作为约束。混合权威或数值 ACTIVE expectation 在 payload IO 前拒绝。
- `mstar workflow register` / `iteration register` 经原子 DB 注册发布，`workflow evidence` 记录 delivery 转换，`status workflow-close` 执行终态 lifecycle 转换——active 路由上不再有文件 close、不再有 unregister 步骤、不再重写 `--ended-at`。闭合的 `phase`/`lifecycle`/`execution-policy`/`integration-worktree` 语法并入既有 `mstar workflow` 组。
- `store execution restore-preview` 与 `restore` 使用普通 `store backup` 镜像执行灾难恢复；`export` 报告 live execution state。staged execution migration 动词（`preview`、`apply`、`activate`、`retire`、`abort`）已删除。`store activate` 仅保留 issue/catalog migration 步骤。
- `status validate` 报告 active 写入作为 CAS 消费的根级与逐 workflow 执行令牌，因此调用方从一次读取取得 `--expect`，而不是自己编一个。
- **带显式 operation id 的 coordinator bind 重试现在就是已记录的回放。** `bindExecutionSession` 的 `expected` 变为可选，并在写事务内从 workflow 自身 header 解析当前令牌；bind 请求指纹携带"省略新鲜度"的标记而非新推导的令牌，因此首次提交推进 revision 之后，未变更的 `{workflowId, operationId}` 重试会作为回放返回，而不是 `execution.operation-conflict`。显式提供的令牌仍保持严格 CAS 语义：过期值仍以 `execution.stale-token` 拒绝，同一 operation id 携带不同的显式令牌仍是操作冲突。
- 宿主自有的 `mstar_coordinator` ACTIVE `bind` 在调用方省略 `expected` 时按省略转发（由引擎解析），并在未提供 operation id 时自行铸造；其 `recover` 分支仍从被寻址的权威读取当前令牌，因为 `recoverExecutionCoordinator` 要求显式令牌。注册工具描述、参数广告与 `mstar-host` 的 OMP 参考已陈述同一契约。
- **不兼容 store 的 FILE 恢复保留引擎事实与已加载模块来源。** stored-target reader 的 §4.3 权威否决现在携带原始抛出的 `StoreError`，FILE 恢复边界通过共享的 engine-refusal 路径投影它，因此 `store.schema-unsupported` 拒绝会连同三个 schema 版本事实、`loadedEntry` 与不兼容已加载构建的指引一起抵达调用方——与 bind / show-recovery / ACTIVE-recovery 分支既有的保真度一致。
- **协调者身份必须显式获取，不再生成。** 新的协调者绑定必须显式提供 session id：引擎在写入前以 `coordination.identity-missing` 拒绝缺失身份，而不是生成 UUID；`plan bind --coordinator` 不再把继承的 `MSTAR_HOST_SESSION_ID` 当作授权。本地操作者显式传入 `--session-id`；托管宿主会话使用新的宿主工具。
- **新增仅适配器使用的 `ExecutionIdentity` 类型**（`packages/engine/src/session-identity.ts`）：`(规范 harness 根, workflowId, role, planId, sessionId)` 元组与 `validateExecutionIdentity`，供引擎、CLI 与宿主适配器共用，避免各自声明第二份形状。
- **新增宿主自有工具 `mstar_coordinator`（`bind`）**：扩展从宿主取得原生 session id、从宿主 cwd 推导规范控制根，拒绝 leaf/scoped-plan 调用者，且不接受 session id、root、调用者角色、授权标志或凭据路径。
- **移除对裸 `bash` 的环境变量注入。** 通过 `bash`/`functions.bash` 发起的托管 `plan bind --coordinator` 会在执行前被拦截并重定向到 `mstar_coordinator`；无关 shell 调用保持不变，缺失或不支持的 `env` 字段不再产生输入修订。
- 新增受审计的 **JSON Prepare coordinator 恢复**（`showPrepareCoordinatorRecovery` / `recoverPrepareCoordinator`，前置契约 §3.3）：当被记录的属主已无法通过授权时替换该工作流的 coordinator 绑定——即宿主 handoff 被取消后留下的状态。它刻意比既有的 active-DB 恢复（`execution-workflow.ts`）更窄：后者继续保留完整 execution token 与 stop 证明路径，本入口不做 prepared-plan 接管、不做 lease 转移、不重写原始 session、也没有 force 开关。
- 写入只在快照写锁内被准入，并要求：文件权威（active execution authority 下直接拒绝并指向既有 DB 恢复动词）、本规范根下已注册且 running 的迭代、已提交的注册、仍能认证**精确**被记录 coordinator 的先前信封、指向该工作流 coordinator 席位的全新获取身份、显式 reason + 授权引用 + 指名该持有者的停止声明、两份新鲜字节版本、以及覆盖**全部行**的原始 `prepareAdmission`。所有语义拒绝都发生在创建任何文件之前。
- 被接受的效果仅为：通过既有独占创建生成一个按角色区分的信封、替换顶层 coordinator 绑定、追加一条不可变的 `coordination.identity_recoveries` 审计记录（operation id、请求摘要、两个公开 session id、授权引用、reason、停止声明、两份版本、时间——绝不含凭据或信封正文）、刷新 `updated_at`。行、分支锚点、证据与兄弟工作流保持逐字节不变；旧信封字节作为历史保留，因绑定已移动而不再授权。
- 快照 schema owner（`coordination-write.ts`）对审计做严格校验，普通写入者会将其钉住（通过通用快照写入删除、改写或伪造审计条目一律以 `coordination.direct-write-refused` 拒绝）。独占信封创建与快照提交之间发生崩溃时只报告失败——绝不返回成功回执——并且只回收该操作自身创建的那个信封；精确重试返回已记录回执且不产生版本churn，而变更请求、过期令牌或已被取代的绑定一律拒绝。
- 新增传输：`mstar workflow recover-coordinator`（显式运维路径，用法错误 exit 2、拒绝 exit 1）以及宿主自有的 `mstar_coordinator` 工具的 `show-recovery` / `recover` 操作；两者都从宿主/引擎事实推导原生 session id、规范控制根与被记录的先前持有者，绝不接受调用方提供的值。公开投影严格限于 §3.3 所列字段：coordinator 信封/凭据路径仍留在 coordinator 自有传输中，CLI 的 JSON 与诊断永不打印它；停止声明的每个条目在参与哈希、存储或回显之前，都必须是公开 session id（单一安全路径组件、长度受限）。
- 三处接缝的已复核令牌完整性均已闭合：恢复在提交前立即重读 compass（window 内并发编辑 compass 会以 `stale` 拒绝，且只回收本次操作的信封）、崩溃清理仅在文件字节仍等于本次操作写入的字节时才删除遗留信封（路径已被替换则原样保留）、create-only 的通用快照写入一律不得携带 `coordination.identity_recoveries`——恢复历史属于来源证明，而非形状校验。
- **identity-missing 拒绝信息逐字写明供给路径。** 所有因缺少会话身份而拒绝的 active 路由——各种形态的 `plan bind`（coordinator、identity session、稀疏、resume）、`plan show`、稀疏 plan 操作、workflow transitions/evidence/recovery——现在都在拒绝文本中写明供给方式：CLI `--session-id`（或 `MSTAR_HOST_SESSION_ID`），MCP：宿主每次调用传 `sessionId`。ACTIVE 注册拒绝文本随"creator 可选"契约重塑：只有 `expect` 和 `operation` 可能缺失，并说明未设置身份时将注册 NULL creator、由首个 coordinator bind 收养。
- **`mstar doctor --target omp` 现报告真实的插件对齐状态。** doctor 的 `pluginVersionNote` 改由新增的 `detectPluginVersion` 效应提供（CLI 侧复用既有按宿主发现逻辑；omp 走 `omp plugin list`），因此"CLI X 比已安装插件 Y 新——请更新插件：omp plugin install @mstar-harness/omp"的过期插件指引与未安装提示都基于实际探测到的版本，而不是永远声称未找到插件。
- **ACTIVE 注册不再强制会话身份（issue #383c）。** `workflow register` / `iteration.register` 在 ACTIVE DB 路径上接受无会话身份的调用者并写入 NULL `creator_session_id`；传输层提供了显式 id 时仍照常记录为归属。信任边界不变且有端到端回归：首个 coordinator bind 独家收养 NULL-creator 工作流，存在任何 coordinator 记录后再次收养被拒，creator fence 与 duplicate-holder/holder 匹配门禁原样保留。
- `validateExecutionIdentity` 新增仅限注册的显式放宽（`allowUnsetSessionId`）：归一化后的空字符串在创建路径上视为"未设置"，其余所有调用方仍遵守"身份必须显式获取"的规则。
- 改写注册拒绝信息，披露状态及受支持的下一步操作。
- **MCP 会话身份：** MCP 解析路径已移除 `MSTAR_HOST_SESSION_ID` 环境变量回退。`session.recover` 等消费身份的命令仅通过其显式单次调用 `sessionId` 输入（既有的 CLI `--session-id` 标志 / MCP schema 字段对等）获取主对话会话 ID；缺少该参数时现有的安全拒绝行为保持不变。MCP 侧身份测试现已固化身份门专属拒绝、错误会话所有权拒绝与真实 CLI 解析路由。
- **环境变量带入的 ambient identity 不再阻止 legacy `mstar plan bind --resume`**；该路由忽略 ambient 环境身份，并拒绝已声明的身份（`--session-id` 或宿主提供的身份）。
- 所有已注册 plan 指针统一走 **唯一** 路径解析器（前置契约 §4）：引擎 barrel 在 `planDeclaredHeaders` 之外导出 `resolveRegisteredPlanFile` / `PlanPathError`，注册、Prepare append 与后续 readiness 共用同一解析器，不再各自复述 `{PLAN_DIR}/<plan-id>.md` 约定。
- `mstar iteration register` 现在把 **规范化绝对路径** 写入 snapshot，而不再原样复制调用方拼写；catalog 注册预检会在第一条 `prepared` journal 行之前解析并拒绝 iteration 行指针——仓库相对拼写 `.mstar/plans/<id>.md` 会带着（收到的形式、base、期望的规范目标、允许的形式）被拒绝，且不产生 root、snapshot 或 journal 写入；被规范化的请求才是参与哈希、入库并交给 producer 的表示，且 shipped 入口的默认 operation id 也由同一份规范化 workflow 推导，同一目标的等价拼写共享同一 operation 身份。
- Prepare `appendPlans` 的指针校验改用同一解析器（其私有 fence-aware 解析器已删除）；`invalid-plan` 拒绝词汇与错误码保持不变，并附带解析器的类型化路径详情；缺失或非字符串的 append 指针会返回该错误码，而不再以原生路径 `TypeError` 逃逸。standalone/audit 的 catalog 位置 schema 不变。
- 解析器在**任何**路径 API 接触之前先确定指针的**形状**：因此持有导出契约的调用方（JavaScript 调用方或解码出的负载）若缺少 `file`、传入 `null`、数字或对象，会以 `plan-path.invalid-pointer` 被拒绝——只说明收到的类型、绝不回显被拒绝的值——而不再抛出无法映射到自身领域拒绝的原生 Node `TypeError`。
- 为受守卫的 **Prepare workflow 修订入口**（`amendPrepareWorkflow` / `mstar workflow amend-prepare`）新增可选 `correctPlanFiles` 列表（前置契约 §4.1）：每个条目以该行**当前持有的精确指针**（`expectedFile`）和该行自身的规范 plan 文件（`file`）定位一条既有 Todo 行，从而在无需手工改快照的前提下修复畸形的仓库相对指针。`appendPlans` 仍然存在——仅做修正的调用传空数组。
- 修正只移动被指向行的 `file`（以及常规 `updated_at`）；其余行字段、根注册表与 review 文档全部按值保留。未知行或指向有歧义的行、行指针与 `expectedFile` 不一致、旧指针并不指向同一 plan、不产生变化的指针、与 append 冲突或重复的 id、以及被共享解析器 `resolveRegisteredPlanFile` 拒绝的新指针，一律零写入拒绝；coordinator 身份、Prepare/no-execution admission、双重字节版本 CAS、compass plan-id 集合与最后一次 compass 复检保持不变。
- 旧指针只接受两种形式：共享解析器接受的形式（规范绝对路径或规范化 harness 相对路径），或由本控制根已配置的 plan 目录与拥有它的仓库根推导出的**精确**仓库相对拼写。越界绝对路径、同名猜测、无关目录前缀、以及带有匹配 header 的复制文档一律拒绝；常规注册与 readiness 仍不接受该拼写。
- Phase-1 就绪检查现在消费**共享**前置接口，而不再使用自己的路径/基准逻辑（前置契约 §4/§5）：每个已注册计划行的指针都经唯一的 `resolveRegisteredPlanFile` 解析器解析（与注册及受保护的 Prepare 修正同一解析器，包含 `.mstarc` 声明或外部 `{PLAN_DIR}`），coordinator 身份判定则读取引擎自有的只读 `showPrepareCoordinatorRecovery` 视图。
- 拒绝仍保留调用方依赖的冻结宽码（`binding-invalid`、`prepare-not-locked` 等），并新增类型化 **diagnostic**：指明 §5 子原因、主体、安全的身份来源标签、已在场的公开 id、计划指针的规范 base/target 以及下一步受支持操作。身份细因区分 `identity-missing`、`identity-mismatch`、`foreign-owner`、`recovery-not-prepare`、`recovery-stale`、`recovery-unauthorized`；路径细因区分 `plan-pointer-invalid`、`plan-identity-mismatch` 与真正未锁的 `prepare-unlocked`。
- 因此过期存储指针（契约前的 `.mstar/plans/<id>.md` 拼写）绝不会被渲染为“未锁指南针”：它保留自己的路径细因，且就绪检查从不规范化或修复该行——受保护的 Prepare 计划文件修正仍是唯一的修复操作。
- 已注册的 model-handoff 工具把这些 diagnostics 原样转发进 `not-ready` details，并在拒绝文本中点明类型化原因与下一步受支持操作。diagnostics 只渲染公开 id、代码与规范计划指针：绝不包含信封路径、凭据、session JSON 或环境负载。因此被拒绝的计划指针只按其**接收形态**（规范绝对路径或 harness 相对路径）分类，而不携带其持有的值；receipt 与行不一致时也只报告规范期望值——畸形存储行不再可能泄露任意绝对路径。
- 批量开发依赖更新，将 dependabot PR #455–#460 合并为一次变更：GitHub Actions 版本提升、@types/node 26、js-yaml 5、vitest 5、katex 0.19、shiki/@shikijs/langs 4.5、`@modelcontextprotocol/client` 2.3.1、simple-icons 16.34、`use-sync-external-store` 1.7，以及 `dsh-llm-fallbacks` 0.6.5 pin 与 engine 常量同步。
- 类型检查与声明产物改用 TypeScript 7（tsgo）；四个基于 AST 的 lint 扫描器在 tsgo 提供 `createSourceFile` 级解析 API 之前，继续通过新增的 `typescript5` 别名使用 TypeScript 5 解析。
- 中文品牌文案统一重命名为 **晨星**（文档、skill description、宿主参考、marketplace `zh-CN` 显示名与 dsh 面板 locale 值）。
- 移除英文语境中的中文括注：插件 `longDescription` 与各包 README 直接写 `Morning Star …`，不替换为 `（晨星）`。根 README 双语对保留品牌行 `Morning Star (晨星)`，使两种语言在同一变更集内同步。
- **面向 runtime 用户的 README。** README.md 与 README_CN.md 重写为给使用 AI 编程工具做开发的人阅读：直白的定位与适用场景、覆盖七个宿主的精简安装/校验说明、三种入口形态（单任务、迭代、审计/Review/验证）、以每语言一张 Mermaid 图呈现的交付流程，以及以 help 为主的 CLI 说明（`--help` 列出命令期望的输入，包括 issue payload 字段的必填性与类型；用法被拒绝时给出问题、help 路径与恢复方式）。
- **产品标识恢复。** 两份 README 恢复原副标题（`Harness Workflow Engine · Agent Plugin`）与完整 badge 组合 —— CI、license、version、last commit、dshfind、Greptile 以及四个 npm 下载徽章。
- **保留角色概览。** 两份 README 保留原角色表格，表后简要说明 PM 如何派发工作；移除关于修改 Markdown 来适配团队习惯的措辞。
- **工作流图。** 编号式流程清单替换为每份 README 一张 Mermaid 图：计划 → 实现 → 独立审查 → 含返工回路的验收 → 迭代重复 → PR 检查与审查修正 → merge-ready → 显式授权后合并 → 核实合并并收尾；另附 hotfix/inline 与 report-only 路线的范围说明。
- **Dashboard 与 MCP 小节。** 两份 README 新增独立的 Dashboard 与 MCP 小节 —— 用户能看到或能做什么，以及最小启动示例 —— 并以此取代命令行小节中重复的 dashboard/MCP 条目。
- **参考文档拆分。** 组件、存储、CLI 契约、report 与 enforcement 细节从首页迁入新增的 docs/runtime-reference.md —— 角色与技能的详细参考、MCP 宿主集成说明也在该页，首页保留角色概览与面向用户的简短 MCP 介绍 —— INSTALL.md 的 report 链接改指其 Offline report draft 锚点。
- **安装事实修正。** omp 需要先安装其 CLI；`init` 默认 `--scope project`，各宿主表现不同（dsh 的 profile 是机器全局的；Codex 的 global scope 不安装命令 skill）；runtime 参考文档记录七个宿主的 MCP 启动配置，含随包提供、经 `@deepseek-ai/dsh-mcp-client` 桥接插件加载的 dsh Cordis 行；迭代措辞改为 Phase 2–6 生命周期。
- **精简 README 安装入口。** 中英文安装章节直接从宿主表格开始；新增 **Node.js 24+** badge，链接到 `INSTALL.md` 中的完整前置要求。保留现有 badges，并将 MCP 的前置要求链接指向同一参考。运行时要求不变。
- 在 `AGENTS.md` 记录本仓库的 CLI 使用规则：运行本检出自己的构建（`bun run --cwd packages/cli build`，随后 `packages/cli/dist/mstar-harness.js`），而不是全局安装的 `mstar`/`mstar-harness`。全局安装是给其他项目用的已发布包——把本检出 link 进去会让那些项目跑到未发布代码，而在这里调用全局副本则是用已发布 CLI 去操作未发布的引擎行为。
- 在 `mstar-compound` 的知识文档质量门新增两条**正文卫生规则**：durable 正文陈述规则与结论，不写撰写日期（时间信息属于 frontmatter 的 `date` / `last_updated` schema 字段）；引用使用 repo-relative 路径或 `{HARNESS_DIR}` 等符号，不写机器专属绝对路径。
- 把 `CONCEPTS.md` 既有的「no status/date/owner fields」规则落到 compound 写入路径。
- 新增 **Guard 8**，校验已跟踪 Markdown 中的链接与标题锚点，并使用规范的 `github-slugger` 行为解析标题片段。
- 同文件片段链接（如 `#section-name`）会针对其源文档进行校验。
- **`drift-lint` 门禁清零**：dashboard 文件头注释改写为纯行为描述——跟踪文本不再包含本地 plan/iteration id（清除 14 处出处引用，扫描报告 0）。
- 两个 README 的大标题恢复为产品名 `Morning Star`（原为 `Morning Star (晨星)`）。中文品牌名保留在中文版首句，两处单行改动保持 README 双语对的尺寸镜像。
- 在仓库根忽略瞬时 **Bun 缓存输出**（`/Library/Caches/bun/`），会话环境落下的缓存目录不再弄脏 worktree `git status` 或阻塞干净工作树门禁。
- **`validate` 门禁修复**：engine 重新可构建、可类型检查——根导出 `Severity` 重复（core 与 issue 两套词表）收敛为规范的 core 路径，引擎测试与 `initializeStore` 中的 undefined 收窄 / 匹配器重载错误已修复，运行时语义不变。`packages/cli` 的 `typecheck:src` 现在先生成被 gitignore 的 dashboard 资产模块（`scripts/build-web.ts`；确定性、往返校验），全新检出无需完整构建即可通过类型检查。
- 移除未被使用的根 `specs/` 跟踪目录：`{SPECS_DIR}` 解析始终优先选中 `{HARNESS_DIR}/specs/`，该根目录副本从未被解析、不随任何包发布、亦无任何引用。
- **哈希仅作溯源，不作门禁。** 删除已准备文档、已提交证据、workflow/catalog/roadmap 操作、迁移/覆盖/激活、恢复及存储 schema 记录中的内容哈希与规范序列化相等拒绝。普通文档编辑不再要求恢复字节、收养、重封或重签；已有摘要保留为历史信息。
- **保留真实约束。** 同一 operation-id 的不同请求仍触发 replay 冲突；当前语义 scope/owner/QA/state/path、数字 revision 与 execution-token 约束及真实 Git 交付事实仍有效。删除过时的字节版本、manifest/coverage 哈希及恢复 loss 摘要准入输入，不新增 bypass 或替代封印协议。
- 对齐 canonical CLI/workflow/evidence 指引，并新增四个含语义负对照的定向路由场景；生成宿主资产继续由 canonical 源派生。
- 接受语义等价的 session reference 与 execution-token key JSON，不再要求字节规范化。保留中断的 ledger 尾部而非截断或拒绝；仅清退已审查的 index 行，保留后增行与正文内容。
- 新增有界架构检查，识别哈希、原始字节及规范序列化相等的拒绝/断言；每个 replay 例外均须有 operation-id 查询关联证据。
- 删除 persist --expect-version、Prepare recovery/amendment 字节版本输入及 store execution restore --accept-loss-digest。额外 primary 启动准入移除，不以另一种 seal 替代。
- Restore 比较已授权损失的行身份/revision 与 operation ID，盘点并安装同一份私有备份副本，保留即时恢复前安全备份。仅新增待丢失工作或权威世代变化需要重新预览，不因摘要变化要求重签。
- Legacy 迁移在根锁内派生当前 source，保留 workflow/plan 成员与当前 coordinator 归属。已删除启动 reservation 无 replay/repair 后继。
- 在 help 中明确 `persist write` 的整文档覆盖语义，迁移消费者测试中的过时 hash/CAS 期望，并转义代码字面量中的非 ASCII 字符以适配 bundled CLI。
- 在暂存副本前校验 recovery-point 路径，缺失/不可读备份返回类型化拒绝及公开 backup/preview 恢复指引；由当前 engine 重建已提交的 ZCode hook bundle。
- ledger 在 commit 前保留原文件描述符，避免 inode 复用掩盖目标替换；迁移刷新删除失效的 `ended_at` 并保留作者注释。actor-only mutation 场景保持独立隔离，不再把十三次 CLI 调用集中到一个超时预算下。
- **面向恢复的引擎接口。** 导出的生命周期操作接受**稀疏意图**（可省略冗余选择器、修订号、会话投影与复制的元数据），依据调用者可信根、持久关联与已记录声明完成解析；事务内实际输入仍严格。已发布解析器：`resolveIntentRoot`、`resolveIntentTarget`、`resolveCurrentAuthority`。
- **每个结果都带同一份恢复副载。** 成功值携带 `recovery`，拒绝则在 `error.details.recovery` 下携带同一对象（`outcome`、`applied`、`unresolved`、`resolvedFrom`、`warnings`、`commitState`）——部分应用的复合意图绝不报告为「未发生变更的拒绝」。
- **以语义重放取代传输时效。** 重复意图即当前成功，不推进修订号、不产生回执或字节抖动；意图未变而修订号变化只是漂移告警而非拒绝；载荷或目标确实不同仍会拒绝。
- **注册自行派生身份。** `derivePlanRegistration` 与 `deriveLifecyclePhase` 以所选文档为权威派生 plan 身份与迭代 phase；被中断的注册在重试时补齐缺失环节，缺 phase 的迭代在读取时派生。
- **Prepare 修订按组件提交。** 独立组件落地，被扣留组件各给出一个最小决定，使用稳定词汇 `append plan <id>` / `correct-plan-file <id>` / `integration-worktree <path>` / `execution-policy <value>`；两条权威路线各给出一次部分回执，重放绝不二次应用。
- **每个已声明的生命周期状态在两条路线上都有写入者。** 行 `Done` 前记录证据可完成 report-only 尾段；`closeFileWorkflow` 是文件权威唯一的 close 动词，DB 路线在同一 handle 上组合；显式 `failed`/`stopped` 终态两条路线均可记录，仅结算本生命周期拥有且持有者已不活跃的占用，保留首个 `ended_at`。
- **仅做增量导出。** 新增 `closeFileWorkflow`、意图解析器、phase 常量、`CloseWorkflowOutcome` 及解析/派生/close 类型；没有任何导出被改名或删除。
- **CLI 与 MCP 恢复传输。** CLI 与 stdio MCP 共用命令注册表，恢复相关命令返回一致的版本化结果信封；MCP 工具 schema 暴露注册表载荷契约；烟雾探针使用隔离的文件与 SQLite 根目录。
- **`roadmap replace` 明确声明自身比较基准。** `--expect-project` 与 `--expect-roadmap` 均为不可推导的调用方声明；省略即为一次聚合 usage 拒绝并同时点出两个 flag，过期声明以 `roadmap.revision-conflict` 拒绝且不写入（守卫不再权威自比）。
- **MCP 工具 schema 不再暴露处理器不读取的字段**；声明的 string-or-null 载荷字段（`IssueTriage.owner`）保持其类型，不再退化为 `z.unknown()`。
- **仪表板启动期间取消会停止其创建的监听器**，不再泄漏 connection 作用域服务；已被其他调用持有的句柄复用并保持运行。
- **`plan issue-add` 为每条发现推导计划所属项目**，并在开始捕获前按数组索引汇总独立无效项；DB 捕获与计划关联仍在同一事务中完成，occurrence key 作为稳定事件身份。
- **声明按 kind 区分的 `persist.write` payload schema**；persist 命令聚合呈现 status 校验错误，保留协调式替换与版本冲突处理。
- **移除 `judgment review-advice` 命令路由**；历史 `judgment submit` 意图不再注册命令。ReviewDecisionPack 契约字段自动补全与多个缺失 pack 路径聚合诊断仅保留在 judgment API 中。
- **补充 `mstar-harness schema` 查询指引**（issue 捕获/复现/分诊/关闭/关联及 plan progress 载荷）；按处置类型预先核对字段，不再逐项试错。
- **测试语料清理。** 所有登记在册的包语料（engine、cli、commands、omp、opencode、judgment）按同一条书面保留/删除规则完成清扫：仅固定源码形态、措辞/帮助文案、转发回声、重复注册表副本、导出元数或环境常量的断言一律删除而非重新固化；面向使用者的行为、边界、原子性、授权、重放与可操作诊断均予保留。
- **开发验收保持隔离。** 验收语言对齐隔离的产品行为证据，不要求真实供应商、已认证宿主、已安装产物或设备收据；另行授权的运维验证保持独立。
- **原生模型交接偏好关闭即成功形态无操作**，direction-lock 与 phase-1-lock 均返回中性通知；开启时仍校验协调者身份与真实就绪条件。
- 活跃 workflow 修改与关闭允许稀疏调用：省略时从当前作用域派生令牌并生成一次操作 ID；显式会话引用和令牌仍作为约束校验。
- ACTIVE 清理读取权威 store；启动时铸造的 coordinator 身份优先于环境身份，不因此授予其他 workflow 权限。
- 执行权威位于 store.db：普通 primary coordinator prepare/progress/complete 与 workflow 转换使用原子 SQLite 事务、CAS 和收据；逐行 PM 身份/转交/execution lease 准入已移除。
- 注册原子发布 catalog delta、普通 workflow/row metadata、根成员关系与收据。Catalog 编辑不静默移动登记的 plan 指针；不要求 sealed Assignment。
- 新增权威执行读取路由：workflow/plan 状态在一个读事务内取自 store；权威缺失、处于 staged、损坏或繁忙时以 `execution.consumer-not-ready` 拒绝，而**不**降级到残留的 root/snapshot JSON、猜测最新 workflow 或看板投影。权威 active 时，已退役的文件写入在每个入口边界被拒绝。
- 将分段执行迁移的 preview/apply/activate/retire/abort 协议替换为唯一静态 `mstar store upgrade --operator <name>` 路径：一次打开或创建 store、导入已停止工作区中可识别的状态并激活权威，让跳过的源字节留在原处。独立备份冻结 SQLite 副本不携带的文件原生正文（ledger、身份索引、游标、历史分片、选择正文）及其已接受记录身份。
- 完成态以 **sealed Git proof** 见证（checkout/git/common-dir 身份、`HEAD` 及其 ref、index、每条 tracked 路径的内容与模式、新 untracked 文件会改变的目录条目、merge/rebase 哨兵、对象清单），并在完成事务前**仅从文件系统**重读（无子进程、无 await）：该窗口内工作树、index、untracked 或对象库的任何变化都会拒绝，不产生 `Done`、回执或租约释放。
- 新增执行覆盖基底：18 个 surface 的闭合清单与逐 surface 字节 codec，以及**从留存字节重算**覆盖的校验器（对每个命名 witness 重新哈希、据字节内容推导 result hash）——伪造结果、字节变更、借用或未 pin 的 witness、外来 workflow 身份、错标能力，均以 `execution.coverage-incomplete` 拒绝。
- 经 `setArtifactStore` / `--store` / `MSTAR_STORE_MODULE` 注入的 `ArtifactStore` 由门禁包装：当规范化控制根的执行权威为 active 时，其 `put`/`get`/`delete` 拒绝根 register、workflow snapshot 及二者的 `json` 别名；该控制根从进程侧解析，绝不采信注入方自述的 root。
- 更新 `mstar-artifacts` `references/status-and-residuals.md`：transport 划分（active DB 权威 vs pre-activation 文件路线）现已在 v2 文件形状、lease 字段与 lockdir 正文的引入处说明，而非只出现在后文协调节——其余 snapshot 权威表述均限定在 pre-activation transport 或 legacy 历史。
- 活跃 workflow 注册时将 catalog plan 路径规范为相对 plans 根目录的路径，并接受规范绝对路径；不改变执行解析器的输入形式。
- 协调者恢复是显式的存证引导：必须命名前任持有者，只接管由撤销该持有者而孤儿化的所有权，且绝不复活旧 epoch 的租约。
- 源码就绪不切换已安装消费方、不推进版本面，也不声称 live 激活或发布。已提交的 ZCode hook bundle `hooks/mstar-write-gate.mjs` 从当前 engine 重建；已安装隔离与消费方刷新仍属于独立运维工作。
- 保留独立备份恢复（`store backup`、`store execution restore-preview`、`store execution restore`）与 live-state 导出（`store execution export`），不与 upgrade 路径耦合。
- 新增全库恢复（`previewExecutionRestore` / `restoreExecutionBackup` / `exportExecutionState`）：备份包含已提交的 WAL 可见工作，恢复在内部核对已授权损失的行身份/revision 与 operation ID 并保留即时安全备份，诊断导出为惰性且不含凭据；不要求调用方提供 CLI loss-digest 标志。
- CLI/session/host 写入使用独立获取的 workflow coordinator 身份、明确 plan 地址和显式约束或推导的当前传输 context。不再保留逐行 PM 身份或子级转交。
- 文件形态仅保留在显式标注的 pre-activation 章节，并同处声明 active 权威会拒绝它们；不再有任何 active 指令让读者手改 snapshot 或把 legacy 信封当作现行路由。
- 会话引用是**查找**而非持有凭据：它只命名一行已存记录，缺少引擎在自己事务内比对的调用方则不授予任何东西；引用、期望值与 operation id 绝不转发进子交接。resume ≠ recovery——已停止的持有者只能由 active 权威上的显式恢复动词替换，或在文件路由上由受守卫的 Prepare 恢复替换。
- 宿主细节移入其归属的 host reference，并以已评审实现为准；DSh README 双语对在 ledger 身份/去重权威、持久游标与归档显示尾部上重新对齐。
- 向 `CONCEPTS.md` 补入两个词条：**Consulted header set**（按标签解析计划时只咨询一个封闭且精确匹配的标签集合，绝不前缀匹配，因此 `Working branch policy` 这类描述性兄弟标签不会别名成被咨询字段）与 **Maintenance exclusion**（引擎生命周期操作持有的最外层单一锁，使任何包的协作写者都无法在其窗口内追加；它是协作纪律，不是权限）。
- 在技能正文中记录已交付的 coordinator 身份路径：宿主自有入口 `mstar_coordinator`（`bind`、`show-recovery`、`recover`）、本地 `plan bind --coordinator --session-id` 形态、`mstar workflow recover-coordinator` 动词，以及注册 plan 的指针形式。正文把激活前路线与 active-store DB 恢复（完整 execution token + stop 证明）及原生一次性模型交接区分开（`mstar-host/references/omp.md`、`mstar-use-cli/references/plan-and-workflow.md`、`mstar-use-cli/references/preconditions.md`）。
- 注册 plan 的指针记录为**规范绝对路径** `{PLAN_DIR}/<plan-id>.md`——接受规范绝对路径或规范化 harness 相对路径，仓库相对拼写 `.mstar/plans/<id>.md` 在第一条 journal／snapshot／根写入之前即被拒绝；受守卫的 `correctPlanFiles` 修正是同行修复手段，在既有 Prepare 准入与当前语义/revision 约束下只改动 `row.file` 与 `updated_at`，不再使用过时的字节版本输入（`mstar-artifacts/references/status-and-residuals.md`、`mstar-iteration/references/phase-1-prepare.md`）。
- Workflow coordinator 身份必须明确获取；公开恢复输出只含安全事实，不含 envelope 路径/正文。Assignment 或逐行身份不构成 bind 输入。
- 文档对齐本身不改源码行为、标志或拒绝码，也不声称已安装代次、已发布动词可用性或真实 handoff。
- 从 engine `compoundRefreshScope` 允许列表移除 `status.json`（ACTIVE 文件路由守卫本就拒绝该路径）；回归覆盖断言收窄后的 scope，并经真实写入端口验证 ACTIVE 拒绝。
- 向冻结的 plan-workflow lifecycle 契约追加 `Amendment 2026-10-06 — ACTIVE store execution authority`：store 注册/关闭 seam 为主，文件路由降为激活前/无引擎回退。
- knowledge_refs 载体决策收口于 catalog relations（`mstar catalog link`）；snapshot `plans[].metadata.knowledge_refs` 在 artifacts/compound/compound-refresh 三技能统一标注为 legacy 只读。
- `status validate` 新增 execution authority 状态与受支持的升级入口；明确按路由区分的 token 和计划文件路径。
- `mstar store upgrade --operator <name>` 是唯一默认执行状态升级路径：一次命令打开或创建 store、导入可识别记录、激活 authority，并返回包含跳过项的一行结果。未知与无法解析的源文件保留在原路径；无需 attestation、inventory、staged manifest、coverage gate、激活屏障或命令自带恢复点。
- 删除 `store safe-upgrade` 及 staged execution 的 `preview`、`apply`、`activate`、`retire`、`abort` 动词。独立 `store backup` 保留；execution 的 `restore-preview`、`restore` 与 `export` 作为独立备份/灾难恢复及 live-state 报告工具保留。
- **Canonical store 管理入口：** CLI 和 MCP 的 store 操作现在支持通过 `--harness` 显式选择或正常项目发现定位 canonical control root。备份校验、维护锁及迁移/激活 attestation 守卫保持生效；命令帮助明确说明支持的目标。
- Store 升级迁移退休现在要求当前快照或根执行记录作为证据；仅有陈旧日志历史不再符合条件。
- 新增 `workflow adopt-terminal`，为未注册的 workflow header 记录接管收据，并通过 revision CAS 与状态读面如实呈现。
- 将 `mstar persist` 家族限制为 `review` 和 `json`；engine 的 `status` 与 `snapshot` kind 仍仅用于迁移路径，其永久调用方为 `migrate.ts`。
- 退役 coordinated artifact 读取/替换链及其公共导出。coordinated purge-entry veto 仍延期至 T21 terminal sweep 处理。
- 注册重放不再对**终态生命周期快照**作出"已注册且活跃"的应答：close 窗口内（磁盘快照已终态、root 登记仍在）已提交的注册以 `catalog.registration-terminal-lifecycle` 拒绝；已提交的 reconcile 重放也应用相同守卫。让正在执行的 close 完成；若 close 中断，则运行 `mstar status workflow-close --workflow <workflow-id> --harness '<harness-root>'` 完成注销后重试注册。普通 plan 行进度重放仍照常返回已提交回执（#323）。
- **Dashboard 视图：** 工作流和迭代视图现在会在 ACTIVE harness 上从执行权威读取数据，不再拒绝请求。修复 #354。
- **ACTIVE projection：**移除不可达的合成 plan 校验和冗余 lease 查询；保留 released lease 的已完成计划仍可见，且不展示历史归属。
- 新增文件原生 workflow notes ledger（`appendWorkflowNote`）：每条 note 追加一行规范记录，位于执行维护排除与逐 workflow 状态锁之下，同步的当前会话断言是 fsync 字节写入前的最后一步。迁移过来的 legacy 行与内联 plan notes 逐字节保留——不重写、不重排、不压缩已留存 ledger，也不把任何 note 变成 DB 事件。
- note 的身份就是调用方的稳定 id：同 id 同正文重放而不追加，同 id 正文改变则拒绝，已被别处记录的 id 也拒绝而非任选一个。被崩溃截断的「正在写入记录」的不完整行会被修复为恰好一条已接受行；跟在记录自身已接受行之后的不完整前缀只通过删除该前缀治愈；不属于该记录前缀的未终止尾部则拒绝，且所有留存字节原地保留。
- 留存叶的可信判定**就是它的打开方式**：`O_NOFOLLOW` 加上对同一描述符的 device/inode **与字节**复核——因此读与提交之间被换成符号链接、被替换或被删除的叶会被拒绝，而不是被跟随、截断或写入。
- 持久化写入会**写满短写**（受容量限制的描述符可能只接受少于给定长度的字节），并对「一个字节都不接受」的写入拒绝——ledger 追加与原子替换助手都如此。
- DSh agent-flow ledger 现在从**已核验的原生事实**派生每一行的身份（日志的已核验化身 + 承载会话与 call id），把已接受身份索引作为去重权威、把游标副文件降为逐化身的扫描边界，并把追加、身份提交与扫描边界推进放在同一个共享锁临界区内。显示压缩是记录在瞬时日志中的单个事务（尾部前后哈希 + 精确归档区间），被淘汰行在显示尾部重写之前按字节原样归档进密封历史分片。
- 两条 agent-flow 写路径在各自锁之前先取与引擎 activation/restore/migration 相同的执行维护排除，因此该窗口内的插件写入会以有界建议被拒绝，而不会落进正被重写的目录。
- 从 engine 包入口导出了 lifecycle branch fact 类型，供 commands consumer 使用。
- 删除了已退役的 file-route Prepare recovery suite 和 `lease.verify-integration` setup verb 测试；保留的 L1 lease 覆盖由 `worktree check` 提供。
- ACTIVE iteration registration 现在会将 compass reference 规范化为相对于 harness 的路径，并拒绝越出 harness 的路径（包括经由符号链接越界）。
- 将已退役的恢复指引替换为 ACTIVE 状态/令牌读取、协调者恢复，以及缺少交付类型时可执行的失败关闭并重新注册路径。
- `mstar worktree check --entry` 的准入改为按工作流类型区分：standalone plan 工作流只要求其注册可记录的 source/target anchor（主 worktree 驻留校验使用 `target`）；iteration 工作流仍要求 base/target/integration anchor 与集成检出校验。缺失 anchor 的拒绝文案按类型给出可执行的恢复指引。
- audit-promote CLI 测试改为断言 ACTIVE 执行图（单次 store 初始化 + 读取已激活 token），不再断言已退役的 snapshot / `status.json` 投影。
- 将状态写入门禁切换为仅使用执行权限路由，并重新生成打包钩子。
- 从 MCP 身份测试中移除了已退役的 lease verify-integration 断言，并保留现行 worktree check 接口。
- 为 `milestone.assign` 注入已获取的会话身份，同时保留可选的会话引用校验约束。
- 移除了已退役的空状态模板夹具及其验证用例。
- **OMP**：`mstar_coordinator` 新增 active 形态的 `bind` / `recover`，在宿主派生的执行身份下直接调用 DB 动词；`show-recovery` 在 active root 上从 DB 应答，在文件路由上保持未变的 Prepare 视图。路由取自被寻址的 control root，绝不由 tool 参数选择：混用或不全的字段、在 pre-activation root 上用 active 形态、在 active root 上用 Prepare 形态，都在任何 IO 之前拒绝。
- **OMP**：`mstar_phase2 {operation:"bind"}` 不再接受调用方提供的 session path，而是采用被寻址 root 自身的权威（active 路由取 DB 协调者绑定，文件路由取 workflow 自身记录的 envelope）。持久记录为 version 2；更早记录仅作 legacy 历史可读、绝不升级为 DB 绑定；active 绑定永远优先。
- **OMP**：新增只读的 hidden-history 读取/导出：按精确的 hidden entry 类型分类单个 session ledger，逐条原样保留 payload 及其摘要，且只解码已核验 producer schema 允许的内容。producer 未知或 payload 无法接受的 entry 会完整保留并给出诊断，而不是被猜成某个 session 或另一种类型；导出器在证据缺失时拒绝导出。
- **DSh**：会话选择与排除下限独立于可重建的 engine-status 输出持久化；只存储规范执行绑定见证，陈旧、被撤销、缺失、损坏或 scope 不匹配的权威一律拒绝，**不**回退到根 register 或最新 workflow。legacy 目标路由仅在没有 active 权威时保留。
- **DSh**：新增 plugin-owned `/mstar-execution` 人类命令（闭合 JSON `adopt | clear | run`）——身份来自承载的原生会话，已知 leaf/subagent 席位在任何解析或 harness 探测之前拒绝，`run` 启动无 shell 子进程并覆盖执行身份传输、移除所有伪装与 legacy 键。
- **OpenCode**：执行身份由原生 hook session id 加独立获取的 scope 派生，会话自身引用从其 CLI 流量习得并带入真实共享 CLI 调用；两个 legacy 键都被移除，根只来自显式旗标或子进程工作目录。
- omp 为符合条件的 Morning Star MCP 调用注入宿主原生会话身份，并在 ACTIVE workflow 身份注入路径缺失时给出诊断指引。
- **omp 现按调用为 Morning Star MCP `sessionId` 供给原生会话 id（issue #383a）。** 新增 `mcp-identity` 扩展（注册进 `omp.extensions`），把符合条件的 `mcp__morning_star_mstar_*` `tool_call` 输入修订为 `{ ...input, sessionId: <原生 id> }`，使独立 plan 工作流链路——`workflow register -> coordinator bind -> plan prepare -> progress`——无需 agent 手工传 id 即可携带调用方身份。资格判定是 schema 感知的：仅当工具声明的 `ToolInfo.parameters` schema 声明了 `sessionId` 才注入（宿主会按 schema 复检修订后的输入，未声明的键会被宿主侧拒绝）；名称前缀只是预过滤。注入仅做增量：不覆盖显式传入的 id，绝不设置 `block`，且每次事件从 `ctx.sessionManager.getSessionId()` 读取，叶子会话携带自己的 id。
- 恢复 shell 命令中的宿主会话身份注入并加入幂等保护，避免重复修订堆叠 `MSTAR_HOST_SESSION_ID` 导出语句，同时不修改 `env` 输入。
- 调整协调者可见的 OMP 通知**标题栏类型**为共享类型：phase-2 诊断通知与 model-handoff 通知现发送 `customType` `mstar:notice`，有界 phase-2 advisory 发送 `mstar:advisory`（原为 `mstar:phase2-notice` / `mstar:model-handoff-notice` / `mstar:phase2-advisory`）。标题栏打印所发送的类型，因此可见标题现在与共享的 Morning Star 通知族一致。
- 保持不变：隐藏的持久账本标识 `mstar:phase2` / `mstar:model-handoff`、其恢复与去重标识、正文观察到的 workflow id/status/fallback、投递/续接选项以及全部机器拒绝码（含 `phase2.workflow-terminal`）。可见标题改名不是账本或拒绝码变更。
- 仅改动所发送的值与其对应的 host 参考段落；正文只陈述自身 workflow 状态一次。本条目不声称任何已安装 UI、渲染器注册、已打包宿主副本或发布。
- 移除 omp 校验器工具的死源码（`src/tools/`：`mstar_iteration_gate`、`mstar_worktree_check`、`mstar_status_validate`、`mstar_lease_verify`、`mstar_path_resolve`、`mstar_dispatch_validate`）。自 MCP stdio 服务器并入 CLI 起，构建不再编译和发布它们；同等能力由 `npx @mstar-harness/cli mcp` 经包内 `mcp.json` 提供（`iteration.gate`、`worktree.check`、`status.validate`、`lease.verify`、`path.resolve`、`dispatch.validate`）。范围说明：CLI `path.resolve` 命令解析四个顶层目录符号（`{HARNESS_DIR}` / `{SPECS_DIR}` / `{WORKFLOW_DIR}` / `{PROJECT_DIR}`）；per-plan 的 `{PLAN_DIR}` / `{SDD_DIR}` 与 `{ITERATION_DIR}` / `{KNOWLEDGE_DIR}` 符号遵循自 `{HARNESS_DIR}` 出发的既定解析约定（engine `resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir`；SSOT `mstar-conventions`）。同步删除钉住这些工具的 omp 侧测试臂（`execution-read` 校验器套件、`worktree-check`、`store-cutover` 的工具路由、bundle-smoke 的 custom-tool 探针）以及 `packages/cli/test/tools-v2-smoke.test.ts` 中的跨包测试臂；omp `tool_call` pre-hook 覆盖不变。
- 将可选宿主 peer 放宽为 `@oh-my-pi/pi-coding-agent@^18.3.0`（任意 18.x 宿主），并把 `devDependencies` 中的开发基线升至 `18.3.0`，使测试套件在用户实际运行的宿主上验证。精确的 `18.2.1` pin 早已与现实漂移：omp 18.3.0 线宿主会拒绝任何输入携带 `env` 但缺少服务名 `name` 的 `bash` 工具调用（`ready and env require a service name.`），本包的 shell 传输代码必须遵守这一参数面契约。
- `@deepseek-ai/dsh-*` peer 依赖整组升级到 `^0.2.0-rc.2`（走廊 `dsh-v0.2.0-rc.1` → `dsh-v0.2.0-rc.2`：桌面菜单栏 bundled dsh 安装、实验性异步问答、模型选择器模糊搜索、体验/桌面修复、pi-ai → 0.87.1；等 npm 发布 0.2.0-rc.2 后补做）。Session 格式仍为 v4。
- `@deepseek-ai/dsh-*` peer 包更名：`dsh-agent-presets` → `dsh-agent-preset`、`dsh-code-runtime` → `dsh-ptc-runtime`。
- planMode bridge 从 `agent/session-start` 迁移到串行 `agent/created`。
- `dsh-llm-fallbacks` 开发依赖 `0.5.2` → `0.6.4`（首个与 `0.2.0-rc.1` peer 走廊匹配的 fallbacks 代次），engine 侧 `DSH_LLM_FALLBACKS_VERSION` 锁定值同步跟进。
- 活动工作流选择器改走 ACTIVE 执行状态：派发台账目标缺失时安全失败（fail closed），保留按分支形态的 lease 匹配，并在派发门禁与记录之间复用同一次 ACTIVE workflow 读取。
- 记录 issue/catalog SQLite 路径 `{HARNESS_DIR}/store.db` 及其与执行 JSON（`ArtifactStore`）的权威分界。
- 索引 `mstar issue …` CLI 族（动词以 `--help` 为准；技能文不复述标志）。
- 按入口记录 CLI 运行时下限：shebang 为 Bun `>=1.4.0`，显式 `node` 跑 CLI bundle 为 Node `>=24.18.0`——不是要求两套运行时都装。
- 新增 **catalog 权威**（`{HARNESS_DIR}/store.db`，migration 2）：project/iteration/plan/document 的身份、路径、归属、spec/knowledge 关系与 catalog 生命周期是 DB 行；正文仍是文件，执行路由、lease 与冻结输入仍是 JSON。
- 把需维护的 Markdown 索引义务（迭代 README 行、package Documents 表、specs/knowledge 索引表）替换为 **catalog discover / import / register / query** 职责；完整性改为 DB 查询，README 缺失不再是失败。
- 新增 `mstar catalog` 动词族（list、show、register、update、link、discover、import、export、reconcile）——动词与标志以 `--help` 为准。
- 新增 **registration journal**：snapshot/根 entry 写入与 catalog delta 经同一个可恢复操作发布（`catalog.registration-pending`，用 `mstar catalog reconcile` 收口），且 prepare 的 plan 把执行输入 pin 到某个 catalog revision。
- 新增 **可丢弃的执行/roadmap 投影**（migration 3），诚实报告新鲜度与诊断；新增 `withStoreRead` 读边界与 dashboard DTO。
- 记录跨 clone 限制：`store.db` 本地且默认 gitignored，仅凭 tracked 正文无法重建本地 catalog 历史，discovery 以显式 unknowns 报告。live 索引退役与激活归 cutover plan。
- 按 compass D18 落地 **capture duty**：确认的 finding 在确认当刻落为 `{HARNESS_DIR}/store.db` 的 issue —— 捕获只记证据，处置是独立的授权动作；同一 finding 再次出现追加 occurrence，而不是新开第二个 issue。
- **`mstar-project-governance`「Issue capture」成为唯一权威**（issue contract §6 逐字）：确认其结论的席位负责捕获 —— PM 席位，以及 PR-review 轮次 Stage 3 的 main agent；leaf audit/QC/QA 席位只回证据、不写 store。其余五处只做指针落点。
- `mstar-artifacts` 家族（`SKILL.md` + `references/status-and-residuals.md`）、`mstar-audit`（含 PR-review 参考）与 `mstar-review-qc` 的 residual register 表述改为指向 issue store，并在 `mstar-harness-core` 补最小交付循环句：register 是**迁移历史**，open item 是 store 的 **issue**，`mstar status tech-debt` / `mstar status findings-cleanup` 读 store。已退役的 register 写入动词（`mstar status backlog-register` / `backlog-close`）拒绝并指向 issue 动词；技能文不复述标志。
- Plan issue 变更仅使用已记录的 workflow coordinator envelope 或 ACTIVE coordinator reference，加上已获取身份和明确 plan 地址。已删除逐行身份及其历史 envelope alias 不授予权限。
- **Dashboard 行按所属 workflow 取数**（PR #266 评审 RV-1）：projection 的 plan/lease 行改用表自身的 `(workflow_id, plan_id)` 键匹配——同一 plan id 同时存在于 plan workflow 与 iteration workflow 时，workflows 视图与 iteration 执行 overlay 不再附着另一个 workflow 的 lease、状态、进度或 pin revision。
- **拒绝符号链接跨 harness 的 register 写入**（PR #266 评审 RV-2）：pre-activation register 经符号链接落到另一 harness 的 active/不可读 issue authority 时，由落点上下文拒绝（`project.register.retired` / `store.authority-unavailable`），三份执行副本（ZCode hook、omp gate、dsh store-authority）语义一致；双方都 pre-activation 时保留 §7 legacy register 路径。
- **目录导入不再留下静默前缀**（PR #266 评审 RV-3）：`importCatalog` 中途失败改以 `catalog.import-partial` 显式抛出，携带已应用的 receipt 与恢复指引——已应用部分是持久化的 journal 进度，用同一 operationId 重跑同一评审 plan 即可幂等收敛到完整 plan、恰好一次。
- **OpenCode 插件声明 Node 版本下限**（PR #266 评审 RV-4）：`@mstar-harness/opencode` 的 `engines` 在 Bun 之外新增 `node >=24.18.0`（`node:sqlite`），包内 INSTALL/README 同步写明该下限。
- 新增本地只读治理面板的 **DESIGN.md**：定义浅色主题令牌、四视图导航、证据与历史展示、可访问性，以及明确的空数据、过期和错误状态。
- 新增离线 `mstar report` 草稿生成器：仅使用调用方明确提供的字段，应用有限的 secret 脱敏模式，并要求用户检查；不会收集本地数据或提交 issue。
- 补充 CLI 与 MCP 报告用法、`absent`/`unknown` 值，以及脱敏计数的含义与局限。
- **Issue 写入改为仅基于 actor：**所有非 plan-scoped issue 写动词（包括 `link`）均直接记录到 store，不再要求 session envelope 或 workflow。
- Plan issue-add/issue-close 使用 workflow 的唯一 primary coordinator 与明确 plan 地址；plan/iteration 链接目标仍为标签，不构成独立权限校验。
- **工作流创建者信息保真。** 导入时保留工作流创建者身份；首次绑定仅允许创建者为 NULL 的工作流采用。
- **Plan provenance 按来源隔离：**只有 plan-scoped 写入能建立 scoped 成员关系；actor-only 链接保持 unscoped，历史 provenance 保持 plan-scoped。
- 依赖 origin 的 issue 读取会拒绝旧 schema，并提示使用公开的 `mstar store upgrade --operator <name>` 恢复入口。
- 移除过时的 `triageIssueExecution`、`closeIssueExecution`、`linkIssueExecution` engine 导出。
- 公开的 `IssueProvenance` 类型通过 `"scoped" | "unscoped"` 声明 `origin`，供类型化调用方使用。
- **Issue revision 冲突**现在会提供保留原命令的 `--operation-id`、`--actor` 与 payload、仅替换 `--expect <current-revision>` 的恢复说明；CAS 帮助仅对引擎实际执行 revision CAS 的 issue 动词显示（triage、close、waive、duplicate、supersede、reopen、link）。
- 新增带 revision 守卫的 `issue reopen`，可凭可审计原因重新打开终态 issue，并通过操作收据保证幂等。
- `mstar issue <verb> --help` 现在逐字段列出 payload 字段名、类型与条件必填性，直接派生自 `ISSUE_PAYLOAD_SCHEMAS`（如 `references (requiredWhen: resolved)`），取代含糊的 `Payload fields: payload`（#420）。
- Closure payload 的必填性现全程跟随**实际 disposition**：`--disposition` 覆写在解码层选择必填字段，静态传输 schema 将 disposition 条件字段保持可选，使 MCP/CLI 组合准入与 `assertClosureAuthority` 一致（#420）。
- **迭代登记现在写入 `phase-1-prepare` 并存储仓库相对的 `compass_ref`**：生产者把根内绝对路径规范化为契约形式，拒绝逃逸 harness 根的指针（含符号链接），新登记的 workflow 天然可修订。
- **Prepare 命令对遗留快照自愈而非死路**：`workflow show-prepare` 在阶段标签缺失或指南针指针为根内绝对路径时报告 `derived`，下一条普通 `workflow amend-prepare` 在既有锁内写中一并采纳——已存在的非 Prepare 阶段仍然拒绝且绝不改写，真实执行事实（lease、非 `Todo` 行）依旧先行拒绝。
- **Phase 1 的写入全部落在 gitignored 迭代 package**：§2.3 integration-worktree checklist step 7（经 `iteration-start` §6 进入）现在只 push 新建的 `spec_integration_branch`（`git push -u`；分支 tip 停留在记录的 base，从而满足 `phase-1-lock` 就绪检查——已 push 的 remote tip 等于 live integration HEAD，由 omp model-handoff 运行时校验）。Phase 1 角色写入 compass / plans / `<iteration-id>/` package（specs 在 `<iteration-id>/specs/`）——均为默认 gitignored 的本地工件；全局 `{SPECS_DIR}` 在 Phase 3 iteration-close 提升时写入，随 close commit 进入 integration 分支（Phase 3 §3.2 现承载显式 specs 提升步骤：compound 结构化重写**直接写入 integration worktree 中 tracked 的 `{SPECS_DIR}`**——`{KNOWLEDGE_DIR}` 提升同为 integration worktree 直写，主 checkout 只承载 gitignored 进程产物——由 §3.5 close commit 进入 integration 分支；同步骤补齐既有登记面：package `Promoted to:` 标注、plan `primary_spec` / `spec_refs` 与 compass 引用、catalog `register` / `link`）。`iteration-start` / `iteration-loop` 的 pre-commit checklist 更名 pre-integration checklist（loop 的 `phase-1-autonomous-start` todo 现以 compass lock + integration 分支已 push 收口），§1.6 链条与 writing-specialist corpus hygiene 收敛到迭代 package（`iteration-artifact-boundaries.md` / `iteration-corpus-hygiene.md` 同步同一边界），并删除各 plan-mode bridge（`_shared/plan-mode-bridge-core.md` 门禁 + 反模式行、`cursor.md` Phase 1 Plan-mode 门禁、`cursor-`/`omp-`/`kimi-`/`zcode-plan-mode-bridge.md`）中过时的 Phase 1 "commit"。
- **原型先行准备：** 交互式 Phase 1 反复更新留存的人话与图形 HTML 原型，当前设计明确确认后才编写正式产物；显式自主模式保留适合的 HTML/Markdown/JSON 原型供规划与追溯，不索取例行人类确认。
- **按需专业审查：** PM 复用原型阶段贡献，按剩余缺口选择 product-manager/architect；选中的审查角色真实串行执行，writing-specialist 最后必经，OMP readiness 按其有序完成收据验收。
- **移除失效的 `judgment review-advice` 命令路由**；judgment runtime 与 shadow-supervisor API 保持可用。
- 导出 judgment runtime、审计、评估器通道与 shadow supervisor API；通过 `@mstar-harness/judgment/shadow` 提供 shadow runner。
- **`@mstar-harness/judgment`**：新增分片级作者派发前隔离门（`author-gate.ts`、`author-sink.ts`、`scripts/author-gate.ts`），复用 shadow supervisor Docker 启动边界——在 Q2 分片派发前配置无工具作者输入、执行禁止路径拒绝探测、校验仅创建输出 sink，并记录监督方访问 transcript。
- **`@mstar-harness/judgment`**：新增座位级标注派发前隔离门（`annotation-seat-gate.ts`、`annotation-sink.ts`、`scripts/annotation-seat-gate.ts`），复用作者门 Docker 探测启动器——配置无工具座位输入（brief + 投影分片视图）、对禁止的 qualification 路径执行拒绝探测（另一座位、crosswalk、gold、sources、authoring、协议工件、tuner、模型输出）、校验仅创建标注 sink，并在座位不可达处记录监督方访问 transcript。
- **Judgment runtime：**在输入收集期间观察到 `jev_mode=off` 时会中止正在进行的文件和标准输入读取、阻止后续收集，并丢弃迟到的读取结果。
- **Judgment**：拒绝响应模型与请求的原生模型不匹配的 TypeSafe 响应。
- **修复校准 shadow 暂存**：引用文件、清单标识符和受限只读运行时资产现与 supervisor 契约一致。
- 注释投影测试改用生成的本地 fixture，不再依赖维护者专属的 qualification 证据。
- **修复 shadow receipt reconciliation**：强制核对必需回执，同时将冻结清单中遗漏的工作保留为未完成；不再拒绝有效取消处置，也不再将零工作运行误判为未完成。
- 在 PR 审查合成阶段记录**可选、有限的 A05 影子步骤**；评估关闭或不可用时，原有核证、语义去重、否决记录、计数和发布职责保持不变。
- 补充无账户组件演练指引和仅限合成数据的证据边界；组件收据不授予 Jev 工作量，也不能替代具名宿主/W5 验证。
- 修复 judgment 包中的严格 TypeScript 错误，并将声明输出根目录对齐到其 engine 导入路径。
- 修复新注册的 `test-judgment` / `test-commands` 任务首轮红榜：shadow-supervisor 禁闭用例探测其声明环境（Linux 平台、可列出 `/proc`、可写 `/mnt/output`——CI 任务预置 runner 可写目录），能力守卫在 CI 缺失能力时以点名原因红榜而非静默跳过见证；study 闭环用例改经 supervisor 公开受控 provider 输入与真实 mailbox 协议全平台执行（live provider 见证仍为显式记录缺口），并修复其中两个从未被执行到的断言缺陷（缺失评估证据字段、receipt 记账不平衡）；synthesis-pack 测试改为断言 `validatePack` 内容相等（`toEqual`），因为校验有意返回规范化的派生副本而非同一引用。study 闭环用例原先行使的容器/挂载隔离语义在本重写中不被行使（该测试任务未配置容器 worker 镜像/namespace 启动路径）；仍然验证的是宿主侧能力探测与响亮守卫，以及 supervisor 对有效请求的 mailbox 闭环和对失败或 run 身份不匹配 study 结果的 assessor 拒绝。受控邮箱集成测试放宽其 worker 轮询预算（1s→6s）、child 上限（2s→pilot 的 10s 上限）与测试超时：高负载 CI runner 的往返实测 1.1s 会超出旧预算，其见证的生命周期契约不变。
- **开发校准**将真正全新的冻结资格根目录识别为首次运行，并从最新的单次运行目录加载先前的清单和请求哈希，同时保留冻结身份校验。
- **冻结校验**现在会拒绝存在标注但缺少 gold 行的语料变体，不再静默排除其标签覆盖检查。
- **安全性：**移除基于调用方可控环境变量和文件系统形状的 worker CLI 认证。shadow runtime 仍会在收集 pilot/pack 前拒绝未经认证的 evaluator channel；在提供认证启动适配器前，worker 侧提交不可用。
- 新增 **`commands` 与 `judgment` 包的 CI 测试路由**：两个包清单现在声明 `test: "bun test"`，CI 以独立的 `test-commands` / `test-judgment` 任务运行这两个测试面，与现有按包任务并列。
- 修正包发布面、托管安装依赖规格、CLI 选项类型解码、宿主已安装 MCP doctor 路径、请求级 store 选择、子进程 stdin 策略与 dashboard 生命周期清理；CI 命令清单改为读取规范命令定义。
- 将 stdio MCP server 整合进 `@mstar-harness/cli`，以 `mstar mcp` 启动；宿主配置改为运行 `npx @mstar-harness/cli mcp`，并移除独立 MCP 包、宿主专属 bundles 和原生桥接。
- **MCP 健康检查改为校验宿主真实配置。** `mstar doctor` 的 MCP 检查现在验证各宿主实际的 MCP 配置文件及其 `npx @mstar-harness/cli mcp` 启动项（从 `command`/`args` 数组解析服务条目），取代已删除的 `build-info.json`/`stdio.js` bundle 探测，并拒绝低于各打包目标原生最低版本的运行时。`evidence.verify` 对不合格证据改为返回 `ok` 数据并附 `assessmentPassed` 标记，而非 `refused` envelope。
- **DSH 获得 Cordis MCP client 行。** dsh bundle patch 在插件行旁插入 `mstar-mcp` 行（`@deepseek-ai/dsh-mcp-client`，stdio `npx @mstar-harness/cli mcp`，serverName `mstar`）；`mstar-harness doctor --target dsh` 结构化解析 profile 的 Cordis 源（不受注释干扰），仅在桥接插件已安装时报 aligned。`spawnProcess` 将 ENOENT 规范为确定性的 `executable not found in $PATH` 错误；dev 命令相对路径参数按 `MSTAR_CLI_PROJECT_ROOT` 解析。
- 补充六个 JSON 宿主与 OpenCode 插件动态配置的 CLI MCP 启动路径，并记录 DSH Cordis YAML 后续接入；说明运行时前置条件、doctor 状态含义、host/session 边界及独立的已安装宿主验证边界。
- 记录 OpenCode V1 `@opencode-ai/plugin` 1.4.8 pin，并说明已移除全局 CLI 回退。
- 新增 `consumer-v1` 源/包清单生产者（`scripts/execution-consumer-manifest.ts`）：对每个消费者（engine、CLI、DSh、OMP、OpenCode、ZCode）记录规范构建输入闭包、生成输出闭包、入口点、确切的运行时 target 与下限、声明的能力，以及各包从仓库根 `skills/`、`commands/`、`agents/`、`assets/` 语料复制的指令树——复用既有构建布局，不引入第二套构建系统。`--write` 产出清单；`--check` 在不写入任何字节的前提下对照磁盘字节复核每一份清单。
- 生产者同时发布由聚合清单派生的逐消费者证据文档，使交接形态不可能与面向操作者的制品不一致。
- 装配包 Node 回归驱动构建 CLI 的 coordinator 注册、绑定、普通 source/configuration/progress 与精确重试，比较公开/store 事实、当前 consumer manifest 和已提交 ZCode hook 的 stdin/退出行为，不启动逐行 PM。
- 该回归明确写出它**不是**什么：没有原生宿主进程、没有已安装二进制、不 import TypeScript 源码。宿主入口点由生成清单一致性加一个「OMP 形状的 populated 数据库夹具」在已构建引擎世代上运行来覆盖。
- 已声明任一 harness 根规则（`.mstar` 或 `.agents`，含前导斜杠、否定或部分规则）的 `.gitignore` 属**作者所有**：scaffold、安装围栏与 `doctor` 完全不做改动——不追加、不重排、不去重、不规范化，文件字节保持作者原样。无关路径与单独出现的 `.mstarc` 条目不构成声明；自定义布局跳过行为不变。
- 在 engine path 模块新增导出谓词 `hasHarnessRootDeclaration(content)`：机械、只读的逐行扫描，可识别两种布局的根规则（含前导斜杠、否定与部分声明），且不引入 glob、转义或优先级语义。
- `validateGitignore` 现在对已声明文件在任何缺失条目计算之前返回 `gitignore.author-declared`，且不提出任何重写；文件缺失仍为 `gitignore.missing`，未声明文件仍报告其缺少的 canonical 条目。canonical 完整性成功分支已因不可达而退役——canonical 内容本身就是一种声明。
- **最小完整实现：**将 Ponytail 的受影响消费者与数据风险范围、首个完整可用方案的复用阶梯、易读最小解、保护措施保留、实际检查与未验证风险简报提炼到 `mstar-coding-behavior`，开发及运维角色仅补充 API/数据、项目组件与恢复方面的小职责；现有 preset 和 `simplify:` 约定保持不变。
- **证据驱动审计与审查：**在 `mstar-audit` 中强化预期负载与真实调用流推理、可达发现案例、有价值的回归测试缺口、按职责划分的最小修复，不改只读边界、范围预算、严重性或报告 schema。全库审计 prompt 传递权威预期负载与发现报告规则及发现模板；生成的 PR 席位 prompt 传递共享调查规则与关注透镜。`ATTRIBUTION.md` 记录三个钉选来源 skill、目标文件及完整上游 MIT 声明；不增加外部运行时 skill 或命令族。
- **执行回执载荷瘦身**：graph 级回执（workflow 创建、生命周期转换、terminal adoption）不再持久化完整 root graph，改为瘦身 envelope —— `{slim, token, storeId, epoch, operationRecovery?}`；这些行的 replay 改从 live data/token 对重新提供。单行体积变为小常量（由 bounded-size 测试固定），不再随项目 graph 增长；plan 动词、bind/recovery 与 catalog 回执保持字节原样，供解析它们的消费者使用。
- **混合回执形态已声明**：`result_json` 载荷按写入时版本化 —— 瘦身前写入的行保持完整形态并从存储字节 replay，瘦身后的行携带 envelope；`store execution restore-preview` 的三个面（engine 模块头、CLI 帮助、`docs/commands.md`）已声明该事实，混合形态造成的 inventory 差异是显式的。版本化仅向前兼容：旧引擎读到瘦身行会拒绝 `store.corrupt`，需恢复匹配构建。
- **执行回执保留**：terminal close 与 adoption 现在在同一事务内清理已关闭 workflow 的 `execution_operations` 回执；epoch-bump 清理语句固化"原地 epoch 推进不残留 replay 死行"的不变量。RUNNING workflow 保留全部回执（replay 与恢复证据不受影响）；单 workflow 累积按设计线性增长，由 #466 跟踪。
- **恢复预览声明回执差异**：`store execution restore-preview` 帮助、engine 模块契约与 `docs/commands.md` 现在声明回执保留是 backup-only `execution` operation 行的预期来源（restore 保留旧 epoch 回执行；replay 仅限当前 epoch），清理后的备份差异是显式声明的，不再无声。
- **notes 账本预期文档化**：`workflow-note append`/`coverage` 帮助与 engine 账本头部现在写明 append-only 增长模型与整文件读取成本（id 去重扫描、全文件 coverage 哈希）属契约行为。
- **发布工作流现在会把内联的 changelog 段落裁剪到平台正文上限。** `scripts/extract-changelog-section.ts` 新增 `--max-bytes <n>`：`Release prep` 传 `60000`（GitHub 拒绝超过 65536 字符的 PR 正文），`Release` 传 `120000`（Release 正文上限 125000）。4.0.0 规模发布行约 133 KB，因此 `gh pr create` 报 `Body is too long` 失败，Release 发布也会以同样方式失败。
- 裁剪落在行边界——绝不截断行或码点——并追加 `> Truncated at <n> bytes to fit the platform body limit. Full section: \`CHANGELOG.md\`.`；不传 `--max-bytes` 时输出与旧脚本逐字节一致。不可用的上限会被拒绝，并指明越界值与确切补救方式：非整数或非正值会报出收到的输入；若上限小到连它必须携带的截断提示都放不下，则会被拒绝并报出最小可用值——该提示是操作者指向完整 `CHANGELOG.md` 段落的指引。
- **`release:prepare` 现在拒绝 registry 已发布的版本。** 该检查位于版本选择点、任何 changelog 或清单被改写之前：目标版本若已存在于任一已发布 surface 上，则带恢复指引拒绝（换一个版本后重跑）；registry 不可读时打印明确的跳过行——读取有超时上限、并行探测共用一个截止时间，registry 挂起会退化为该声明而不会卡住发布。`release:validate` 的离线 tag 门禁仍不发网络请求。
- **`env-injection-seams-removed` 碎片现声明 `packages: engine`**（中文块置于标记之后），因此引擎变更被装配进 `packages/engine/CHANGELOG.md`，不再进入根 changelog。
- **`INSTALL.md` 新增 3.x → 4.x 升级章节**：plan-PM 产品路线移除（唯一 workflow coordinator 通过普通 prepare/progress/issue/complete 推进行）、无参数的 `/iteration-drive`，以及逐宿主刷新表——插件安装器会复用已有 checkout、marketplace 或 linked 树，因此各宿主的 3.x 副本须显式更换（Codex 需拉取共享 checkout、执行 `codex plugin marketplace upgrade` 并重新复制 agent 文件；omp 需先重建共享 checkout 再重新 link；dsh 与 Kimi 经各自插件管理器重装）——并以发布版 CHANGELOG 条目为完整清单。
- **Release prep 与 Release 改为经一条自准备命令做类型检查。** `bun run typecheck` 现在自行构建其解析所需的 workspace 声明产物（`typecheck:prepare`：engine → judgment → commands），不再依赖各调用方自己维护的步骤顺序——该顺序在 CLI command-adapter 切换后漏改，导致 `Release prep` 一直因 `Cannot find module '@mstar-harness/commands'` 失败。
- 删除 `ci.yml`、`release.yml`、`release-prep.yml` 中重复的声明构建步骤；前置链现在只有一处实现。
- **完整移除应用层文件/目录互斥锁**，不引入替代互斥协议。保留 SQLite 原生事务/CAS、授权及真实 workflow integration ownership；普通笔记与文档不成为权威。
- **Workflow notes 改为普通追加日志**：重复 ID/提交再次追加，一次带 LF 边界的 `O_APPEND` 写入在失败时保留其他写者字节，容错读取越过不完整记录，回执仅返回笔记 ID，不承诺 accepted-operation 回放。已获准追加可在之后 session 撤销后完成；记录不代表当前执行权威。原生设备/inode 观察在追加期间发现目标替换时拒绝；这不是互斥，也不阻止之后的外部轮转。
- **生产 note、catalog purge 与 execution restore 不再读取已删除的测试控制环境值**：工作目录中的 `.env` 无法执行测试脚本、截断无关文件、暂停生产操作或选择 recovery 故障注入。失败及交错写入的注入仅存在于测试套件。
- **Dsh host 状态使用现有 control-root 数据库**保存事件、已接受来源身份、扫描下界、绑定与最新状态发射，不再使用 JSONL tail/index/cursor/cache 权威或文件压缩。Dispatch、settle 与 workflow-verdict 证据遵循选中的逻辑 workflow ID，绝不使用目标目录 basename。ACTIVE 权威建立前原生会话日志继续记录，持久化不可用如实提供 init/upgrade 恢复；engine-status 读取保留原生拒绝原因，并区分真实定址无记录与 authority 缺失、staged、损坏和 schema 拒绝。旧绑定导入拒绝已绑定其他 cwd 的同一 session，同时保留同一配对的回放和现有显式跳过恢复。
- **旧 Dsh 导入保留仅存于 tail 的回放身份**，并通过 no-follow 文件描述符读取来源文件；相同原生回放保留原事件，身份相同但字节冲突时拒绝，被替换为符号链接的文件不被跟随。
- **旧执行状态经 `store upgrade` 直接导入**，保留原始 v1/v2 来源字节；退役独立 `mstar migrate` staging 与内部 status/snapshot writer，引擎 `ArtifactKind` 仅保留 `review | json`。Active standalone v1 lift 必须按原 workflow ID 各提供一个定址 `--delivery` JSON 对象，支持同一来源重试时声明不同交付意图，在执行登记前验证；kind 不推断，不适用的声明明确拒绝。声明拒绝时 store 初始化可能已提交。现有 Dsh 跳过确认可恢复未登记且使用符号链接的 Dsh 来源，包括以 `--ack-skip-dsh dsh-workflows` 跳过整个 `workflows/` 根，不跟随链接也不修改链接/目标字节；已登记的执行来源继续执行 containment/no-follow 检查，不允许由 Dsh 跳过确认丢弃。数据库备份生成一致原生镜像；restore 在同一 live 数据库内以事务替换全部权威域并提交新 epoch，不冻结或回滚普通文件。已提交的 restore 不因可选文件回执副本写入失败而误报失败，而是返回 `recoveryReceiptPath: null`；仅在原生 store generation 证明未提交时清理本次自己的安全镜像，权威已变代或无法读取时保留镜像。新建 store 的失败区分未发布的文件系统故障与已发布但无法打开句柄的 store，并提供各阶段对应的公共恢复路径。
- **不安全的已登记来源与原生 ID 冲突有明确导入恢复路径**：可选 `--ack-skip-workflow <id...>` 仅跳过点名且被拒绝的执行导入，与 Dsh 数据丢弃分别确认；保留来源、链接、目标字节及现有原生行。未知或不构成冲突的确认 ID 优先于已登记不安全来源报 usage 错误。回执明确列出失去的导入；默认 no-follow 与普通路径的真实 containment 保留，不伪造恢复运行。
- **嵌套执行来源的拒绝沿用同一 workflow 确认恢复**，包括符号链接或非普通文件的 snapshot。旧 status、snapshot 及 session 字节通过 no-follow 且身份校验过的描述符读取；session 验证使用已读字节，不重新打开路径。已 checkpoint 权威的回归验证不再等待垃圾回收，也不把 SQLite 清理时机当成断言。
- **旧来源叶子改为非阻塞打开**：登记叶子若为 FIFO 等特殊文件，按类型拒绝并给出恢复路径，而不是挂住命令；同一次运行中可判定的同源来源仍然正常导入。v1 的 `iterations/<id>/delivery-compass.md` 叶子同样走这条有界、带类型检查且不跟随链接的读取，否则该路径上的特殊文件仍会挂住命令。
- **v1 转换消费已校验的 register 字节**，不再按路径二次读取 `status.json`，因此分类与转换出的行来自同一次描述符校验过的读取。
- **store upgrade 回执绑定被导入的来源**：来源摘要纳入请求身份，因此同一 `operationId` 配上改动过的旧字节会冲突，而不是用一份描述本次从未导入字节的回执作答；输入未变时仍回放保留的回执。
- **已确认跳过的 disposition 只描述被拒来源、不推断原因**：嵌套来源跳过不再声称其（真实且在根内的）所属目录不安全；具体原因由逐项 reason 承载。
- **两处来源摘要一律按码点排序，绝不受进程 locale 影响**：同一批旧字节在不同机器、locale 与 ICU 版本下保持同一身份，同输入重试不再被误判为 `execution.operation-conflict`。
- **v1 compass 拒绝给出三条受支持出口**，且竞态换入的链接与静态链接同样按名拒绝：替换为普通文件（保留该 iteration 归组）、移除它（那些 plan 转为 standalone 行），或显式选择不导入任何旧来源（`store init --harness <new-empty-control-root>`，既有数据不动）。描述符还会与探测结果校验身份，换入的普通文件无法贡献其字节。
- **发布竞态下 upgrade 重试仍然有效**：输掉 `initializeStore` create-only 发布竞态的 upgrade 会被指回 `store upgrade`（其旧数据导入可能未完成），而不是收到本应属于 `store init` 的「不要初始化或迁移现有 store」提示。
- **已枚举的历史 chunk 消失即拒绝**：DSH 导入不再把该 `ENOENT` 当作「该 workflow 没有保留历史」，因此消失 chunk 中的身份不会被静默跳过；历史目录确实缺失时保持原行为。
- **probe 之后发生变化的 v1 compass 即拒绝**：类型探测已观察到该 compass 后，若它在读取前消失或被替换为链接，按名拒绝而不是当作缺失（否则会静默改变该 iteration 的 plan 归组）；非普通 compass 的拒绝同时给出两条受支持修复：替换为普通文件，或移除它并把那些 plan 转为 standalone 行。
- **畸形的 v1 plan 行可按 id 跳过**：某个 v1 lifecycle 的行无法导入时，以该 lifecycle 自身作为被拒来源，可用 `--ack-skip-workflow <原 id>` 跳过，与畸形 v2 snapshot 一致；一处 agent 写的坏行不再阻塞其他有效 workflow。
- **根 `status.json` 的 `residual_findings` 如实披露而非丢弃**：v1 转换给出确切条数与受支持路径（项目 register 文档 `projects/<id>/residuals.json`，或 issue 动词），旧字段原样保留。
- **upgrade 的恢复文本与帮助列出完整跳过词汇**：面向机器的 DSH 恢复同时给出 `--ack-skip-workflow`（针对本次已提交的 id），命令描述列出该确认接受的每一类来源。
- **被拒的旧来源始终可按其 id 跳过**：已登记 snapshot 的 plan 行缺失、重复或无法转换时，改为以该 workflow 自身作为被拒来源（默认拒绝文本给出 `--ack-skip-workflow`），因此一处畸形行不再中止整次 upgrade，也不阻塞其他健康来源导入。
- **不承载任何来源的 `workflows/` 条目按缺失处理**，不再是冲突：根下没有登记项时，普通文件（或其他非目录）不再中止 upgrade；根下有登记项时仍保留原有按来源拒绝。
- **upgrade 回执绑定它实际消费的字节**：每个来源哈希取自产出该行的那一次描述符读取（v1 的 compass 读取同样在读取处记录），摘要不再二次打开同一路径；执行导入已提交后发生的 DSH 拒绝，会同时列出其宣称重试所需的两个确认。
- 退役的 `mstar migrate` 现识别原 delivery/branch 参数后返回明确的无写入拒绝。旧状态与 Dsh workflow 选择诊断现指向 `mstar store upgrade --operator <name> --harness <control-root>`。
- **catalog purge-registration 仅结算原生执行 journal**，不读取、不哈希、不改写记录的 snapshot：失败 producer 的来源字节原样保留，编辑过的文档不再阻塞 journal 清理。记录摘要仅作为 receipt 的历史失败证据，绝非对当前文件的重新认证；身份、generation、catalog revision、ACTIVE 与已记录 receipt 回放守卫均保留。
- **新的 store 发布先同步父目录**，再删除 fallback 镜像。同步失败如实报告已发布的部分结果，保留可读数据及 fallback，并支持通过同一公共 upgrade 入口恢复。
- **里程碑机制**落进项目存储：`mstar milestone add|update|assign` 在 store revision CAS 下写 milestone 元数据与唯一的 issue 关联；只读 `list`/`status` 提供 open / resolved / other-retired rollup。交付是显式状态变更，要求至少一个关联 issue 且零 open。
- **组合式路线图面**：`mstar roadmap export`（JSON v2 / 分组 Markdown）与 roadmap 仪表盘在保留 Direction 的同时渲染 milestone（目标、状态、关联 issue、计数）；无 Markdown 正文也可用，且从不修改 milestone 记录。
- **治理措辞**改为引用 milestone：Durable Roadmap Gate 接受 milestone ID + 关联 issue 的 acceptance / owner / dependency / trigger 证据；退役的 `roadmap.md` stub 仅作历史 / 导入传输。
- **项目路线图权威**现为项目存储记录，而非实时 `roadmap.md`：CLI、仪表盘和 dsh 读取同一正文；已知项目无路线图时明确报告缺失。
- **路线图编写**采用只读导入预览与审核后应用、受版本保护的整份替换，以及 Markdown/JSON 传输导出。初始化仅登记 `_default`，不写路线图 Markdown；遗留文件仅作导入候选或历史。
- **迭代收口**读取存储中的路线图，导出独立候选并按已观察版本替换，不再编辑实时项目路线图文件。运行时指引统一指向项目治理规则。
- 修复路线图 CLI 发现、导入预览往返、仪表板缺失状态处理及旧版路线图迁移披露，且未创建第二内容权威。
- 当忽略文件可能丢失时拒绝清理 worktree；刷新已提交的 hook bundle 及迁移/脚手架预期。
- 修正路线图仪表板与项目汇总的缺失提示，并更新迁移 6 的测试预期。
- dsh 从 store 权威读取项目路线图里程碑，并在面板中披露缺失、部分与不可用的路线图覆盖。
- 恢复路线图视图中的目录事实，修正空项目汇总提示，并在成功的 JSON 迁移输出中保留步骤列表。
- 新增只读本地看板：`mstar dashboard` 仅在 `127.0.0.1` 上（仅回环绑定，无 bind 选项）提供 issue 列表/详情（含真实记录历史）、workflow / iteration / roadmap 视图，以及一张累计捕获 vs 退役的 issue-flow 图表；数据源为 issue store 与惰性刷新的执行/roadmap 投影。看板不做任何变更；未知历史日期会被披露并单独计数，store 之前的桶标记为 register history，issue-flow 图表附带可访问的数据表格。
- **Dashboard roadmap 改为里程碑看板**：roadmap 页面按 store 的 ordinal 顺序为每个里程碑渲染一列，列内即该里程碑已关联的 issue 条目（mono id、disposition 徽标、存储标题），取代原先的纵向卡片列表。项目的未分配 issue 以显式命名的尾列呈现；在没有里程碑的分支上也会写出计数，不会静默丢弃。
- **Direction 降级到看板下方**：内容权威的 Direction 与存储的历史文档改为看板下方的折叠区块，各自保留标题与原有“内容权威 ≠ 里程碑数据”的措辞。Catalog 事实与 store/projection 新鲜度区块保持不变；roadmap 读取被拒绝时仍渲染其通知——既不渲染空看板，也不进入"无里程碑"状态。
- **Dashboard roadmap 入口改为 projects-first**：不带 `?project=` 打开 `#roadmap` 时列出全部 catalog 项目（标题、id、生命周期、open issue 数），每项链接进入该项目的只读 roadmap，取代原先"手动改 URL"的死路。
- **新增 `projects` dashboard 读视图**（端到端）：engine `DashboardView` + `ProjectListDTO`/`ProjectListItem`（对 catalog 表的完整、刻意不分页读取，含 open issue 计数）、零查询参数的 `/api/projects` 传输路由，以及重新生成的离线 dashboard 资产包。
- **门禁路径解析在引擎里单源化**：`@mstar-harness/engine` 现在拥有落点解析器（`landedPathOf`，链式形式）与大小写折叠的权威命名/分类，OpenCode v1、OpenCode v2、omp、dsh 与 ZCode 写门改为导入它，不再各自保留手工副本。这些副本已经漂移——四份只跟随一跳符号链接，而 v2 跟随整条链——因此两跳别名链指向 harness 权威文件（`store.db` / `-wal` / `-shm`）时能绕过门禁。现在所有门禁都解析完整链接链（8 跳上限，环形/越界以 `write.symlink-resolution-refused` fail-close 拒绝），大小写变体权威名在各宿主分类一致；各宿主保留自己的拒绝外形 (#442)。
- 历史 R3（3 次调用，通过）和中间 R4（initialize 基础设施错误，0 次调用）证据仍分别保留在各自运行目录；R4 发生在 initialize 响应修复之前。
- 已在完整 SHA `3c0f0eea8c9f6298d701e472da81f2a8ffd8de73` 上，将当前验收证据刷新到 `eval/r5-guess-path/`：本地构建 CLI 的 stdio MCP 猜测路径记录 3 次调用（近似错误工具名、目录恢复、修正后的调用），判定通过，run/report 退出码均为 0。
- 使评估驱动可在任意检出中运行：从 `import.meta.url` 推导仓库根目录，支持 `MSTAR_SKILL_EVAL_REPO_ROOT` 和 `MSTAR_SKILL_EVAL_DURABLE_DIR`，并记录当前完整 SHA 与已构建 CLI 身份 / 帮助哈希。克隆后运行 `bun run --cwd packages/cli build && bun scripts/skill-eval/run-bounded-resolution-real.ts`。
- **模型遵循情况仍未验证（脚本化客户端，未调用 LLM）**。
- 将 skill-eval 闭包清单重新冻结到可达的 `origin/main`（`c42c16b4`）：此前 BASE 版本在历史改写后已不可达。BASE 树文件哈希现与该可达版本一致，当前字节哈希继续固定。对于在此 BASE 中已不存在的锚点，检查用于防止重新引入，而非证明其历史删除。当前文件包含 35 个测试；历史上的 37 个测试数不是修复后门禁的要求。由于 CI 不执行 `scripts/skill-eval`，此闭包检查仅通过手动本地运行执行；漂移或重新引入只会在本地运行时被发现（#357）。
- 在 `AGENTS.md` 新增**容错与可发现性优先**工作规则：agent 执笔的修改必须可经公开操作修正；除最小 required 集外参数一律可选且带安全默认；能力必须可从 `--help` 与拒绝文案发现。原则锚点：#365。
- 新增维护策略：任何面向用户的拒绝都必须说明**实际原因**，并给出可通过**受支持且已文档化**的接口执行的确切恢复步骤。没有配套恢复的门禁、让操作者无事可做的拒绝、以及用通用"blocked"文案掩盖已知原因的写法，均属缺陷；新增硬性限制必须同一次变更带上恢复方案与测试。
- 新增**架构师的消融式设计最小化纪律**：若移除候选组件不会破坏已确认且明确具名的需求（含已批准的长期目标态或已记录的非功能约束），则删除该组件；为每个非显然必要的保留组件记录一行证据。最小设计仍须对齐长期目标状态，而非临时补丁。
- 授权**裁剪架构输出模板**：在 Prepare & Plan 和 Architecture Spec 两类输出中，将不适用于当前任务规模的章节标记为 `N/A — <one-line reason>`，不编造填充内容；实现层操作指引引用 `mstar-coding-behavior` § Decision Rules。
- **独立编码行为技能：** 将 `mstar-coding-behavior` 压缩为围绕原始用户目标、第一性原理、奥卡姆剃刀/YAGNI、根因修复及定向证据的工作流；移除强制 harness 加载、重复模板与引擎预检，保留精简的依赖论证、受限解法标记及按需工作流权威引用。
- **Agent 产品设计：** 优先保证命令与恢复路径可发现、必要输入最少且默认安全、公开操作可修订、错误与部分结果保真；禁止臆测功能和门禁，同时保留必要安全护栏。
- **精确加载例外：** 仅豁免名称完全匹配的 `mstar-coding-behavior` 的强制 Load Order/core-first 校验；其它专题及角色 hub 校验保持不变，将既有加载文案对齐精确身份例外，补充行为回归并同步 Cursor PM 路由场景。
- **行为导向的漂移检查：** 删除会把正常技能精简误判为失败的全仓文档数量及加载文案锁定测试；保留无效命令回归、真实加载顺序行为检查和实际语料校验，不重新锁定偶然的数量或措辞。
- Plan 模板采用三种直接 coordinator 完成路由：迭代证明实际串行集成；standalone development 证明登记 source 并保留交付尾段；standalone report-only 在 Done 前记录匹配策略履行，不虚构 Git/PR。
- 更新 `mstar-artifacts/templates/plan.main.md`（Engine lifecycle 块）与 `mstar-artifacts/references/plan-quality-bar.md`（第 8 条 Engine lifecycle ownership）以与权威契约保持一致。
- 稀疏意图动作在无歧义时推导已获取身份的 coordinator 自身 context。显式 scope/token/operation 约束仍校验；缺少 source 事实使用可修订 prepare，不逐行 bind/claim 或强制通用修复链。
- 用动作局部语义替换 `mstar-use-cli` 中"拒绝即无变更"的决策规则：拒绝的提交状态以回执为准——引擎协调的 plan 路由拒绝是事务性的（不写任何行、回执或计数器），动作局部部分回执保留已提交的组件，且只重放文档记载的剩余动作；过期显式令牌通过重读后以新令牌重试恢复。
- 删除了"参数解析器可能因缺失必需参数而退出码 1"的过期决策规则：对当前构建 CLI 的探测表明，缺失位置参数会以 usage 信封（`command.invalid-input`，退出码 2）应答。
- 将 `mstar-use-cli/references/preconditions.md` 的活跃路由身份与令牌指导对齐到已验证传输：CLI/MCP 传输不携带环境身份，独立获取的调用方身份以动词自身的 `--session-id`/`sessionId` 按调用提供（绝不读自会话文件，绝不由会话引用携带或推导）；plan 变更仅在显式约束时提供执行令牌——省略时引擎从计划自身的读取推导当前令牌——而全新活跃绑定与 workflow 级活跃写入（registration、evidence）须自行提供完整执行令牌：前者连同独立获取的会话身份、workflow 与调用方自有的 operation id，后者连同显式 expectation、operation 与主会话身份（evidence 另须其 session reference）。
- 将 `mstar-use-cli/references/plan-and-workflow.md` 对齐到同一传输：plan 变更仅在显式约束时提供执行令牌（省略时引擎推导），workflow 级写入与全新活跃绑定仍以 `--expect` 提供完整执行令牌（预激活绑定保持免令牌）；每次活跃调用都提供独立获取的 `--session-id`/`sessionId`，因此 plan 变更省略 `--expect` 与活跃路由携带 `--session-id` 不再是 usage 错误，"拒绝即无变更"的笼统声明改为动作局部提交状态语义。
- 使其余 `mstar-use-cli` 参考与探测行为一致：`checks-and-lints.md` 删除解析器退出码 1 的附注（缺失必需参数以 `command.invalid-input`、退出码 2 应答），`status-and-registers.md` 的 plan 范围 capture 条目改为相同的显式约束令牌规则。
- 将 **harness 技能语料与迭代命令**对齐 ACTIVE `store.db` 执行权威：workflow/plan 行、root register、lease、session 与分支锚点均以 store 为载体；root `status.json` / workflow `snapshot.json` / `sessions/*.json` 指令仅保留为显式标注的激活前或无引擎回退。
- 用 **store issue 与 catalog 动词**（`mstar plan issue-add`、`mstar issue add`、`mstar catalog discover/import/link`）替代已退役 residual register 与 README 登记义务，保留 append-only workflow notes 与 authored plan/assignment 面，并删除 `mstar-iteration` 中重复的 lease 协议正文。
- 澄清 `mstar-conventions` / `mstar-artifacts` 中 store `init`/`upgrade`/`activate` 与激活前 bootstrap 模板的分工，补齐 `mstar-use-cli` 命令族与执行拒绝码索引，并将 findings-cleanup 语义集中到 artifacts 权威。
- 将 `.cursor/skills/mstar-routing-eval/` 门禁 fixtures 同步到该拆分：ACTIVE 用 store 事务 / execution lease 仲裁措辞，文件 flock 场景显式标注 pre-activation（case ID 与期望路由不变）。
- 让 `mstar-compound` **只拥有 compound 步骤**：`mstar-compound/references/compound-workflow.md` 顶部以一行接口边界声明"触发时机 / cwd / 写入面 / 记录面属**调用方**流程，由调用方自身声明并引用本步骤文件"。compound 侧不再复述调用方上下文（integration worktree、compass 摘要、workflow delivery 记录、PR head 时点），消除反向依赖及其第二维护面。
- `mstar-iteration` Phase 3 §3.2 改为引用步骤 SSOT，并把迭代调用面作为自身声明保留；单 plan 交付尾段在 `mstar-roles/references/project-manager/plan-management.md` 引用同一步骤文件，`mstar-harness-core` 与 `mstar-conventions` 补上指引。
- 移除 compound 侧残余的调用方注册表：接口边界句、生命周期集成段、`description` 与 package 盘点前言不再点名调用方文件或其 gate 标签。依赖保持单向 —— 调用方指向步骤文件，compound 只拥有步骤，不持有"谁调用我"的信息。
- **L1 worktree 所有权：** 检查驻留状态时忽略声明为已记录主工作树分支的计划行；真实所有权冲突会指出所属 workflow 与计划。
- **计划准备：** 禁止任何计划行使用控制检出的当前分支（包括仅报告工作流）；无法解析该分支时也会安全拒绝。
- **L1 worktree 检查**现在从 ACTIVE 执行权限图派生 workflow、plan、lease 和生命周期分支输入，不再读取已退役快照或扫描兄弟快照。
- **同级 worktree 根目录**：feature/L2 worktree 与 `pr-review worktree-setup` 的默认位置改为 checkout 外的 `<parent>/<repo>.worktrees/`。仓库根目录为 Git top-level 的 realpath；仓库内 `.worktrees/` 仍是合法的手动或覆盖位置。移除默认创建流程对 `.git/info/exclude` 的追加，因为仓库外的位置不再需要它。
- **约定对齐**：更新 skills 与 `AGENTS.md`，统一教授同级根目录约定，避免仓库扫描或编辑触及 linked checkout，并使权限指导不依赖 cwd 或未经验证的 glob 解析语义。
- 新增**承接方侧 worktree 检出门禁**：Assignment 含 `Worktree path` 时，leaf 角色须在首次仓库写入或提交前 `cd` 到该目录并用 `git rev-parse --show-toplevel` 校验检出根一致，并在 Completion Report 回报 `Worktree path used`（绝对路径）——修复 subagent 继承宿主 cwd 而误写 primary checkout 的缺口。
- 更新 `mstar-branch-worktree`（可写角色执行规则 + 回报要求）、共享块 `mstar-roles/references/_shared/leaf-executor-core.md` Git NEVER 段，以及 `frontend-dev` / `ops-engineer` 角色文件，与既有 `fullstack-dev-shared.md` 指令对齐。
- 修复停止和失败（终态取消）的注册被新注册取代后的 worktree cleanup 归属判定：终态 owner 不再导致共享 worktree/branch 被误判为 foreign。真实存储 dry-run 现在会将已合并的 worktree 规划为移除；分支删除仍须等 worktree 移除后重新规划。
- **更可靠的工作树回收归属：** 完成计划时，在释放租约后仍保留其准确的分支与工作树路径。回收也可从有效的已完成 Done 行交接记录恢复归属；可解析但无效的快照会将交接资源保留为保护性、非终态元数据，但绝不授权删除。除非显式忽略，否则无法读取的快照会阻止删除。执行回收时，在移除延后处理的集成工作树后重新规划，再删除因此解除检出的分支。归属冲突仍拒绝移除。
- **忽略文件的回收：** 仅有被忽略文件时，工作树不再被判为脏。执行符合条件的移除会删除这些文件，且 Git 不提供恢复保障；已跟踪改动和非忽略的未跟踪文件仍阻止移除，回收绝不强制执行。

### Added

- 新增 **`@mstar-harness/opencode-v2`** —— OpenCode **2.x** 原生插件包，基于锁定的 `@opencode/plugin` **2.0.26** SDK 编写。经 V2 原生 editor 接口注册同一套打包的 `mstar-*` skills、角色 agents 与 iteration commands；其 `write`/`edit`/`subagent` 门禁通过类型化 `Tool.Error` 通道**真正拒绝**（V1 包"无拒绝通道、仅告警"的限制不适用于此）。`patch`、`shell` 与 Code Mode 仍为明确的不承诺面；installed-host 行为未经验证。
- `mstar init --target opencode` / `doctor --target opencode` 现为**代际感知**：`--opencode-generation <v1|v2>` 始终优先；真实安装否则探测 `opencode --version`（主版本 ≥ 2 → `@mstar-harness/opencode-v2`，1.x → `@mstar-harness/opencode`）；探测失败以该 flag 作为恢复方式拒绝——没有静默回退到 v1；`--dry-run` 跳过探测，未解析的代际以注解如实呈现而绝不猜测。配置 markers 仅作一致性护栏。
- V2 配置写入集不触碰 V1 键并保留用户取值：复数 `plugins`（owned-slot 去重）、仅在调用方提供时写入 `agents.<role>.model`、非破坏性合并 `mcp.servers["morning-star"]`、`$schema` 只保留不发明。
- 文档：新增 `packages/opencode-v2/README.md` 与 `INSTALL.md`、OpenCode（V1）包文档的双代际指针、`mstar-host` OpenCode 参考的 V2 章节，以及根 README 安装行。

### Breaking

- **破坏变更：完整移除 plan-PM 产品路线。** 唯一 workflow primary coordinator 通过普通 `prepare`、`progress`、`issue-add`、`issue-close` 与直接 `complete` 推进行。逐行 session/role/claim/bind、sealed Assignment 准入及 handoff/accept/return/integration-start/integration-accept/reconcile/repair/release 协议删除，不留 alias 或移位转交链。保留 coordinator bootstrap/resume 与明确停止的 workflow coordinator 恢复。
- **Iteration drive 仅无参数调用。** `/iteration-drive` 在 boot 前拒绝全部非空输入；旧 scoped flags 不会静默变成整个迭代授权。OMP 移除额外 primary 设置、容量/终端传输与 launch journal；保留原生 leaf 派发、有界 bind/checkpoint/只读 history 观察器。Model-handoff 行为不变。
- **普通可修订配置。** Source branch/worktree metadata 与 QA/cleanup 经 prepare 配置，active 时仍可修订。默认 mandatory QA 与 allow-residual cleanup。有效 metadata/defaults 不要求仪式化 prepare record 或冻结 plan/Assignment 字节。保留 transaction、CAS、精确请求收据、明确授权、L1/L2 隔离、SDD、QC 三审与 QA。
- **三种完成义务仍不同。** 迭代 complete 验证已实际执行的串行双亲合并及干净登记 integration checkout，保留父级 compound/PR/核实合并/close，不建子 PR。Standalone development 验证登记 source，不走迭代集成，保留自身交付尾段。Standalone report-only 消费 Done 前明确记录的匹配策略履行，再凭证据 close，不虚构 Git/integration/compound-before-PR/PR。Complete 仅释放适用集成排他、保留归属，精确 replay 不改时间戳；不执行或重复 Git merge。
- **明确 authority 与历史切换。** 已选 store root 不再重新发现：缺失或空 `--harness` 目标不会打开另一个 ACTIVE store，拒绝后仍可经公开 store upgrade 恢复。Schema-8 退役要求完整 operator-stop attestation 并保留业务来源；导入的已完成归属使用当前 metadata/completion，不保留 plan-PM handoff 读取路线。
- **Authority、阶段与 retained track 修正。** ACTIVE authority 拒绝先于无效 plan-read 参数校验；已记录的数值 progress 参与迭代阶段推导。FILE worktree check 保留所选行的 track 归属，并公开携带明确 control root、使用已观察 revision 的普通 progress 恢复，不清除活跃 track、不放宽 checkout/identity 保护。
- **策略与宿主一致。** Canonical skills、commands、templates、routing pressure data、有界评测 dispositions 与 README pairs 在所有宿主使用同一直接路线。DSh 保留 row metadata 的真实可写 scope 检查及现有公开拒绝码，不再检查逐行 holder。退役已替代的未发布 seal/admission/stopped-plan-owner 碎片，保留无关 issue/transport/model-handoff 行为。
- **审查席位最小权限。** 删除 QC 三席及 code-reviewer 薄壳对已删除逐行 lease verifier 的精确/通配 Bash 授权，不以集成/业务变更或 build/test 权限替代；角色仍保持薄壳，既有审查边界不变。
- **Report-only 策略证据保持幂等。** 履行记录在两条传输上仍是授权 `Done` 的依据：完成后重新指向证据引用以同一稳定码拒绝，完全相同的重录则为无副作用的幂等操作；development 尾段仍只在写入期发生。
- **直接完成仍正向校验完成行的一致性。** `Done` 的 standalone 行须符合声明的完成类型及适用的 integration/无租约约束，不能用其他状态标签绕过。此前 `validateStandaloneCompletedCoherence` 的 handoff 状态漏洞可通过改写一个词绕过 integration 污染、`integration_worktree_path` / `branch.integration` 与无租约检查，让 close 在 handoff 仍为 `accepted` 时写入 `completed`/`ended_at`、注销根条目并通过 phase 6；直接路线保留完成一致性，不恢复已退役的 handoff 读取器。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/opencode-v2`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 4.0.0**。

## [3.11.2] - 2026-09-19

### Harness

- 协调者模型交接的 arm 时点前移至**方向锁定**：新迭代现于方向锁定之后、Phase 1 初稿撰写之前武装 `@slow`，不再在 workflow 登记之后 —— 因此 arm 恒走未登记保留路径，这既是新迭代的预期状态（无 register 行、无快照、无 compass），也不再是推迟该调用的理由。arm/fire 逻辑、拒绝码、权威推导与工具 schema 均未改动。
- 共享新迭代 anchor 由 `iteration-entry` 更名为 **`direction-lock`**，carrier 移至 §1.2 尾部：anchor 现于方向锁定之后、compass/plans 初稿撰写之前触发，三条 Phase 1 入口路线在该边界绑定 —— 交互路线在锁定与初稿之间以独立步骤执行，autonomous 与宿主 Plan 路线经各自 pre-commit 清单携带同一要求。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.11.2**。

## [3.11.1] - 2026-09-18

### Harness

- **OMP 上宿主会话身份现在能到达引擎**：`@mstar-harness/omp` 的 model-handoff 扩展把本会话的每次 `bash` 工具调用改写为携带 `MSTAR_HOST_SESSION_ID` —— 同名调用方取值被覆盖、仅限 `bash`、宿主会话无 id 时不注入，且无引擎／harness 写入、无通知、无状态 —— 而新绑定的 `mstar plan bind` 按 **`--session-id` → `MSTAR_HOST_SESSION_ID`（trim 后；空白视为缺失）→ 引擎生成 id** 解析身份，使引擎 session id 与宿主 session id 成为同一标识，供 readiness 与 start-authority 比较使用。生成默认值与所有比较均不变：关联缺失或属于他人时照旧拒绝（readiness 的 `binding-invalid` 码、既有 start-authority 码），`--resume` 从不重新标识 —— 会把 `--session-id` 作为用法错误拒绝。
- **`bindPlanSession` 在两种新绑定形态上采纳调用方提供的 `sessionId`**（coordinator 与 plan scope），未提供时保持 `randomUUID()`。该 id 即会话信封文件名，按角色限定为 `{WORKFLOW_DIR}/<workflow-id>/sessions/<role>-<session-id>.json`（`<role>` ∈ `coordinator` / `plan-pm`）—— 因此同一宿主会话可以在同一 id 下同时持有同一 workflow 的 coordinator 信封与 plan-pm 信封 —— 并因此按单一安全路径分量校验（非空、无分隔符、非 `.`/`..`、至多 128 字符），不合格者在任何写入之前以新增的 `coordination.invalid-session-id` 拒绝；重复使用的 id 仍由信封独占创建以既有 `coordination.session-mismatch` 拒绝。
- 更新 `skills/mstar-host/references/omp.md`，补上 anchor 侧的会话身份关联契约。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.11.1**。

## [3.11.0] - 2026-09-18

### Harness

- 全代码库审计报告现以 Coverage 表收尾：每个实质审查问题一行（表面 × 边界/不变量 × 子系统 × 类别），恰好五个最终状态——`covered` 要求给出实际读过的 `file:line`、所检查的不变量与观察结果；每个非 covered 行都必须给出具体理由，读前被阻塞或仅有先前证据的行如实呈现，而非编造证据。五个状态为 `covered`（已检查，不等于干净）、`blocked`、`deferred`、`out_of_scope`、`not_applicable`；收尾摘要只点名表中已有的缺口，不出现数字统计或聚合路径账本。Coverage 是由审查者核对的内容：`mstar audit scaffold` 重建索引时既不保留也不校验它，因此每次脚手架后须先读出先前 Coverage 再重新对账，且不得宣称存在引擎级形状校验。
- 审计脚手架的 findings 文件现在保留审计者提供的全部内容：CLI 解析器将 `description` 映射为 `impact`，保留此前被丢弃的显式 `confidence` 与 `evidence`，并接受可选的 `fingerprint`、`trace`、`severity` 元数据及结构化 `{file, line?, description}` 证据位置，缺省字段有明确默认值（confidence 为 `MED`、evidence 为 `[]`）。新增确定性引擎门禁 `validateAuditFindingGates`（指纹语法/唯一性/排序、`severity.overall ≤ severity.impact`、trace 拓扑、安全类型化路径、可见文本谓词、不透明字段凭据拒绝），在 `scaffoldAuditPlan` 写入任何文件之前执行；非法 findings 以退出码 2 终止，诊断只含字段路径、不输出部分产物。旧式字符串证据输入继续受支持。持久字段契约发布于 `skills/mstar-audit/references/finding-format.md`（§ Machine-readable findings file），`references/codebase-audit.md` 的脚手架引擎检查说明已按真实门禁及其边界更新，`mstar-audit` SKILL.md 中五状态攻击措辞收紧为其实际的四种处置。
- 确立 **Phase 1 PM 初稿契约**（`mstar-iteration` §1.3）：初稿是被派发角色从磁盘读取的上下文载体，而非来自 PM 会话，因此必须携带锁定方向、已决事项、带 owner 的未决事项、非目标理由、约束来源、acceptance seed 与 branch policy；而候选方案分析、模块/接口细节、per-task 分解与 plan 级技术设计可以合法留粗。
- 为 Prepare 阶段**只认定一种**未完成形态：带 owner 的 `TODO(owner: <role-id>)` marker —— 语法只在 §1.3 定义一次，owner 取值限定 Phase 1 链（`product-manager` / `architect` / `writing-specialist` / `PM`）。只有指向 owner 的 marker 可以代替未完成细节，且必须在 compass 到达 `status: locked` 前清除，或显式重新归属给 `PM` 并上报用户。无 owner 的 `TBD` / `...` / `etc.` 在任何阶段仍然禁止。
- compass 新增两个必需节 —— `## Decisions`（决策 + 依据 + 来源）与 `## Open Questions`（每条带 owner 与 blocking 标记；无未决项写 `None`），在模板与 §1.3 内联脚手架中均紧随 `## Scope`，并补入各自 `## Fields guide` 行。
- 为每个 Phase 1 编辑角色加上 **marker 清除义务**（§1.6 与 artifact-boundaries 表格）：角色在自身编辑轮中清除 owner 指向自己的 marker，无法清除的重新归属给 `PM`，并报出已清除/已重新归属的数量；`writing-specialist` 另承担 compass lock 之前的「无 marker 残留」收口核对。
- 在 `mstar-artifacts/references/plan-quality-bar.md` 写明 **Prepare 写作侧标准**，作为「为无上下文执行者写作」的镜像：初稿与 compass 就是上下文载体，compass lock 前不得残留角色 own 的 marker。`mstar-phase-gates` 现明确门禁时点：无 placeholder 的判定在 `plan(locked)` 执行，marker 的清除期限是 compass 的 `status: locked`；禁令本身未变。
- 要求 Phase 1 review-and-edit Assignment 的 **`Inputs`** 携带初稿路径、方向决策（或指向 compass `## Decisions` 的指针）、带 owner 的 open questions、非目标理由，以及该角色 own 的 marker 清单；并把「派发编辑角色却不给方向决策 / open questions」列入反模式清单 —— 该角色只能重推它看不到的上下文。
- 已删除 Assignment 的 **`Model tier`** 字段。该字段不可执行 —— skill 文档无法观测宿主实际运行哪个模型 —— 且没有任何机器校验它：engine 与 CLI 都不要求它，因此删除它无需运行期改动。
- 一并删除该字段的两张宿主映射表及所有生产方/消费方引用：`mstar-sdd` 的档位章节（含其「派发时必须指明模型」规则）、三份 SDD dispatch prompt 模板与 sticky session 头部行中的 `Model:` 行、`file-handoffs` 的必需字段条目、Phase 2 的 per-task 派发步骤与「禁止省略该字段」的 Assignment 字段条款、Assignment 模板字段及其 SDD NEVER 提及、routing-eval 期望字符串，以及 `mstar-host/references/cursor.md` 中的档位章节。原先点名该字段的「禁止省略」条款现只覆盖 `Execution mode` / `SDD dir`。
- 宿主原生的模型选择仍留在它原本所在之处，交由宿主与会话决定：Cursor 的 Task `model` 参数被记述为可选的宿主 slug，服务于会话自身的模型策略，不规定任何 mstar 档位；dsh `agent()` 与 omp model handoff 能力保持既有描述不变。
- 安全审查深读指南（`skills/mstar-audit/references/security-review.md`）扩展覆盖面与误报纪律：§2 新增显式严重度锚点（informational → critical）与反升级规则；§8 侦查角度补充具体 `Signal:` 信号；§9a–§9h 类别折叠新增逐条排除与新增检查项（OAuth/SAML 绑定、WebAuthn、供应链/CI 信任、基础设施/IAM、数据隔离、AI/LLM 信任）；新增三个折叠——§9i 桌面/移动/本地 IPC、§9j 内存安全与二进制（仅源码审查）、§9k 可用性与资源耗尽；§12 新增「静态证据必需」规则；新增 §13「按类别排除规则」（自我注入、已存在权限检查、加密错误分支/仅写路径校验），并以一行指针把其余误报信号类别路由到各自归属章节；新增 §14 协议/RPC/消息不变量。

### Changed

- 在 OMP 宿主参考中写明 prepared Assignment 的生产者：`reserve-launch` 准入子句与可选传输小节现命名 **`mstar plan prepare`** 为写入 `coordination.prepared` 及其固定 `coordination.prepared.assignment_path` 的协调者步骤，把传输占位符定义为该绝对路径，补充额外 primary 路线的有序摘要（已注册的 `Todo` 行 → 存在的 feature worktree → 协调者已绑定 → prepare → `reserve-launch` → 既有先记账后副作用的迁移与 pane/启动/提交序列），并写明准入窗口——行准入随 Phase 1 关闭（任何行开始准备或执行时更早关闭），而已注册的合格行仍可在 Phase 2 期间被准备。
- 在 scoped-plan PM 传输小节补充宿主无关前置条件：条件性额外 primary 启动仅适用于协调者已注册且已准备、feature worktree 已存在的 plan 行；尚不存在的行无法被启动，因为行准入随 Phase 1 关闭。
- 在 OMP 宿主参考的可选传输小节新增**六项 scoped-route 派发清单**：全新目标会话、已准备（而非仅注册）的行、交接内容在准备前定稿且 bind 仅复核 Assignment 哈希（`coordination.assignment-stale`）、初始命令仅提交一次、读回确认执行且仅在明确未执行时单键恢复、绑定后仅以 steering 补充上下文——*exactly once* 仅约束初始命令。尾随 Enter 行为仍是对本仓库不拥有的传输 CLI 的现场观察。
- 在共享派发门禁中写明**跨会话派发的受支持路径**：跨独立主会话/终端的并发只有一种受支持形式——以 prepared Assignment 作为全新会话第一条指令的 scoped route；经终端提示词下发协调者自拟的 leaf Assignment 不受支持，因为它绕过 scoped 启动、lease 归属与 handoff 交接。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.11.0**。

## [3.10.3] - 2026-09-17

### Harness

- 新增 **`mstar-use-cli`** skill，作为 CLI 的 agent 面向 SSOT：任务→命令族索引、前置条件阶梯（harness root 解析、control root 与 feature worktree、neutral cwd、session envelope、revision 与 byte token）、两条规范序列（带版本的 read-modify-write、plan 完成序列），以及退出码 `0` / `1` / `2` 的读法——含参数解析器对缺参返回 `1` 的例外。**不复述 flags**：一律以各命令自身 `--help` 为准。
- **`docs/cli.md` 退役**，内容按读者分流而非跳转：仅属安装的两节（Codex agent files、install path layout）迁入 `INSTALL.md`，其自身的安装交叉引用与 `packages/cli/AGENTS.md`、`.cursor/LOCAL-VALIDATION.md` 现由该文件的文内锚点承接。CLI 契约指针——`README` / `README_CN`、`docs/commands.md` 与各 runtime skill 引用——改向 **`mstar-use-cli`** skill。旧文件直接删除：不保留跳转页，也不留兼容层。
- **漂移守卫的 CLI inventory 扩容**：从 CLI 主入口扩展到 plan / workflow / sdd 注册模块——新增 16 条此前不可见的命令路径（含 13 个 `plan` 动词）——引用这些动词现被校验，不再静默通过。同一套校验（声明 bin 前缀 + 真实命令路径）现在也扫描新 skill 自身的 markdown，而不只覆盖 Engine-check callout。
- 该 skill 已登记进**运行时加载面**：实现、审查/QA、运维、架构、harness 文本工作与 PM，在本轮运行或解读 CLI 命令时于各自 preset / 加载表加载 `mstar-use-cli`。
- **QC 三席与 `code-reviewer`** 的 bash 白名单获得只读 CLI 校验命令（`qc validate-report`、`lint`、`dispatch validate`、`worktree qc-alignment`、`status validate`、`lease verify`），消除「skill 要求席位跑机器门禁、席位却无权限执行」的矛盾。
- **README 双语对更新了宿主支持等级**：**`dsh = omp ≥ ZCode = OpenCode = Cursor > Kimi > Codex`**。ZCode 升入与 OpenCode、Cursor 并列的档位：其插件 hooks 在工具调用时执行默认分支 commit 守卫、裸 force push 守卫与引擎背书的协调写入门禁，属与 OpenCode 同一档的运行期集成。worktree 隔离仍由 skill 指导承载，尚未由 hook 强制。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.10.3**。

## [3.10.2] - 2026-09-17

### Harness

- 引擎现于 `recordWorkflowDelivery` 写入边界**拒绝交付尾证据**（`compound`、PR 标识、`merge`），只要任一 plan 行尚未 `Done`——执行生命周期契约已声明的顺序。门禁仅作用于写入：幂等重录跳过；已携带证据的快照不受影响。
- **计划模板**、PM 必读清单与 PM 自检现包含 scoped 引擎生命周期序列与证据顺序（`compound` / PR / `merge` 仅在行 `Done` 之后记录）。
- **独立 `development` 计划**现将只读 phase-6 门禁输出声明为 merge-ready 前置条件；迭代工作流仍沿用 Phase 4/5 退出清单。
- 残留项 **R2**（独立计划无集成锚点无法到达 `Done`）仍开放——模板明确在已提交/已接受交接处诚实停止，而非伪造终态。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.10.2**。

## [3.10.1] - 2026-09-17

### Harness

- 在宿主适配 skill 中新增宿主无关的**宿主钩子锚点**契约——`iteration-entry` / `phase-1-lock` / `phase-2-entry` / `rescheduling-checkpoint`——每个锚点由共享生命周期引用中的标记承载，并按当前宿主引用解析。
- OMP 宿主引用现按锚点声明此前仅有文档、从未接线的协调器调用，协调器会话会真正执行它们。
- 清理了四个密度最高的共享文件中残留的宿主名泄漏；被迁出的逐宿主角色绑定字段与引擎作用域细节现落在宿主引用中。
- 剩余的语料清理登记为 roadmap 目标（`host-seam-corpus-cleanup`）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.10.1**。

## [3.10.0] - 2026-09-16

### Harness

- 落地四处按 register 驱动的文档修正：恢复 Phase-6 阻塞句中的 `zero-residual` 限定语、修正 Session-todos 指针措辞、将 L4 QA 残留核验输入引用改为 project register、对齐 plan 模板 `Main worktree branch` 表头与解析器文档形式。
- 正式迭代 Phase 2 的 findings-cleanup 默认值由 **zero-residual** 翻转为 **allow-residual**，并附带强制的登记与披露义务：所有未决 finding 在 QC 决议、Completion/Status 报告与 leaf/SDD 报告格式中携带 id + severity + 跟踪位置；收口面（主 plan Review Gate Summary、compass Quality Gate Summary、PR 正文）增加 blocker-defer 标记。显式 `zero-residual` 选择加入、未决 critical 阻断与 Phase-6 禁止伪造关闭的规则保持不变。
- 规范 Assignment 契约新增 **Task budget (implement / ops rounds)** 字段：SDD fresh/continuation 提示要求在任务正文标记前携带该 header，并重复超支升级指令与 `plan-quality-bar.md` 第 7 条的强制「不得缩短已指派验证」规则；上一任务的预算不得被继承。
- `NEEDS_CONTEXT` / `BLOCKED` 上的预算超支现按 plan-quality-bar 第 7 条路由至 PM 拆单重派（`mstar-sdd`）；`mstar-review-qc` 与 `mstar-dispatch-gates` 的 engine-check 注记指向同一 presence-only 要求。
- 新增**实现者任务容量判据**（`Task shape / session fit`，plan-quality-bar 第 7 条）：一个实现轮次须闭合任务的 Files 与各门禁，闭合不了必须写明拆分点；预算压力不得缩短任何已指派的定向验证。
- 判据接入 `mstar-phase-gates`（tasks 条目、自检问题、quick-check 项），主 plan 模板新增每任务 **Effort (agent-oriented)** / **Split point** 栏位；`effort-estimation.md` 的任务级估算指向第 7 条。
- 将**阶段转换 `todo` 刷新纪律**沉淀为宿主无关规则：在每个阶段/门禁转换后、下一个动作或派发前刷新会话 todos，只关闭已完成条目，保留未决门禁并播种下一阶段——todos 始终是 snapshot/plan 状态的投影，不是第二状态存储。
- 在权威 Phase 2 procedure（`mstar-iteration/references/phase-2-worktree-lease.md` §2.4）新增具名的 **`Rescheduling checkpoint`**：五个冻结 reason（`before-wait`、`result-settled`、`dependency-changed`、`ownership-changed`、`capacity-changed`）与六步决策程序 —— 在等待无关 running child 之前启动全部已授权独立 ready work，真依赖在已审 commit 进入 dependent 的 assigned base 前保持阻塞，并允许一次有理由的 native wait（无轮询、无重复提醒）。`mstar-sdd` § Ready-task scheduling 与 PM 角色新增短指针；不新增调度器、ready-state register 或 engine schema。
- 新增六个 `phase2-*` 路由回归场景（version 30 · 62 例）及其回归信号（每条指向 §2.4 home），并记录这些场景与受影响的 `plan-scope-duplicate` / `plan-scope-last-plan` / `plan-scope-leaf` 场景的 before/after 行为证据。该证据为**单样本**、且**服务模型未独立证明**，因此**既不建立 model compliance，也不建立行为收益**。
- 将**每计划交付尾部**接入常规路线（冻结契约 `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`）：承诺时注册 → 计划锁定前知识回执 → 执行/验收 → compound 处置（`created`/`updated`/有理由 `skipped`）→ 开发类 PR 提交 → merge-ready 里程碑 → 核实合并 → 终态关闭/注销。独立开发 plan 现在走同一交付生命周期；iteration 子 plan 行与 plan-scoped 会话权限不变。
- **本仓库自身不再跟踪 harness specs。** `.mstar/specs/` 在此目录恢复为仅本地存在（`.gitignore` 回到单条 `.mstar/` 规则），迭代收尾扫描不再可能把本地产物提交进 harness 源仓库历史。下游仓库不受影响：`mstar harness scaffold` 片段、coordination 写门禁与解析链仍把 `{HARNESS_DIR}/specs/` 视为可跟踪的结果。
- **plan workflow 生命周期契约迁入 skill 语料。** 其语义（交付类型声明、生命周期阶段、证据契约、engine seam 清单）现为 skill reference `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`。engine 模块注释、CLI help 文案、测试与引用它的运行时 skills 均指向该路径，而不再指向仓库本地的 harness spec。
- **两份过程 spec 留在 project 语料。** `omp-phase2-instances.md` 与 `phase2-proactive-scheduling.md` 是已有 runtime 指引（`mstar-host/references/omp.md` § Phase-2 plan instances；`mstar-iteration/references/phase-2-worktree-lease.md` §2.4）背后的过程来源，因此保留为 project reference 而不复制进 skill 语料 —— 对它们的引用改指上述 runtime home。

### Changed

- 为 `@mstar-harness/omp` 新增可选启用的 **coordinator 模型交接**：新的扩展入口（`extensions/model-handoff.js`，经 manifest `omp.extensions` 发布，engine 内联，唯一宿主 import 由运行中的宿主解析），以及原生插件设置 `modelHandoff`（默认关闭）与 `handoffTarget`（`@default` \| `@smol`）。被绑定的 coordinator 会话在**新**迭代开始时先切到 `@slow` 再做实质性 Prepare；Phase 1 完整完成后（专家回执齐备、Prepare 已冻结、独立且分支匹配的 integration checkout、必需推送已验证）仅该会话切换一次到已保存的目标角色。普通对话、leaf 会话与 plan-scoped 会话保持无动作；不写角色映射、goal 目标或 workflow 状态；等待期间的手动模型变更只取消该会话本次交接。
- 固定本包的 OMP 宿主契约：可选 peer 与开发依赖 `@oh-my-pi/pi-coding-agent@18.2.1`、Bun 下限 `>=1.3.14`，并新增 `bundle-smoke` 用例——解包已发布 tarball，在未安装 engine 包的可支配宿主根中经由宿主自身的插件发现、扩展加载器与自定义工具加载器驱动它。它取代了此前基于源码文本的 bundle 断言（符号存在、无裸 engine import）。
- 在 OMP 宿主参考与包 README 中记录原生 `/settings` → Plugins 路径、持久化及其 user-scope 限制（project-only 安装没有原生设置行）、支持的入口与模式、coordinator 绑定、完整 Phase 1 就绪条件、取消、重放与失败语义。
- 为 `@mstar-harness/omp` 新增可选启用的 **Phase-2 plan instances**：新的扩展入口（`extensions/phase2-orchestration.js`，经 manifest `omp.extensions` 发布，engine 内联，唯一宿主 import 由运行中的宿主解析），以及原生插件设置 `phase2PlanInstances`（默认关闭，**仅**为额外 primary 启动授权）与可配置的 `maxPlanInstances`（正整数安全值，默认 2、最小 1、**无上限 2**；存在但畸形的值会显式失败且不授权任何启动）。Phase-2 协调者会话对**同一观测状态**最多收到一次有界提醒——观测键在消息前落盘，未变化的相同状态不再触发，无定时器、无轮询，原生完成投递始终权威。
- 新增 `mstar_phase2` 记账工具及其本地传输意图 journal（`<workflow dir>/omp-launches.json`，version 1）：`bind`（协调者 Phase-2 首个宿主动作）、`checkpoint`（按当时采样确认共享重调度检查点，使用冻结的五个 reason），以及 `reserve-launch` / `record-launch`——严格 `reserved → starting → created → submitting → submitted` 迁移，每一步都在其 pane / OMP 启动 / prompt 副作用**之前**落盘；占用按 plan id 去重计为「自有待启动 intent ∪ 活跃 plan primary」，对照最新 cap；`refused` / `uncertain` 绝不盲目重试。编译代码只做准入与记账：不 spawn、不 merge、不重写 workflow 状态、不释放 lease。
- 在 OMP 宿主参考、包 README 与 scoped-plan PM 传输小节中记录原生 `/settings` → Plugins 路径（及其 user-scope 限制——project-only 安装没有原生设置行）、仅启动的开关语义、容量语义、显式 bind/checkpoint/intent 调用序列，以及可选、由 skill 驱动的 Herdr/tmux 传输：前置校验（skill 确实存在且已读 + CLI + 匹配的托管环境；在没有 tmux skill 时 tmux 保持不可用）、在 prepared worktree 以非聚焦方式创建 pane、原样复用返回的不透明 target、一次绝对路径 `/iteration-drive --assignment` 提交且不传递协调者凭据，以及 `agent_not_ready`、超时或提交停滞的终止处理。传输证据明确标注为模拟，而非原生 E2E。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.10.0**。

## [3.9.4] - 2026-09-15

### Harness

- 受保护的 `mstar persist` 类型（`status`、`snapshot`、`residuals`）现在只有一个写入者：`--expect-version <absent|sha256:<hex>>` 把 put 路由到引擎加锁的 `replaceCoordinatedArtifact`（同机 CAS）；协调的 `snapshot` 替换还必须带 `--session <coordinator envelope>`；注入的 `--store` 模块因无法满足该契约而被拒绝；受保护类型的裸（未加版本）`put`／`delete` 会在写入任何内容之前被拒绝。缺失／非法／混用标志在读入任何内容之前就 fail-closed（用法错误，退出码 `2`）；版本或会话不匹配是引擎拒绝（退出码 `1`），字节保持不变。
- `mstar persist get <受保护类型> --versioned` 输出 `{payload,version}`：读取到确切字节的 `sha256:` 字节版本；文档缺失时为 `absent` 令牌且 `payload` 为 `null` —— 因此读-改-写就是 `get --versioned` → `put --expect-version`，把报告的令牌回填给 `--expect-version`。
- 新增 **`mstar plan` 计划级协调传输层**：`bind`（coordinator / workflow+plan / Assignment / `--resume`）、`show`、`prepare`、`progress`、`residual-add`、`residual-close`、`handoff`、`accept`、`return`、`integration-start`、`integration-accept`、`complete`、`reconcile`；JSON 走 stdout、诊断走 stderr，退出码为 `0` 成功 / `1` 引擎拒绝 / `2` 用法错误。
- `mstar harness scaffold` 现在 await 异步且 store 路由的引擎引导，并固定其解析出的 store 根。
- 协调者转换动词现在把 **`--handoff` id 传入引擎**，由引擎在自己的锁内与行内记录核对：在 CLI 读取与变更之间被替换的 handoff，不再可能被「指名旧 handoff」的命令转换；CLI 侧的预检仅作为更早、更友好的拒绝保留。
- Git 读取在环境无法作答时以 `coordination.git-unavailable` 拒绝（携带路径、命令与原因），不再报告为集成分叉；同时加上 10 秒超时，卡住的 `git` 不再一直占住行锁、拖垮其他写入方。
- 集成证明改为**一次** `git rev-list` 读取 first-parent 路径，不再逐 commit 起子进程，繁忙集成分支上的持锁时间保持恒定。
- findings-cleanup 门在持有 register 写锁时求值（snapshot → register 锁序）；workflow merge lease 按 plan 与 source branch 比对，外来 lease 既不会被复用也不会被释放。
- 计划级动词在每次调用前把活动 `FsStore` 固定到引擎解析出的根，因此在 linked feature checkout 内运行的进程解析到的是**主 worktree** 的 harness，而不是本地 `.mstar`。
- `mstar plan` 的行级动词现在作用于该行的**实时**交接：`--handoff <id>` 会与引擎报告的交接 id 校对（传入*不同的*实时 id 时以 `coordination.handoff-mismatch` 拒绝，退出码 `1`，不写入任何内容），且 `plan show --json` 会连同行的 `state` / `attempt` 一起报告 `handoff_id`，因此崩溃的调用方丢失 id 后仍可在恢复步骤中读到它。
- `/iteration-drive` 新增 **plan 级 scoped 入口**：`--assignment <绝对 md 路径>`、`--workflow <id> --plan <id>` 与显式的 `--resume <绝对 session json 路径>` 形态在独立 primary 会话中只驱动一个已 prepare 的 plan。该会话止于一次可持久化的 **handoff**——`Done` 与两个 lease 的释放仍由 coordinator 在验证合并后完成。同一 plan 的第二次 fresh 入口以重复持有被拒绝；非空但畸形的参数 fail closed；无参数仍走整迭代路线。
- scoped 会话只拥有一个 plan 行：用 `show` 读取，只写 `progress`、`residual-add`、`residual-close` 与 `handoff`；兄弟行、生命周期锚点、根 register、共享索引、迭代 PR 与 Phase 3–6 均留给 coordinator。用户指南：`docs/commands.md`——本次变更附带的统一命令参考，scoped 会话即其中的 `/iteration-drive` 章节；CLI 标志与退出码：`docs/cli.md`。
- scoped 终端是**传输方式，不是依赖**：任意终端均可，Herdr / tmux 均为可选——所有权不读 pane 状态、TTL 或终端标签。
- PM 路由回归语料新增七个 `plan-scope-*` 场景，覆盖两种寻址形态、重复入口、未知参数、最后一个 plan 的停止、合并前标 `Done` 的拒绝、无参数路线与 leaf 边界。`mstar plan` 传输层本身记录在 `.changes/unreleased/plan-coordination.md`。
- 由于 `/iteration-drive` 现在在命令 frontmatter 中公布其参数形态，钉住每条 `input:` hint 的 dsh 客户端 claim 表（`packages/dsh/tests/commands.spec.ts`）已同步到新 hint，使输入框 ghost text 提供 scoped 形态而非直接裸执行命令。
- `mstar status workflow-close` 通过引擎加锁的 snapshot 写入器关闭工作流，并新增 `--session <绝对路径的 coordinator envelope>`：协调工作流现在拒绝由计划会话关闭（`snapshot <path> is coordinated — close requires --session <coordinator envelope>`，退出码 `1`，不写入任何内容），且该判断发生在判定计划行之前，因此"未完成行"拒绝不会再被误判为会话问题。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.9.4**。

## [3.9.3] - 2026-09-15

### Harness

- drift-lint 新增**溯源门禁**：对仓库已跟踪文本面（`.md` 全文、`.ts` 注释行——行首注释行加行尾 `//` 注释，先经共享注释掩蔽器掩蔽字符串与模板字面量再检测且不要求前置空白，`://` URL 序列除外）运行引擎溯源发现器，文本面上的带日期 plan/迭代 ID 或本地 harness 路径都会以 `file:line` 行形式使 CI 失败。遍历与 `git ls-files` 求交集，未跟踪的本地文件不会使门禁失败（`.mstar/sdd/…` 深链仍归 skill 语料的临时引用检查管辖）；已装配的发布面（`.changes/archive/`、`CHANGELOG*.md`）作为历史记录豁免。
- 把 E2E 证据边界限定在开发 plan 内：`mstar-harness-core` § 定向执行与验证边界、`mstar-phase-gates` § 最小证据要求、`mstar-artifacts` 的 plan-quality-bar 与 `plan.main.md`、以及 `mstar-e2e` 现口径一致——真实浏览器/真机/安装部署 E2E 永不是开发 plan 的 task，也不是任何 gate 的证据义务；它只存在于用户显式请求的独立 `mstar-e2e` workflow，其命名场景即该 workflow 自身的 plan rows，各层则以自身单测/集成测试自证。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.9.3**。

## [3.9.2] - 2026-09-14

### Harness

- 新增**回合边界派发门禁**：当 `Execute as` 为审查席位（`qc-specialist`、`qc-specialist-2`、`qc-specialist-3`、`code-reviewer`、`qa-engineer`）或 `Task category` 为 `audit` 时，Assignment 必须同时声明 **`Budget (review / QC seats)`** 与 **`Return shape (review / QC seats)`**。`mstar dispatch validate` 在字段缺失、为空或为 `N/A` 时报错并指出缺的是哪一个；implement / ops / docs 轮不受影响。只校验字段**是否存在** —— 字段值是散文，从不解析。
- 新增 **`validateQcReport`**（`@mstar-harness/engine`）与 **`mstar qc validate-report <report.md>`**，用于 plan-QC 席位报告。门禁检查：报告以 `---` frontmatter 开头且带 `qc` 必需字段；frontmatter `verdict` 在枚举内且与正文 verdict 行一致；`## Summary` 各项计数与对应 `## Findings` 区的条目数一致；verdict 由计数推出（存在未解决的 Critical / Warning 时不得 `Approve`；`Unconfirmed` 计数不为 0 时 verdict 必须为 `Unconfirmed`）；已声明的 `Truncated coverage:` 行不得被判为 `Unconfirmed` —— 触顶收口是范围裁剪，不是证据通道失败。无法判定的情况保持静默，不做猜测。
- 报告门禁读取**最后一条** verdict 行，且 `## Summary` 是报告**唯一的当前计数** —— 原地复审刷新 `## Summary` 与 `## Findings`，而不是追加第二份计数，因此复审后的报告按当前状态判定，所有计数规则共用同一读数。
- 两个门禁都只读 **Assignment header 区 / 报告 frontmatter 区**：派发门禁停在首个 `## Task` 标题、`---` 分隔线或单 `#` 标题处，因此在任务正文里引用的模板字段行不会满足门禁，也不会关闭门禁（正文里的 `**Execute as**: scout` 不再让可写门禁失效）；报告门禁对起始 `---` 未闭合的 frontmatter 直接报 `qcreview.report.unclosed-frontmatter`（high）—— 缺闭合行时正文会被读作 frontmatter，字段与正文规则无从判定。
- 将检查接入运行时 skills：`mstar-review-qc` § 席位预算与截断 新增唯一一条 Engine-check callout，`qc-specialist-shared.md` 与 QC 报告模板给出指针，`mstar-harness-core` § 定向执行与验证边界 的回合边界条目现点名两个必需字段。
- 未改变审计链行为、verdict 词汇、severity 语义、register schema 或既有报告契约。
- 在 `mstar-harness-core` § 定向执行与验证边界 新增**只读审查席位终止契约**：review / QC / L2 席位受默认席位预算约束，触达即停止扩展而非等到人工干预，并声明 `Truncated coverage:`——该状态与 `Unconfirmed` 保持区分。
- 规范化 Assignment 模板新增 review / QC 轮次的 **`Budget` / `Return shape` / `Severity bar` / `Input provenance`** 字段，并补充定量停止派发不变量、无界否证式验收反模式，以及两条 PM 自检规则（产物声明与 `path:line` 引用来源）。
- 将规则贯通到席位侧（`qc-specialist-shared`、`reviewer-workflow`、`report-template`、`mstar-sdd` task reviewer）与 PM 编排（`mstar-review-qc`）：截断的席位停止并声明其覆盖范围，未覆盖范围上的 gate decision 不构成批准。收紧 `mstar-artifacts` 的 residual **severity bar**：`critical` 与 `high` 现以「不安全后果在本次 merge 上是否可达」区分，与 finding 落在哪个 QC 报告 section 无关，因此可达的不安全 finding 无法借 `Approve with residuals` 过关；分级按后果而非不确定度，文档缺陷若本身会导致不安全后果则按该后果分级——并移除把非阻断文档发现升级为阻断项的 “when unsure, use `high`” 默认。
- 将 harness 的阻塞判定统一到同一条**可达性轴**：跨链词汇表（register `severity` / 审计 Merge class / plan-QC report section / L2 task review）落位到 register SSOT —— `mstar-artifacts` `references/status-and-residuals.md` §5 Cross-chain vocabulary。
- `mstar-audit` `references/pr-review.md` § Merge class 现将 `must-fix` 限定为与 register `critical` 同类（不安全**且**在本次审查变更中可达），并把 `should-fix` 置于同一轴上（不可达的不安全 / 显著技术债 / 实质性非阻塞），同时指向该表而非重述定义。
- 为 `Critical` / `Important` / `Minor` 补上缺失的定义（`mstar-roles` `references/code-reviewer.md` § Issue severity (Mode A)）：阈值对齐轴，`Critical`/`Important` 驱动 per-task 修复循环，`Minor` 交给 `## Minor (for plan QC)`；L2 派发提示词（`mstar-sdd` `references/task-reviewer-prompt.md`）指向该定义。Merge class 仍只由 Mode C（PR review）使用；Mode B（审计）沿用其自身的 finding 格式（`Impact` / `Effort` / `Risk` / `Confidence`，plan 按 `Priority` 排序）。
- 枚举、verdict 规则、tally/score 规则、tier 与 budget 机制、路由行为均未改变 —— 标签始终是同一判定的投影。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.9.2**。

## [3.9.1] - 2026-09-14

### Fixed

- `mstar worktree cleanup` 不再因**无关** workflow 的坏 snapshot 而中止，也不再丢失该 snapshot 的护栏。JSON 可解析但校验失败的 sibling 以**降级形态**进入安全集——只保留具保护性的声明（`branch.base`/`integration`/`target`、lifecycle worktree path、merge/execution lease、行 ownership 元数据），并把 lifecycle 与行状态一律强制为非终态，因此只会**增加** keep/refuse 判定。完全无法解析的 sibling 使安全集信息不完整，故默认 **withhold 全部 remove**（改判 `cleanup.refuse.unreadable-snapshot`，plan 仍完整打印），除非操作者给出 `--ignore-unreadable-snapshots` 断言。选中 snapshot 仍 fail-loud（exit 1），坏 snapshot 的字节永不被修复、改写或删除。契约见 `mstar-branch-worktree`「Worktree / branch cleanup」。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.9.1**。

## [3.9.0] - 2026-09-13

### Testing

- 在插入测试文档前生成合成 audit 密码，保留随机值的秘密检测覆盖，并避免源码扫描器将嵌套表达式误判为硬编码凭据。
- 将 evidence 输出上限测试隔离到捕获输出的 CLI 子进程中，在验证完整转发与日志截断的同时，避免大量内容涌入测试运行器的实时输出。
- 更新精确漂移回归计数，纳入已验证的 cleanup 与合并后关闭门禁引用：48 个 Engine-check callout、46 个 CLI citation。

### Fixed

- 清理命令现会重新探测延后删除的 integration worktree 所释放的本地分支，在一次 apply 中删除已合并分支，同时保留拒绝护栏及证据基准检出目录的删除顺序。
- 更新 **dsh headless 使用指导**：无人值守工作应保留受限权限、核实会话实际生效的权限，并将需要审批的操作转到 web profile，不再建议解除沙箱限制。
- 将 worktree 校验、SDD 发现与 evidence 诊断中剩余的 Unicode 字面量转义，保持运行时文案及匹配行为不变，恢复源码 ASCII 门禁。
- 将 worktree check 与 cleanup CLI 字面量中的破折号改为 Unicode 转义，在保留运行时文案的同时满足源码 ASCII 检查。
- 基于当前引擎及权威 hook 源码重新生成写入门禁 bundle，恢复构建产物同步。

### Harness

- 将 Codex 自定义角色 TOML 安装为普通文件，使已发现的角色能够加载。再次运行 init 会替换指向预期来源的旧链接，并在刷新不同内容的普通文件前备份；doctor 检测链接与来源内容漂移。同步安装及派发指导，以具名角色实际启动成功作为验证依据。
- 新增 **Phase 6 post-merge close 引擎门禁**（`evaluatePostMergeClose`）：纯函数、增量式校验本地终态（快照终态合法性、悬挂 lease、根 `status.json` 已注销），稳定码 `PHASE6_*`；`mstar iteration gate --phase 6 --workflow <id>` 无需 `--compass` 即可评估。
- Phase 6 门禁现在以完整 v2 根校验器（`validateStatusV2`，仅结构）校验根 `status.json`：畸形 registry（非 v2 版本、缺 `updated_at`、畸形 `workflows[]` 条目）一律 fail-closed 报 `PHASE6_INVALID_ROOT`，不再因 workflow id 缺席而误判 PASS；`/iteration-start` 与 README 命令表的自动推进完成定义对齐到 Phase 6 post-merge close（与 `/iteration-drive` 同一 Done 定义）。
- 安全扫描前使用冻结依赖构建真实 DSH 插件入口，保留扫描器的完整 JSON 告警，并在任务摘要中展示全部告警。
- 精简仓库维护指引：移除重复的运行时加载规则与历史发布细节，更新包职责入口，并将技能编写指引和定向验证要求对齐当前 harness 契约。
- 移除仓库维护中完整 diff 必须单独审批的门槛；agent 可继续执行已获授权的工作，无需为每份完整 diff 重复申请批准。
- 新增**带守卫的 `mstar worktree cleanup` 命令**与纯函数 `planWorktreeCleanup` 引擎规划器：默认 dry-run 逐候选打印 `verdict | kind | ref | reason`；`--apply` 先以普通 `git worktree remove`（永不 force）移除 eligible worktree，重新探测/规划后删除现已未检出的分支（`git branch -d`，永不 `-D`），远端走 expected-OID `--force-with-lease` compare-and-delete。active lease、任意检出分支与 foreign 归属一律 refuse；protected refs 一律不移除（默认分支与 `branch.base` 为 keep，非终结 owner 为 refuse）；合并证据是硬前置（squash-only 残留保留并报告，绝不强删）。
- 将两条 cleanup 时序车道接入技能语料：新增 **`mstar-branch-worktree`「Worktree / branch cleanup」** 契约本体（归属来自 snapshot 行元数据/retained track Assignments 或已验证 `--worktree` 断言——禁止命名推断）、`mstar-iteration` Phase 2 的 merge 同轮调用（父迭代仍在运行即可回收 Done plan），以及 Phase 6 §6.4 在 terminal close + PR merged 后的调用。
- worktree 脏检查现在计入 ignored 文件：含 ignored 内容的 worktree（如本地独有 `.env`）会被拒绝（`cleanup.refuse.dirty-worktree`）而不是被移除。
- `--apply` 将分支删除 cwd 宿主（通常是 terminal integration worktree）推迟到最后一轮移除：先移除其他 eligible worktree，再从 evidence-base 检出执行 `git branch -d`，最后移除被推迟的 integration worktree——仅合并进 integration 分支的 plan 分支（squash-merge 时代）现在能真正删除，而不是退回主 worktree 后 refuse。
- 统一各宿主的活跃生命周期分支校验，保留并行轨道所有权，限制 SDD Git 探测时间，并保持 integration cwd 工作流选择。
- feature worktree 豁免下仍保留独立 integration checkout，记录并行轨道保留分支，并集中说明 L1 拒绝语义。
- 工作流快照集成字段 `control_worktree_path` 更名为 **`integration_worktree_path`**：writer 只输出规范键；canonical reader 以 medium 迁移建议接受 v1 别名（仅内存归一化，绝不原地改写）；严格校验拒绝同时携带两键的文档；`mstar migrate` 完成更名迁移。
- **`mstar worktree check`** 现校验主 worktree 驻留——进程 SSOT（`status.json` / `workflows/`）从验证过的主 worktree 根解析，不再记录进快照。
- `worktree check` 旗标 `--control` 更名为 **`--integration`**；`--control` 作为弃用别名保留一个发布周期（stderr 迁移提示）。
- **dsh / omp / opencode** 宿主面（gates、tools、hooks）切换到规范写模型。
- 运行时技能语料改写为**三域 worktree 写模型**（control / feature / integration 驻留），并刷新全部打包镜像。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.9.0**。

## [3.8.3] - 2026-09-12

### Harness

- 本地验证与审查限定于改动行为，独立工作并行，常规 QA 仅使用定向单元证据；全量本地测试须用户明确授权。
- 文档和策略修改可提交明确的 `scoped-check` 证据，无需虚构测试文件；可执行逻辑变更仍须真实测试证据。
- 新增独立 `mstar-e2e` workflow 与 `/amazing-e2e-check` 入口，包含 Codex 项目命令安装，用于用户明确请求的浏览器、真机及安装部署场景。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.8.3**。

## [3.8.2] - 2026-09-12

### Changed

- **dsh 文档**：包 README 现记录 dsh 原生只读扇出路径的推荐 `workflowNames` 白名单——`mstar-qc-tri`（plan QC tri）、`mstar-audit-fanout`（大型仓库 `/codebase-audit`）、`mstar-pr-seats`（`/amazing-pr-review deep`）——并在同处给出生产覆盖层说明：出厂空名单下每个名字都是 *unknown*，默认 `workflowGate: 'warn'` 把它变成运行可存活的一条 `workflow.name.unknown` 咨询；若还要否决 unknown 名字，部署在 profile 层设置 `workflowGate: 'hard'`。默认值未变——`workflowGate` 仍为 `'warn'`、`workflowNames` 仍未设置（二者都是操作者覆盖，绝非 mstar 默认）。
- **dsh 只读扇出（文档）**：`skills/mstar-host/references/dsh.md` 新增 **Read-only fan-out via the `workflow` tool** 一节，`references/dsh-workflow-scripts.md` 提供三个名字可直接复制的 `script` + `meta` 模板；`commands/codebase-audit.md` 与 `commands/amazing-pr-review.md` 携带 dsh 条件句（斜杠命令 → 原生 `workflow` 工具 → 会话 `workflow-run` 节点，其它宿主不变），`skills/mstar-sdd/SKILL.md` 注明 plan QC tri 可走 qc-tri 脚本，而逐任务实现者仍为串行 `subagent`。

### Harness

- **dsh 宿主**：mstar 在 dsh 上的推进方式现为**原生 workflow**——workflow 快照相位、派发门禁与 subagent settle 通知；goal bridge 收敛为**纯 advisory**，人类 `/goal pause` 不再会被 mstar 自身的派发边重新 arm。`mstar-host` 的宿主无关 `/goal` 规则加入显式 dsh 例外（其他宿主保留完整流程目标规则），`mstar-host/references/dsh.md` 新增推进纪律小节（子代理占据关键路径时等待其 settle 通知，而非在同一 worktree 上再开工作单元），PM 必读增加 dsh 指引。
- **dsh 宿主**：共享 steering 辅助函数（`isRootLikeAgent`、`rootAgentOf`、`steeringCompass`）迁至 dsh 插件的 `gates/steering.ts`——planMode 行为不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.8.2**。

## [3.8.1] - 2026-09-11

### Harness

- **dsh 插件**：工作流面板从会话区 view ring 迁入 dsh **右 Sidebar**——面板现经 sidebar 公开的两段式席位契约注册为一等页签类型（`kind: 'mstar-workflow'`），入口为引导页 capsule（点选展开侧栏，再次点选聚焦既有页签），面板体与 chip 标题为 keyed 席位。旧 `conversation.view` 页签**移除**（迁移，而非第二表面）；chip 标题在打开时捕获、不再跟随会话中途的语言切换；列折叠或其它页签激活时面板体不渲染任何内容。
- **dsh 插件**：面板为窄停靠列重排——单列壳层、唯一滚动主体（`[data-mstar-scroll]`；各页自有滚动器与摘要嵌套滚动器退役），宽度由**容器查询**驱动（480px 以下紧凑节奏；720px 以上分组网格铺开为两列），代理执行**画布改为竖直分组列表**：SVG 连线层、卡片端口与指针 pan 删除——流转顺序由恒定 phase/stage/子桶分组标题承载，实体卡变为全宽流行，保留 role chip、状态点、×N 计数、透明度分级、完成 ✓（off 档排除）、证据/idle 占位与按需徽标；任务迭代页计划板竖排五组 + 竖直 stepper，事件记录分区改为流内容。
- **dsh 插件（行为变更）**：engine-status catalog 锚点标识更名 `mstar-engine-status` → **`mstar-engine`**（`kind: 'plugin'` / `form: 'catalog'` 的 source 形态不变）。已发布构建发出的行在会话日志中持久化旧标识，面板锚点读取方**同时**接受两种标识；任何其它 `plugin` 值都不是锚点，会话降级为显式 `waiting` 态。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.8.1**。

## [3.8.0] - 2026-09-10

### Harness

- **dsh 插件**：engine-status catalog 行的持久化 `source` 现为一方 `plugin` 臂——即恰好 `{ kind: 'plugin', plugin: 'mstar-engine-status', form: 'catalog' }`，不含任何其它成员。此前的自定义 `kind: 'mstar-engine-status'` 外加五个 payload 成员，使**每一个**跑过本插件的 pre-V3 会话日志都**无法在 Web GUI 中打开**（已发布的会话格式 V2→V3 分类器以 `cannot safely transform unclassified message source` 拒绝整份日志），而这些多余成员在任何 `plugin` 臂 source 被逐成员审计时都会被三条已发布历史边界全部拒绝。新增回归测试在真实组合行上断言该三成员 source，自定义 kind 与「顺手加一个字段」的改动都无法回归。
- **dsh 插件**：payload 不再落在消息 `source` 上。**实际发出**的 payload 会在追加该行的同一次 digest 门控发射中按会话快照到 `{HARNESS_DIR}/snapshots/engine-status.json`，工作流面板则按需从宿主共享的 `/api` typert 网关（`mstar/engineStatus`）拉取该会话自己的快照——浏览器半体 `connection.rpc.call('/api', 'mstar/engineStatus', { args: { sessionId, cwd } })`，由宿主校验被断言的会话并返回其已存记录。快照缺失、版本未知、写入中断或属于其它会话时，渲染带原因的显式 `unavailable`——面板任何字段都不会静默降级为空态。该端点不做鉴权：能访问本机 `/api` 网关**且**知道 `(sessionId, cwd)` 组合的调用方即会被服务（payload 是工作区摘要，不是机密），但每个应答都限定在请求的会话内——存储记录的 `cwd` 必须同时匹配断言值与服务端解析出的工作区，客户端在渲染前还会复核回显的 id 与工作区。
- 文档同步到新契约：`packages/dsh` README 双语对 + `bundle/README.md`、dsh 宿主参考，以及 `mstar-artifacts` residual fail-loud 交接条款（现与 `severity` 并列表述 **`decision`** 枚举，并写明 `"resolved"` 这类 lifecycle 取值会导致**整个 register 不可写**）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.8.0**。

## [3.7.3] - 2026-09-10

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.7.3**。

## [3.7.2] - 2026-09-09

### Harness

- 将 `mode: primary` 的 **`project-manager`** agent shell 从共享 `agents/` subagent 目录迁出，移至 `packages/opencode/agents/`（仅 OpenCode 使用）。各宿主插件面（ZCode / omp / Claude-plugin manifest）不再把 PM 注册为 subagent——PM 入口保持 `pm` skill；OpenCode bundle 时并入 `harness-agents/`。
- 同步更新 omp/dsh 镜像契约与宿主文档。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.7.2**。

## [3.7.1] - 2026-09-09

### Harness

- **CLI 与插件版本漂移一条命令即可发现，覆盖全部受支持宿主**：`mstar-harness doctor --target <host>` 通过各宿主本地发现（opencode 包缓存、cursor 插件检出清单、codex/omp `plugin list --json`、zcode 插件缓存、dsh 全部 profile 的 node_modules、kimi 的 `$KIMI_CODE_HOME/plugins/managed`；多个版本取最高 semver）对比运行中的 CLI 版本与已安装的 Morning Star 插件版本，并按方向给出一条提示——CLI 较新 → 各宿主的插件更新提示，插件较新 → 更新全局 CLI（`npm i -g @mstar-harness/cli@latest`）——仅为信息性 note，不会成为 doctor 错误、也不改变退出码；`mstar-harness-core` 版本漂移契约已更新为全宿主覆盖。
- `kimi` 以最小适配器加入受支持安装目标：doctor 报告解析后的 `$KIMI_CODE_HOME/plugins/managed` 位置且不要求 kimi 二进制存在；init 仅输出提示——插件安装与更新经 Kimi TUI 的 `/plugins install` 完成。
- **Marketplace 清单现在固定插件版本。** `.claude-plugin/marketplace.json` 与根 `marketplace.json` 在 `morning-star-harness` 插件条目上携带 `version`，且两份清单加入发布版本面——`release:prepare` 在 `plugins[0].version` 处提升、`release:validate` 在同一路径把关，ZCode marketplace 刷新即可检测到新版本。
- **ZCode bootstrap marketplace 条目携带 `version`。** CLI 以 CLI 发布版本作为种子；ZCode marketplace 刷新会用仓库随附清单覆盖种子。doctor 有意不按版本偏差把关——快照比已装 CLI 新或旧正是更新信号本身，而非异常状态。
- **Worktree 门禁现在区分 Git checkout 身份与物理路径嵌套。** 位于 control checkout 内的真实 linked worktree（文档化的 `.worktrees` 布局）通过 L1 预派发检查与 bound SDD 执行上下文；同一 control checkout、其普通子目录或 symlink 别名即使声明分支与 control 分支相同也被拒绝。Git 探测失败沿用既有有界超时 fail-closed。
- **control checkout 根由 git 探测推导，而非 `dirname(harness)`。** `resolveSddExecutionContext` 解析声明 harness 根的真实仓库 top-level（`git rev-parse --show-toplevel`，有界且 fail-closed），因此 `.mstarc`/override 嵌套 harness（如 `<control>/state/.mstar`）在 standalone 与 active-lease 上下文中以相同方式把关同 checkout 隔离；无法解析的根 fail-closed。
- **单一共享 checkout 身份判定。** `l1PreDispatchCheck`、`assertControlVsFeaturePath` 与 `resolveSddExecutionContext`（`sdd.context.feature-in-control` 门禁）共享 `isDistinctCheckout`（按 canonical per-worktree git dir 比较）——无 `.worktrees` 名称特判、无重复 containment 规则，control-harness-inside-feature、路径逃逸、lease 与分支保护保持不变。
- **ZCode 协调写入门禁**：新增引擎内置的 PreToolUse（`Write|Edit`）进程钩子 `hooks/mstar-write-gate.mjs` —— hard 模式仓库对 harness 协调文档（status.json、workflow 快照、项目登记）的写入以 exit 2 + 可操作的 stderr 理由拦截（stdout 恒为空）；soft 模式与非 harness 写入静默放行；可用 `MSTAR_WRITE_GATE=off` 按会话关闭。
- **编辑校验重构后的结果（ZCode 宿主）**：确定性编辑（`old_string` + `new_string` 唯一匹配，或 `replace_all`）现在校验重构后的内容而非编辑前落盘状态 —— 确定性的破坏性编辑在 hard 模式下会被拦截；歧义或不可重构的编辑保持编辑前回退。
- **超大协调文档在 ZCode 宿主上现为违规**：超过 2 MiB 校验预算的内容或落盘目标产生 `status.oversized`（hard 模式拦截并在理由中给出逃生口，而非静默放行；omp 保持默认静默放行）。
- **omp 移除钩子懒加载（版本化分歧）**：引擎在构建期内联，过期的 engine dist 现在会让 omp 构建失败而非静默降级；Gate-1 的拦截/放行判定与理由字符串不变（golden fixture 矩阵验证）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单、便携式 Agent Plugins 清单及两份 marketplace 清单：**→ 3.7.1**。

## [3.7.0] - 2026-09-08

### Harness

- 迭代技能（mstar-iteration）渐进式披露重构：主 SKILL.md 收敛为 122 行 phase 路由表（仅保留唯一路由表 + 通用不变量，重构前 408 行）；Phase 1 启动细节移至新文件 `skills/mstar-iteration/references/phase-1-prepare.md`，Phase 2 循环细节并入 `references/phase-2-worktree-lease.md`，start/drive/resume/close/PR 每条路由只命名一个 phase reference——结构性逐路由字节下降 23–56%（路由集由 37 项 closure 测试钉住；字节数据见 plan eval 证据，非观测模型加载）。
- 命令（`iteration-start/drive/loop`）、PM 角色引用与 helper-discovery 指针全部重定向到 phase reference；生命周期规则无重复（phase 路由表是唯一派发表；§2.6 作为跨阶段 SSOT 留在主文件）。
- 冻结 30 用例 skill-eval 语料（v28）新增五个对抗性 phase 边界用例（并行评审链、Phase 3 塌缩、提前开 PR、错误阶段 resume、覆盖暂停），折叠进既有用例 id 并钉住 product→architect→writing-specialist 顺序链；Cursor routing-evals 升至 v28 并新增五条对应回归用例。
- 证据：共享 30 用例语料上的 paired dev 对比已完成（candidate `cef1675c` vs 原始基线 `ec7cc1bc`：17/20 vs 17/20，失败集完全一致，零候选侧回归，0 基础设施错误）；冻结三重复 heldout **未完成（24/60）**——真实模型运行被用户配额指令封顶，剩余验证由用户按 plan eval RUNBOOK 自行执行；逐路由检查了首轮与 resume 的 trace 观测读取（合成 fixture 未物化 skill 闭包，路由加载下降保持为结构性字节结论而非因果模型加载结论）；drift/standalone 全绿。
- **根因修复**旧版 plugin-scanner 的 `SHELL_INJECTION_PATTERN` 误报，而非依赖压制：`packages/dsh` 命令 frontmatter 解析改为逐行匹配 label + 静态值正则（不再用 label 动态拼 `RegExp`）；engine 审计子进程测试改为纯字符串拼接构建脚本（`Bun.spawnSync` 附近不再出现模板字符串）。仓库根 **`.plugin-scanner.toml`** 现仅将 `UNICODE_OBFUSCATED_INSTRUCTION` 降级为 `medium`——这是仓库侧无法修复的残余：cisco 混淆指令签名正则无词边界（"readability→token"、"ready→environment"），双语文档中的普通中文文本在 awesome-ai-plugins 旧扫描栈（`plugin-scanner` 2.0.1116 + `cisco-ai-skill-scanner` 2.0.14）下必触发。我们的锁定栈（scanner 3.0.104 + cisco 2.0.12）不受影响，且自身 CI 不加载仓库配置（`trust_repository_policy: false`）；发现项保持可见，仅解除旧栈 `high` 门禁。
- 移除跟踪代码注释、测试名称与迁移夹具中的本地 harness 溯源引用（plan/迭代/QC 报告编号）。
- 深度静态安全扫描后的 CLI 路径处理加固：含 `..` 段的相对 `--output` 现在被拒绝（此前可越出项目根）；agent-plugin 安装校验要求插件根为真实目录，manifest/MCP/skill 组件路径改为字面量拼接；lint 目标收集与 tracked 文件列举对 readdir 条目名做守卫后拼接；自有 PR review 工件路径按 worktree 旁单段名构造。
- skill-eval 全面转为自动化 / 测试驱动：移除 argv CLI 分发入口（`scripts/skill-eval/index.ts` 与 `manifest.ts` 的 stage 入口），各阶段改为经导出函数（`prepareManifest`、`executeManifest`、report 构建器）程序化调用；进程 spawn 仍隔离在 `node-launch.ts` 适配模块，`manifest.cli.path` 启动前校验（绝对本地路径、拒绝 URL scheme 与控制字符）并做 realpath 规范化；`canonicalJson` 键序不再依赖数组 `sort()`，并以字节稳定性等价测试钉住。
- SDD 交接统一携带绝对目的地契约：fresh/resume/审查者提示模板写明绝对控制根、feature worktree/cwd、plan、brief/report 与 context 文件路径；原生托管子代理先观察 pwd/分支再写入，并明确声明后续主动 `chdir`、绝对路径写入或宿主原生编辑工具（`apply_patch`）不被拦截。
- 新增绑定 SDD 执行面（spec A3）：`mstar sdd exec --context <context.json> -- <argv>` 以 feature worktree 为子进程起始 cwd（无 shell，退出码 1 门禁 / 2 用法 / 127 未找到 / 128+n 信号）；`mstar sdd check-context` 门禁 `source|artifact|launch` 动作；`task-brief`/`review-package` 支持 `--context` 先校验目的地再写入并输出绝对路径。新增因果重放套件：同一相对路径写入器 raw 启动复现错写 primary、绑定启动仅改 feature（全部使用一次性 fixture）。
- Engine 新增导出：`resolveSddExecutionContext`、`checkSddAction`、`runInSddContext` —— 复用既有 lease/branch/path 机制的有界动作检查；无全局加固，不做沙箱声明。
- 新增 **仅维护用的技能评估基线工具**（`scripts/skill-eval/`）：冻结的 30 条用例语料（5 条路由 x 6，每路由 dev4/heldout2，含首跑/续跑与假通过/错检出陷阱）、零模型调用的不可变 manifest `prepare` 阶段（exit 0/2）、argv 数组子进程 `run` 阶段（真实 CLI 执行、证据留档、可恢复调度，pass/fail/unverified/infrastructure 诚实判级，exit 0/1/2），以及不重跑模型的 `report` 汇总阶段。
- 已记录真实冒烟基线：在 codex-cli 0.144.1 上验证了工具机制（闭包哨兵读取、workspace-write 隔离写入、精确 session-id 续跑）；事件流中无观测模型身份、用量归属未验证——两者均以显式 null 留档，不做任何固定模型疗效声明。
- **证据门控的热路径技能瘦身**：从四个 standard 预设热路径文件（`mstar-harness-core`、`mstar-coding-behavior`、`mstar-dispatch-gates`、`mstar-roles/_shared/leaf-executor-core.md`）移除重复规则与模型原生通用教学内容——8 个有界消融批次，主体文件集合 −8,419 字节（−14.5%）——每条移除行都在冻结的 `scripts/skill-eval/ablations.json` 清单中携带来源、移除依据、恢复记录与存活属主。
- **记录行为证据而不作断言**：每个批次仅在固定配对 dev 运行显示零新增 critical（授权 / 错误检出 / 假通过）失败且无正常成功回归（17/20 对 17/20）后才采纳；最终候选已重新冻结（基线 `c4e338a0`、候选 `4a750601`），用于 baseline/candidate/minimal 三次重复交错对比，heldout 评分留给 QA 独立裁决。token 级负载效应仍未验证（`usageBasis=unknown`）；不作任何效力或成本断言。
- **受保护语义不动**：用户政策 #109/#144/#153/#156/#167、engine-legacy 条件档案、`Skill presets: none` 下的 engine-absent 回退可达性、以及所有负向约束属主全部保留并由 `scripts/skill-eval/closure.test.ts`（24 个测试）锚定；`validation:drift` 保持 exit 0。
- **跨宿主统一的 skill lint 分类策略**：CLI `mstar skill lint`、dsh skill-lint 门禁与 drift Guard 5 改为消费共享 Engine 分类器 `classifySkillLint`（精确 `mstar-harness-core` → 五问豁免，`mstar-skill-authoring` → 严格 authoring，其余 `mstar-*` → runtime 别名表，其它一律严格 authoring）。身份取自已解析的技能目录 basename，而绝非 YAML `name`，已交付的 runtime 技能不再得到互相矛盾的 dsh/CLI 判定；frontmatter 与 ephemeral-citation 检查在所有 profile 下保持生效，dsh 内容盲修复行为不变。
- **真实语料一致性 + 漂移敏感性证据**：在已交付语料上记录修改前后真实 lint 判定（修复前 dsh 以 authoring 模式误判 15/20 个 `mstar-*` 技能；候选实现下 dsh、CLI 与 Guard 5 对 18 个 runtime 技能全部通过、0 违规），并以红探针证明：故意错配的分类或删除真实标题都会使语料守卫变红。
- 确立 **`mstar-roles` 为唯一加载选择权威**：角色 hub 拥有 `Skill presets:` 决策（身份优先；显式 `none` / 省略即 standard / 具名预设 / trivial 路由；未知预设直接拒绝而非猜测），`mstar-harness-core` 仍是生命周期/授权权威并指向 hub，不再要求所有专题无条件先读 core。
- 使 `Skill presets: none` 自洽：角色身份、共享 leaf 安全边界与角色自有 QC/QA 证据义务在不加载可选专题时依然可达；`none` 不授予委托、不豁免门禁。
- 移除各角色 reference 中重复的预设解释文字（各自仅保留成员清单），并收紧 Engine `lintLoadOrder` 契约：roles-hub bootstrap 是唯一被识别的例外——任意专题豁免仍然失败。
- ZCode 插件卡片现在显示 Morning Star **图标与显示名称**：仓库自带的两份 marketplace 清单（`.claude-plugin/marketplace.json`、根 `marketplace.json`）与 CLI `zcode` 引导快照均在 `morning-star-harness` 条目上补齐 `icon` + `displayName`。
- 内置 **ZCode 插件 hooks**（`hooks/hooks.json`）：**SessionStart** 在检测到 harness 工作区时注入一行上下文（{HARNESS_DIR} + `status.json` 摘要 + `mstar-harness-core` 加载指引；非 harness 工作区静默跳过）；**PreToolUse (Bash)** 为 `mstar-branch-worktree` 增加确定性 git 门禁——拦截默认保护分支上的直接 commit（逃生口 `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`）与裸 `git push --force`（必须用 `--force-with-lease`；`MSTAR_BRANCH_GUARD=off` 可整体关闭）。
- 图标与 hooks 行为已同步写入 `INSTALL.md`（ZCode 章节）与 `mstar-host` → `references/zcode.md`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.7.0**。

## [3.6.3] - 2026-09-06

### Harness

- 安全测试中的静态合成凭据改为本地生成的一次性值（随机 token、本地签名 JWT、内存 RSA 与 OpenSSH 密钥），无需 OpenSSH 可执行文件，全部检测与脱敏断言保留。CLI 覆盖新增断言：已跟踪 token 会被发现且输出永不回显其值。
- 引擎审计源码中的占位符掩码注释与 mstar-audit 提示注入规则改为直接陈述不变量，不再引用攻击话术；before/after 配对分类检查确认防御行为不变。
- 加固仓库贡献准备：所有 GitHub Actions 固定到不可变 commit SHA，普通 CI 限为只读权限且不保留 checkout 凭据，新增 GitHub Actions 与 Bun 工作区依赖的每周更新，并发布双语安全漏洞报告政策。发布流程的写权限与推送认证保持不变。
- Kimi 插件 interface 元数据对齐 Kimi Code 支持的展示字段，并补充项目网站链接。仅从 Kimi manifest 移除不受支持的 Codex 风格能力、启动提示与视觉元数据；skills、commands 和会话启动行为保持不变。
- 新增 advisory HOL Plugin Security Scan workflow，覆盖 PR、main 分支推送及手动触发；固定 Action 版本，显式启用 Cisco 技能分析，以 80 分及 high 严重度为阈值，未达阈值时仍保留报告，不信任仓库自带的告警豁免。
- dsh 分发包包含 MIT 许可证及统一安全漏洞报告政策的链接。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.3**。

## [3.6.2] - 2026-09-05

### Harness

- 为 `prReviewSeatPrompt` 新增 **`collectFolded` 席位提示选项**（仅限 Stage 2；与 Stage 1 同用即抛错）：在 `## Budget` 块后追加一条折叠要点，告知 deep 档领域席位自行收集——先读钉扎 diff 包，再开本领域变更文件，且不超预算块；现可经 CLI 新旗标 `mstar pr-review seat-prompt --collect-folded` 触达（引擎守卫以命令错误呈现）。
- Deep PR 评审**默认两波运行（存在钉扎 diff 包时）**：Stage 1 收集波折叠进 Stage 2 领域席位（`collectFolded`），仅在例外时保留收集波（无 `diffFile` 快照、PM 判断），并在报告 `- notes:` 中声明 `collect wave folded (pack)` / `collect wave kept (no pack / PM judgment: <reason>)`；独立跨领域安全席位永不折叠。
- 收紧 **pack-first 有界席位读取**：席位先读钉扎 diff 包，再在 `fileOpenCap` 内定向开本领域文件，`deep` 扇出措辞在 `mstar-audit` 文档与 `/amazing-pr-review` 命令间保持一致。
- 强化 **`collectFolded` 失败即抛守卫**（镜像 Stage-1 矛盾守卫）：`collectFolded` 现要求非空 `diffFile`（钉扎 diff 快照），与独立跨领域安全席位（永不折叠）组合即抛 `TypeError`；`prReviewSizing.collectSeats` / `mstar pr-review size` 说明补充 kept-wave 限定（仅保留收集波时才有 collect 席位），并调和 `pr-review.md` 中 deep 档措辞与折叠默认的一致性。
- PR 评审综合阶段改为**分层三向 vet**：must-fix / should-fix 走完整三向攻击（反例、更简解释、证据可验证）；nit 仅做证据核验（打开被引文件，确认 `file:line` 支撑论断）。领域席位保持完整三向攻击——分层仅作用于主代理综合阶段。
- Stage 2 领域席位现按**每条发现一块固定字段块**返回载荷——字段名与 `finding-format.md` 逐字一致，`Merge class` 紧跟 `Confidence`（lint 强制），`Fix sketch` 一行——保持与唯一校验器（`mstar lint --type finding --pr-variant` → `validateFindingDoc`）lint 兼容；预算上限截断扩展时在载荷尾部声明截断覆盖。
- 发布的评审正文新增**软上限（约 150 行）**，超出即触发时间预算阶梯的降级 ③：nit 折叠进摘要正文（仅展示层——发现绝不丢弃），并在报告 `- notes:` 中声明。
- PR 评审报告 frontmatter 新增**可选 `elapsed` 字段**：`validatePrReviewReport` 接受非负整数分钟（缺省对历史报告合法；格式非法即违规），`/amazing-pr-review` 命令在 worktree-setup 记录起始时间，并把实测墙钟分钟写入 frontmatter。
- 新增 **PR 评审时间预算体系**：engine 常量表 `PR_REVIEW_TIER_BUDGETS`（每档墙钟目标 + 席位上限）作为数字 SSOT，并在 `prReviewSeatPrompt` 席位提示中渲染预算块。
- 新增 **`mstar pr-review budget`** CLI 命令，打印 `quick`/`default`/`deep` 三档预算表，供人工查看与漂移检查。
- `mstar-audit` PR 评审文档与 `/amazing-pr-review` 命令新增 **Budget 列与时间预算降级阶梯**（①读深度 ②席位拓扑 ③展示，附永不降级清单）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.2**。

## [3.6.1] - 2026-09-03

### Harness

- 移除 INSTALL.md marketplace 版本锚点及其发布工具链:`release:prepare` 不再 bump INSTALL.md 中带引号的 `"version"` 字段,`release:validate` 也不再要求它——ZCode marketplace 示例与各 marketplace catalog 均无版本字段,安装时版本取自 `.zcode-plugin/plugin.json`。作为 #183/#184 的后续:该锚点唯一的用途就是被发布工具 bump,因此连同工具一起移除,而非恢复。
- 将 14 个仓库根 agent 壳文件(`agents/*.md`)的 frontmatter 统一改为**单行带引号的英文 `description`**。ZCode 的平铺 agent frontmatter 解析器不支持 `|-` 块标量——会把字面量 `|-` 解析成 description,并静默丢弃嵌套的 `tools`/`permission` 映射,导致插件 agent 条目的触发描述损坏。措辞不变(逐字复用现有英文行);`mode`/`tools`/`permission` 为 OpenCode 语义,保持原样。
- 修正 `mstar-host` 的 ZCode 宿主契约:当前 ZCode **会**把 Morning Star 角色 agents(`agents/*.md`)注册为可调用的 `subagent_type`——派发改为优先**裸角色 id**(如 `fullstack-dev`),保留 `general-purpose` 作为通用回退,且因角色壳很薄仍强制 C5b prompt + skill-load 绑定;`zcode.md` 自带 C5/C5b SSOT(共享角色绑定文档收归 Kimi 专用,ZCode 不再加载)。同时记录 ZCode frontmatter 约束(单行带引号英文 `description`;`|-` 块与嵌套 `tools`/`permission` 会被静默破坏/丢弃),以及仓库内置 `.claude-plugin/marketplace.json` 后 marketplace 可直接添加。
- 仓库内置 ZCode marketplace manifest(`.claude-plugin/marketplace.json`,根 `marketplace.json` 作回退),ZCode 刷新 `github` 源 marketplace 时可直接在仓库内发现目录——此前刷新会报 `Marketplace manifest not found in GitHub repo`。插件条目使用 `github` source 且不钉版本,安装时版本取自 `.zcode-plugin/plugin.json`。
- 对齐 `zcode` 适配器:`init` 写入的本地 marketplace 快照不再钉插件版本,`doctor` 接受无版本条目(ZCode 刷新成功后会用仓库 manifest 覆盖该快照)。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.1**。

## [3.6.0] - 2026-09-03

### Harness

- **新增 `@mstar-harness/omp` npm 包**：`omp plugin install @mstar-harness/omp` 现在无需任何本地构建即可工作——omp hook 与六个 `mstar_*` 工具在构建时将引擎**内联打包**（零运行时 `@mstar-harness/engine` 解析），修复第三方安装时的 `Cannot find package '@mstar-harness/engine'`。文档（`INSTALL.md`、`README.md`/`README_CN.md`、`mstar-host` omp 参考）与 CLI omp 适配器均改为优先 npm 安装路径；维护者 `omp plugin link` 路径为 `<repo>/packages/omp`（需先在检出中执行 `bun install && bun run engine:build && bun run --cwd packages/omp build`）。
- **破坏性变更（有意为之）**：仓库根 `hooks/` 与 `tools/` 移入 `packages/omp/src/`——omp hook/tools 现为 omp 专属包表面。依赖仓库根 `hooks/pre/mstar-gates.ts` / `tools/mstar_*` 路径者须改用包内路径（源码 `packages/omp/src/…`，安装后的 npm 树 `<pkg>/hooks/` + `<pkg>/tools/`）。维护者 `omp plugin link` 路径现为 `<repo>/packages/omp`（需先构建）——链接仓库根不再提供运行时门禁。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.0**。

## [3.6.0-alpha.4] - 2026-09-03

### Harness

- **PR review diff 快照**：`mstar pr-review worktree-setup` 现在把 review diff 基准固定为 sidecar 旁的快照文件（`<parent-of-worktree>/.<wt-dirname>.prreview.diff`，setup 输出以 `diffFile` 打印；`--diff` / `--working-tree` 模式为 `null`），使每个 Stage 1/2 seat 读取同一份固定 diff 而非重跑 git —— `mstar pr-review seat-prompt` 以 `--diff-file` 透传，prompt 增加「先读 pinned diff 快照」ingredient；cleanup 随 sidecar 一并删除快照，快照捕获纳入 worktree rollback，失败的 setup 不会遗留孤儿 worktree。
- **Worktree 约定与所有权**：review worktree 默认落在 `<repoRoot>/.worktrees/review-…`（`mstar-branch-worktree` 约定；目标仓库未忽略 `.worktrees/` 时自动写入 `.git/info/exclude`），不再用 repo 根的兄弟目录；`worktree-cleanup` 只删除身份（dev/ino/mtime、链接数）与 setup 记录一致的快照——路径上的替换文件或外来文件一律原地保留，已存在的 sidecar 会让 setup 拒绝并提示 `worktree-cleanup`，而不是删除它。
- 将 `amazing-pr-review` command 精简为瘦启动器：全部流程契约收敛到 `mstar-audit/references/pr-review.md`（tier 阶梯、三阶段流水线、worktree isolation、posting、report archive、batch），消除 command 正文中的重复规则文本。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.0-alpha.4**。

## [3.6.0-alpha.3] - 2026-08-31

### CLI

- Codex 安装改为仓库自带 marketplace：仓库新增 `.agents/plugins/marketplace.json`（marketplace 名 `mstar-repo`，插件根 = 仓库根），`npx @mstar-harness/cli init --target codex` 通过 `codex plugin marketplace add btspoony/mstar-harness --ref main` 注册 git marketplace（本地条目路径由 `~/.agents/plugins/marketplace.json` 迁移到仓库 marketplace）。安装命令为 `codex plugin add morning-star-harness@mstar-repo`；`codex plugin marketplace upgrade` 可刷新快照。`doctor --target codex` 通过 codex CLI 校验 marketplace 注册，旧 `personal` 条目以迁移提示展示；Codex 自定义 agent `.toml` 软链接仍来自共享 `~/.mstar/harness` checkout。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.0-alpha.3**。

## [3.6.0-alpha.2] - 2026-08-31

### Harness

- 修复 **iteration-close（Phase 3）递交锚点**：§3.5 close commit 现为**分支锚定 + fail-closed**——任何 `git add` 之前必须校验 `git branch --show-current` 等于 `spec_integration_branch`（来自 snapshot `branch.integration` / compass）；mismatch 即 STOP，tracked 产物（`knowledge/`、`specs/`、`CONCEPTS.md`）改在集成分支检出上重写，不再把 compound 产物递交到控制分支（如 `main`）。引擎 `iteration gate` 分支探针（`--branch` / `--integration` / `--target`）接入 §3.5 提交前校验。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.0-alpha.2**。

## [3.6.0-alpha.1] - 2026-08-31

### Harness

- `mstar-harness-core` 新增「核心研发守则」：七条全局工程不变量 —— 不留向后兼容层（删除废弃路径）、最简实现、拒绝投机抽象/配置/间接层、分层生长（永远在可工作产品之上叠加，不用未完成的复杂度换可工作的产品）、组件模块化且关注点分离、优先成熟维护良好的库、先复用项目内依赖再考虑新包、架构决策面向长期（不接受注定被替换的权宜之计）。注入强制入口 skill，所有角色统一加载；实现级操作细节仍在 `mstar-coding-behavior`，其 Simplicity First 节已回链守则，防止两层漂移。
- 守则出处已记入 `ATTRIBUTION.md`（来源：Marcos Hernanz 的 X 帖子）。
- 预发布版本（`X.Y.Z-suffix`，如 `3.6.0-alpha.1`）现可完整走通 `release:prepare` / `release:validate` / 发布流程：npm 以 `alpha` dist-tag 发布（绝不触碰 `latest`），GitHub Release 标记为预发布，INSTALL.md 市场示例保持在上一个稳定版本。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.6.0-alpha.1**。

## [3.5.1] - 2026-08-28

### Harness

- 修复 git/托管安装（`omp plugin install github:btspoony/mstar-harness`、`bun add github:…`）在依赖解析阶段失败的问题：根清单的 `@mstar-harness/engine` 依赖使用了仅在打包期可用的 `workspace:*` 协议，脱离 monorepo 无法解析。现改为 `^3.5.0`，托管安装从 npm 拉取；本地开发检出仍链接 workspace 成员。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.5.1**。

## [3.5.0] - 2026-08-28

### Harness

- 新增可插拔 **ArtifactStore** 用于 JSON 协调文档持久化：`status.json`、workflow snapshots 与 project residuals 现经 `ArtifactStore.put` / `get` 落盘（默认 `FsStore` 保持既有 `{HARNESS_DIR}` 路径与原子写语义）。集成方可经 `setArtifactStore` 在进程内挂载自有存储，或经 `MSTAR_STORE_MODULE` / `--store` 按命令挂载——仅限文件系统路径，URI scheme 在 `import()` 前一律拒绝。
- 新增 `mstar-harness persist <kind> --key <key> [--file <path>|--stdin] [--store <module>] [--schema <id>]` 与 `mstar-harness persist get <kind> --key <key> [--store <module>]`，支持 `status` / `snapshot` / `residuals` / `review` / `json`，put 前先运行既有 kind 校验器。
- `mstar-harness init` 成功运行后会自动全局安装**匹配版本**的 `@mstar-harness/cli`，使 `mstar-harness` 二进制进入 PATH 供引擎校验命令使用。PATH 上版本已匹配时跳过安装；npm 出错时 fail-soft（init 仍以 0 退出）；可用 `--no-global-cli` 跳过；`--dry-run` 只打印将执行的 `npm i -g` 命令而不执行。
- `mstar-harness doctor` 现在会对每个 target 打印一条非致命 CLI-on-PATH 提示（缺失 / 版本不匹配 / 匹配）。
- mstar-dispatch-gates：角色绑定字段自检的宿主列改由 `mstar-host` §Detect active host 的 tool-shape 检测裁决，明确禁止以 config 路径/仓库内容判定宿主（防止把其他宿主的派发键名——如 OpenCode 的 `subagent`——误用到 task 工具 schema 为 `agent` 的 omp 会话）。
- 新增一等公民 **review JSON kind**（`mstar.review/v1`）：`synthesizeReview` 将已核验 findings 折叠为可校验的 envelope（verdict/tally 来自 `computePrTally`），`mstar-harness persist review` 在写入前校验 envelope（拒绝 inspector M1 词汇），`pr-deep-review` / `amazing-pr-review` Stage 3 必须持久化该 envelope —— Markdown 报告仅为可选的人工副本。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.5.0**。

## [3.4.1] - 2026-08-27

### Harness

- **反递归预检改为 caller 语义（修复 #156）**：`composeDispatchGate` 不再把宿主角色绑定字段当作派发方身份送入 `antiRecursionPrecheck`——在 omp/OpenCode/Cursor 上该字段（`agent` / `subagent` / `subagent_type`）携带的是派发**目标**，而目标 == `Execute as` 正是文档规定的 C5 合规派发模式，导致 `Enforcement: hard` 下每个正确派发都被 `dispatch.anti-recursion.self-type` 硬阻断、省略字段又被 `empty-binding` 硬阻断（不存在合规绑定）。组合现接受 `caller`（派发方自身角色）+ `callerRequired`：仅在有 caller 绑定时运行预检，仅在宿主契约强制该绑定（dsh）时对空绑定 fail-closed。`agent` 选项已移除——调用方迁移到 `caller`。
- **omp 插件**：Gate 2（任务派发）不再运行反递归分支（omp `tool_call` 事件无 caller 身份；NEVER 红线经 `mstar-dispatch-gates` 保持 prompt 级），文档规定的 `agent: "<Execute as role-id>"` 模式在 hard 下不再被阻断。派发 gate 现同时遵从仓库级 `.mstarc` / compass `enforcement: hard`（此前仅读 header flag——hard compass 不会加固 Gate 2，与 Gate 1 及 dsh `resolveDispatchHard` 分叉）；soft 模式派发违规改为经 extension logger warn 输出而非静默丢弃（与 opencode 对齐；静默丢弃正是 #156 钳制潜伏五个迭代的原因）。
- **OpenCode 侧**：`validateDispatchAssignment` 移除 `subagentType` 管线（派发目标不是反递归信号），并在 Assignment header flag 之下叠加仓库级 `.mstarc`/compass hard 设置，与 status 写入 gate 及 dsh 对齐。合规派发不再产生 `self-type` / `empty-binding` 告警；hard 仓库现在会把无 flag 的派发违规升级为 error 级 + `hardBlocked`。
- **dsh 侧**：`dispatchGateCore` 传入 `caller: config.dispatchBinding ?? ''` + `callerRequired: true`——行为不变（自我递归 critical；未设置绑定在 hard 下 fail-closed）。`mstar_dispatch_validate` 的 `agent` 参数更名为 `caller`（派发方自身角色；未知时省略）。
- **文档**：`mstar-dispatch-gates` 记录 caller-vs-target 的 engine 执行范围；`mstar-host/references/omp.md` 新增 Gate 2 反递归范围说明；修正 dsh `dispatchBinding` 过时的「跳过预检」描述为 fail-closed 契约。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.4.1**。

## [3.4.0] - 2026-08-27

### Harness

- 将 `/pr-deep-review` 改名为 `/amazing-pr-review`（干净切换，无 alias），并落地三档强度：`quick`（单趟 1 席，收集 + 审查同席）/ `default`（无 flag 默认档——2 个领域席，收集合入领域席，席位精简）/ `deep`（原完整三阶段流水线：collect → domain review → main-agent synthesis，4–7 席）。档位由显式关键字或变更形状推断；默认档不再全量扇出完整席位计划。
- 审查安全评审中的确定性静态检查现为机械化的 engine 代码并提供 CLI 入口：`mstar audit secret-scan [path]` 以只读方式遍历 git 追踪文件，经 `scanSecrets` 打印 `{file, line, type}` findings（绝不打印值），命中即 exit 1；pattern 覆盖 provider key 形状（AKIA/ASIA、sk-ant-、ghp_/github_pat_、sk_live_、sk-、xox[baprs]-、JWT、私钥块）、never-commit 文件名（`.env*`、`*.pem`、`*.key`、`id_rsa`、credentials/service-account JSON、git-credentials）、CI/IaC 泄漏形状（Actions 明文 `env:` 块条目与同行赋值、Docker `ENV`/`ARG`、Terraform `password =`），并排除安全占位符（`${ENV_VAR}`、`process.env.X`）。`mstar audit supply-chain [path]` 执行 `supplyChainChecks`：跨已知 lockfile 集合的 lockfile-missing / lockfile-duplicate、`action-unpinned`（`@main`/`@latest`，容忍行尾注释，SHA 锁定视为干净）与 `pull_request_target-head` 的 PR head checkout；可达性 triage 仍留给 reviewer。
- 凭证 pattern 现有单一事实来源：`packages/engine/src/audit.ts` 的 `WHOLE_MATCH_PATTERNS` / `VALUE_PATTERNS` 同时支撑 `redactSecrets` 与 `scanSecrets`，完成 engine 与 prose 双表漂移的对账——engine 表补入细粒度 GitHub PAT（`github_pat_`）与 Stripe live key（`sk_live_`）。`scaffoldAuditPlan` 对 finding 的 evidence/description 统一 wire `redactSecrets`，使脚手架产物兑现 redaction 承诺；`security-review.md` §6 将重复的 pattern 列表缩为指向 `mstar audit secret-scan` 的 engine-check pointer，仅保留纪律性散文。
- 将 deferred-PR backlog 注册程序化：`mstar status backlog-register` / `mstar status backlog-close` 取代 `skills/mstar-audit/references/pr-review.md` 中手写的 python 锁协议。engine `appendProjectRegisterEntries` / `closeProjectRegisterEntry` 在 `withStatusWriteLock` 内执行原子 temp+rename 写入（崩溃安全、fail-loud 校验）；同日 key bump（`-2`、`-3`…）与 entry-id 唯一性在锁内强制（B-9）。
- **角色参考：** 为开发角色（`fullstack-dev`、`fullstack-dev-2`、`frontend-dev`）的 Role Mission 增加一句共享编码哲学：“YAGNI 是你的编程哲学，PDCA 是你的行为规范。”
- **角色参考：** 将执行角色 Role Mission 统一为第二人称 “You are …” 写法（`qa-engineer`、`prompt-engineer`、`ops-engineer`、`fullstack-dev-shared`）；`project-manager` 作为主控保留 Identity 段例外。
- 在 README 徽章行（Last commit 之前）新增 `@mstar-harness/cli`、`@mstar-harness/dsh`、`@mstar-harness/opencode` 三个 **npm 总下载量** 徽章。
- 重构 `amazing-pr-review` 批量语义为**一个 session = 一个 PR**：传入多个 PR 时只对**第一个**执行完整三阶段深审；其余 PR 登记为 `{PROJECT_DIR}/_default/residuals.json` 中的 audit todos（`decision: defer`、`target: next session`、`tracking: pr-deep-review backlog`），并在报告中建议为每个剩余 PR 开独立 session。移除旧的四坐席 N/4 批量扇出模型。
- 将单 PR 深审重构为**三阶段流水线**（收集 → 领域审查 → 主代理合成）：轻量只读收集席按领域扇出，mstar 内置角色按领域做 code+security 审查，主代理去重、三路核验并发布唯一一条 GitHub Review。发布权移交主代理，领域席/收集席不发布。扇出规模驱动，复用既有 ~300 行规模带。
- 将**三阶段流水线**与 **one session = one PR** 语义同步到 skill core、角色契约与用户可见文档：`mstar-audit` SKILL.md（`pr` 变体分派、Hard Rule 2）、`mstar-roles` 共享 Audit Mode 与 `code-reviewer.md` Mode C（每个席位——collect 或 domain——都在 result payload 中返回证据/findings：任何席位可能写阻断，证据文件由主代理代写/汇总；席不产出 verdict、永不发布），以及 README.md / README_CN.md / docs/cli.md。发布权在全部表面统一归**主代理**——评审席永不发布。
- PR 审查的确定性算术与命名契约从 LLM 手算迁入经测试的 engine 代码，并以新的 `mstar pr-review` 命令组暴露：`tally`（由已采纳 findings JSON 计算锁定公式的 tally/verdict/score 并输出逐字两行 chat header）、`report-path`（本地报告/证据文件名解析器，含同日 `-r2`/`-r3` 碰撞递增、绝不捏造 SHA）、`validate-report`（已存报告 frontmatter 校验：verdict 由 tally 推导、score 公式重算、comments 三态）。`mstar-audit/references/pr-review.md` 的 § Tally / § 本地报告命名 / § Output shape 现带有指向这些命令的 engine-check callout。
- PR 审查的外部副作用改为经测试的 engine 代码，并通过新的 `mstar pr-review` 命令组暴露：`post`（由 `planReviewPost` 构建 GitHub Review 计划——owner/repo 只从 PR url 解析、绝不取自 `headRepository`；`event` 锁定为字面量 `COMMENT`；`commit_id = headRefOid`；422 回退至多一次，将被拒的 inline 评论恰好折叠进正文）、`worktree-setup` / `worktree-cleanup`（`pickReviewBranchName` 无碰撞命名循环、显式 refspec fetch、untracked-only 也算非空 changeset 的 `preflightChangeset` 门禁、sidecar 守护的清理——移除树、prune 并只删除被记录的审查分支，受 report-saved 门禁约束）、`size`（`prReviewSizing` ~100/~300/~1000 分档 + 阶段一席位计划、拆分建议、文件体积关注）与 `seat-prompt`（`prReviewSeatPrompt` 骨架：Hard Rules 4/5 原文、payload 返回契约、no-verdict/no-post 条款、`<domain>-<seat>` slug）。Finding 文档新增程序化钩子：`mstar lint --type finding` 由 `validateFindingDoc` 支撑（`### [CATEGORY-NN]` 编号、category/effort/risk/confidence 枚举、证据 `path:line` 形状；`--pr-variant` 下校验 Merge class 的存在/枚举/位置）。
- The SP-A review-tier inference ladder is deterministic engine code: `resolvePrReviewTier` walks explicit keyword → too-large advise-split → sensitive surface → large → small (tiny-mechanical → quick, otherwise default) and throws a conflict error on any two distinct tier keywords; `prReviewSeatPrompt` takes a `tier` so quick/default drop deep-only ingredients (the independent cross-domain security seat, collect-wave fan-out wording; quick additionally shrinks its read-first set), and `mstar pr-review size` prints band + inferred tier + seat plan. `mstar-audit/references/pr-review.md` sections carry engine-check callouts pointing at these commands instead of duplicated never-prose.
- SP-A 审查档位推断梯成为确定性 engine 代码：`resolvePrReviewTier` 按显式关键字 → 过大建议拆分 → 敏感面 → 大改动 → 小改动（tiny-mechanical → quick，否则 default）的顺序判定，出现任意两个不同档位关键字即抛出冲突错误；`prReviewSeatPrompt` 接受 `tier` 参数，quick/default 省略 deep 专属成分（独立跨域安全席、收集波次扇出表述；quick 另会收缩 read-first 清单），`mstar pr-review size` 输出分档 + 推断档位 + 席位计划。`mstar-audit/references/pr-review.md` 各节现带有指向这些命令的 engine-check callout，取代重复的 never 式散文。
- 移除根 `package.json` 的 `postinstall` 钩子（`opencode:bundle-assets` && `dsh:bundle-assets`）——静态安全扫描将其标记为安装期代码执行面（[high] R10）。资产镜像仅在显式运行 `bun run <pkg>:bundle-assets` 或各包 build/prepublish 链时同步。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.4.0**。

## [3.3.0] - 2026-08-25

### Harness

- `mstar-audit` 评审流程加固：`pr-review.md` 新增**输入模式**（未提交工作区 / 单提交评审）、**规模分档**与按变更形态的**升级评审**（schema/API/框架/性能/安全面）、**来源规格发现**（逐条对照验收标准打分）、**标准优先级**与十二项坏味道**基线**（含绑定规则），以及**结构性预设**合并类别与冷静克制的语气契约；`audit-playbook.md` 新增 **Chesterton's Fence** / 过度简化防护与**依赖新增/升级纪律**；`codebase-audit.md` 要求简化/删除类计划必须携带**行为保持验证门禁**；`finding-format.md` 新增**注明重构手法**的 Fix 草图（结构性修复）。
- 新增 **`mstar harness scaffold [path]`**（默认 cwd）一次性 harness 初始化：engine `scaffoldHarness` 现同时预建 `projects/_default/`（`roadmap.md` 含通过 `validateRoadmap` 的 frontmatter 与 `## Direction` 占位，以及通过 `validateProjectRegister` 的空 `residuals.json`）；CLI 在缺失时追加 canonical `.gitignore` snippet、写入最小 `.mstar/AGENTS.md`，并打印 created/skipped 摘要。幂等 —— 在已初始化树上重跑只补缺失件。
- `mstar harness scaffold` 现遵循 `.mstarc`：按 `.mstarc` 声明的 `harness_dir`（或 `MSTAR_HARNESS_DIR` 覆盖）落盘，`projects/_default/` 落在解析后的 `project_dir` 下，并打印解析后的 harness/project 目录。canonical `.gitignore` snippet 仅对默认 `.mstar/` 布局追加 —— 自定义 harness 布局跳过（自行管理 ignore 规则）。`.gitignore` fence 在宽规则缺失但存在 `!.mstar/…` re-include 时，将宽规则拼接到 re-include 之前（gitignore 后者胜出），保证 re-include 仍生效。
- `mstar path resolve` 失败指引由 `mstar init` 改为 `mstar harness scaffold`。
- `mstar-audit`：Security 类别新增 `references/security-review.md` 深查参考——可利用性门槛（具体攻击场景）、attacker/server-controlled 输入源分诊、框架误报豁免表、跨文件数据流扫描、hunting angles，以及扩展面（认证/会话、业务逻辑、客户端、AI/LLM、供应链/CI-CD、基础设施配置、隐私保留）。playbook §2 接线指向该文件；审计索引模板新增 **Needs verification** 与 **Hardening & checked notes** 两节，使每类安全处置都有明确落位；第三方出处集中至根目录 `ATTRIBUTION.md`（技能文件不再携带外链）。
- `mstar-roles` 角色提示词改为**身份优先**：leaf 角色文件以 mission / 职责 / NEVER 规则开头；原顶部 "Required Skill Dependencies" 下沉为文末 **Skill Preset (PM-Activated)** 预设区。专题 skill 由 PM 通过新增的 Assignment `Skill presets:` 字段控制——实质轮次（implementation / QC / QA）缺省即默认该角色的 `standard` 预设；显式 `none`（或 trivial 路由）则以身份执行、不自行加载。QC/QA 角色自有 procedure 文件（`references/qc-specialist/*`、`acceptance-gate.md`）永不门控。`project-manager` 作为核心编排者保持 required reading 不变。
- **dsh 插件**：fallbacks 种子强制加载引导线同步预设模型（`tests/fallbacks-seeds.spec.ts` 与双语 README 镜像更新；配对哈希已重录）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.3.0**。

## [3.2.6] - 2026-08-24

### Harness

- **PR 深审报告模板加固**：`Considered & rejected` 占位符不再把 bullet 短横线包进尖括号（此前一条已发布 review 逐字渲染了 `<finding>` 包裹）；拒绝条目改为 `- **<短标题>**: rejected — <理由>`，并在模板顶部显式声明“尖括号仅是填空槽、永不渲染”；无修复计划时 Plan to fix 整块折叠为单独一行 `none` 而非散文。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.2.6**。

## [3.2.5] - 2026-08-24

### Harness

- **PR 深审默认列出全部发现**：`/pr-deep-review` 移除 `[full]` 参数 —— 完整发现列表（含全部 merge class 与 nits）现在始终出现在 chat 输出与 GitHub Review 中，不再截断。README 命令签名同步更新。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.2.5**。

## [3.2.4] - 2026-08-24

### Harness

- **PR 深审本地报告留档**：`pr` 变体每次审查现会在 `{PROJECT_DIR}/<project-id>/reports/pr-review/`（无项目流程用 `_default`）落盘一份持久 markdown 报告 —— YAML frontmatter 元数据（PR、head SHA、verdict、score、tally、review URL）+ 逐字保存的 GitHub Review 正文；bare branch/diff 审查则存 chat 展示内容。经主 checkout 写入（绝不写入 review worktree 内），于 worktree 清理前保存且不因 POST 失败而跳过；Completion Report 输出形状新增 `- report:` 字段。
- **文档只描述现状**：从运行时 skills 中移除真正已废弃路径的描述 —— `{PLAN_DIR}/reports/`（旧报告目录；无代码引用、无迁移指令）与已停产的 `{HARNESS_DIR}/notes.json`（无代码创建或读取；运行时 notes 走 `workflows/<id>/notes.jsonl`）。经出厂代码核实的兼容行为全部保留：`designs/` 只读 `{SPECS_DIR}` 回退（`resolveSpecsDir`）、legacy 扁平 delivery-compass 的读兼容/迁移指令、`.agents/` 发现链，以及全部 v1→v2 迁移护栏。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.2.4**。

## [3.2.3] - 2026-08-24

### Harness

- **PR 深审报告模板**：GitHub Review 评论改为固定三段式报告 —— 结论区（verdict + 置信度分数 + 四类发现的 emoji 统计表）、陈述区（PR 内容概述、按 merge class 排序的 findings 详述、linked-issue AC、Verified、Considered & rejected）、建议区（可折叠的 **Plan to fix**，以 ```md 围栏块承载修复计划）。Chat 输出契约不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.2.3**。

## [3.2.2] - 2026-08-24

### Harness

- 删除根 Changelog 开头的 **Published harness surfaces** 版本表。各发布面版本已对齐，表头与发布脚本中改写该表的步骤一并移除。每版 `### Version alignment` 块保留。
- **`mstar-harness-core` 护栏改为宿主中立**：`未经用户同意不改 opencode.json、凭据、secrets.env` → `未经用户同意不改宿主配置文件与用户凭据`——共享 skill 不再点名单一宿主的配置文件。
- `/pr-deep-review` 现在基于 finding 计数（tally）输出合并信号：中间结论词 `needs review` 更名为 `needs fixes`，每个已接受的 PR finding 携带 `Merge class`（`must-fix` | `should-fix` | `nit`），输出形状新增 `- score_pct:`（`max(0, 100 - 40*must_fix - 15*should_fix - 3*nit - 10*unverified)`，下限 0）与 `- tally:` 四项计数。结论由 tally 推导（`must-fix ≥ 1` → `blocked`，否则 `should-fix ≥ 1` → `needs fixes`，否则 `ship it`）；关联工单 leftover `unmet` AC 在映射前计入 `should_fix`（不安全则计入 `must_fix`），不另开 finding。`score_pct` 仅为展示反馈，绝不覆盖结论。聊天输出与 GitHub Review `body` 以 `{verdict} · {score_pct}%` 加 tally 行开头；事件仍为 `COMMENT`。发现列表裁剪规则现仅作用于 nits —— 所有 `must-fix` / `should-fix` 都会列出。公式与 tally 标准 SSOT 于 `skills/mstar-audit/references/pr-review.md` § Verdict synthesis / Tally and derived score。
- **Release prep** 在同名分支上的上一份 PR 已关闭或已合并时会**新建** `release vX.Y.Z`，不再把 `gh pr view` 对 closed PR 成功当成原地更新（此前会改 #131 正文却不新建 3.2.2 PR）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.2.2**。

## [3.2.1] - 2026-08-24

### Harness

- `/pr-deep-review` 现在在有 PR 编号时**强制发布** GitHub Review：在 PR 上留下 `COMMENT` 事件的评论（可定位到 diff 行的发现发为行内评论，已写好的后续 plan 以 `<details>` 折叠索引并入摘要正文），输出形状新增 `comments:` 字段。发布流程 SSOT 在 `skills/mstar-audit/references/pr-review.md` § Comment posting；`mstar-audit` Hard Rule 2 与 Audit Mode 角色契约仅为此 GitHub Review POST 开例外（Git 仍只读、不提交）。`code-reviewer` 新增 Mode C（PR review，加载 `pr` 变体）。`commands/pr-deep-review.md` 删除「可选 / 单独显式步骤」措辞。仅聊天输出的结论对 PR 席位不再视为完成。
- README「使用」节重组为三类入口：**通用（不跑迭代）**、**迭代**、**审计与 Review**——第三类将 `/codebase-audit` 与 `/pr-deep-review` 合并为单表同一标题，导语统一说明只读顾问定位并点名 `mstar-audit` 两个变体（此前两者为并列顶级小节；行内 SSOT 尾巴并入导语）。双语对应修改同步落地（README.md / README_CN.md）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.2.1**。

## [3.2.0] - 2026-08-23

### Harness

- 将共享的 plan-output 契约从 `references/codebase-audit.md` 上提至 `mstar-audit` SKILL.md 核心，新增 **`## Plan output (all variants)`** 章节：仅用户选定后才写入的边界、`{PLAN_DIR}/audit-<date>/` 目录布局（README 索引 + 编号 plan 文件）、`plan.main.md` + plan-quality-bar 增强、Status 块字段与状态值、`git rev-parse --short HEAD` 提交戳、以及四步 handoff（promote / 状态机 / fast-track Prepare / SDD 或 inline 派发）。两个变体（`codebase-audit`、`pr-review`）与两个命令（`/codebase-audit`、`/pr-deep-review`）均改引核心章节；`pr-review.md` § Plan output 不再引用 `codebase-audit.md`。Engine audit Status-block 与 scaffold 校验器的 spec 引用同步指向 `mstar-audit SKILL.md § Plan output`；`pr-review.md` § Evidence rules 新增 `finding-format.md` § What disqualifies a finding 引用。提前关闭 residual R1（第三个变体到来时上提——现由 `pr` 变体满足）。
- 将 `mstar-audit` 重构为**变体载体（variant carrier）**：SKILL.md 只保留公共核心（hard rules、recon、attack-and-vet 纪律、变体分发表、output 契约），完整 codebase-audit 细节逐字迁至 `references/codebase-audit.md`（Phase 2 九类别 fan-out 与 subagent prompt 要求、effort 表、scope variants、Phase 4 plan 撰写、audit index / plan 文件输出模板、`mstar audit scaffold` callout、handoff to execution）。`pr-deep-review` 不再加载仅 full-audit 相关的内容；各指针面（`references/pr-review.md`、两个 commands、`code-reviewer` 角色、`mstar-harness-core` 索引）改引公共核心 + 正确变体 reference。
- 新增通用 PR 深度审查命令（`pr-deep-review`）+ `mstar-audit` `pr` variant：worktree 隔离、证据先行、合并前审查结论（`ship it` / `needs review` / `blocked`）、关联工单 AC 卫生与兄弟 PR 批量支持。
- 技能更名：`mstar-plan-conventions` → **`mstar-conventions`**、`mstar-plan-artifacts` → **`mstar-artifacts`**——两个技能是通用 harness 约定（路径、产物），并非 plan 专属，故去掉 `plan-` 前缀。所有活表面已同步（`skills/**` 加载顺序、索引行与交叉引用、`commands/**`、`AGENTS.md`、`README.md` + `README_CN.md` 技能表、`docs/cli.md`、`.cursor/` routing-eval fixtures 与本地校验、`scripts/` 守卫、engine/dsh/cli 源码注释与路径字面量、dsh 测试预期）。历史 changelog 与 engine 测试 fixture 散文保持原样——其中的旧名称作为历史记录是正确的。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.2.0**。

## [3.1.3] - 2026-08-23

### Harness

- **`mstar audit promote`（CLI）**：用户选定后，审计计划可正式进入 v2 工作流状态机，类型为 `type: plan` —— `promoteAuditPlans` 先写工作流快照（`{HARNESS_DIR}/workflows/<id>/snapshot.json`，每个选定计划一行 `PlanRow`：`id` + `title` + `file`），再在根 `status.json` 注册工作流，保证 snapshot-before-register 不变量。`--plans` 接受 README 索引列 id、stem 或 basename；`--workflow` 默认取 `audit-<date>/` 目录 basename；`--harness` 默认取解析到的 `{HARNESS_DIR}`。promote 仍是用户选择后的显式动作——审计本身永不注册（咨询性契约不变）。
- **Engine**：`@mstar-harness/engine` 导出 `promoteAuditPlans`（标题取自审计索引，缺失时回退到 `readPlanFileSummary`）。
- **Harness skills**：`mstar-audit` Handoff 步骤 1 现将 `mstar audit promote <audit-dir> --plans <ids>` 列为首选路径（手写 `mstar-plan-artifacts` 作为回退保留）。
- **三个 CLI `execFileSync` 包装统一为一个 `runCliCommand` 助手**（`packages/cli/src/exec.ts`）：`runCommand`（shared-install）、`runOmp`（omp）、`runDsh`（dsh）变为薄包装，公开签名与行为不变；timeout / env / dry-run 不再可能在三个包装间各自漂移，`runDsh` 保留 `env: process.env` + `timeout` 契约（测试中依赖 PATH 注入 fake dsh）。
- **Engine git env 固定回归测试（仅测试）**：`packages/engine/test/exec-env.test.ts` 断言 `path.ts` / `sdd.ts` / `worktree.ts` 中任何 git `execFileSync` 调用的 options 不得携带空 env（`env: {}` / `env: { PATH: "" }`）——不修改任何生产 env 行为。
- **dsh 插件**：`@deepseek-ai/dsh-*` peer 升级到 `0.1.1-rc.2` 线（`^0.1.1-rc.2`；`@deepseek-ai/cordis` 保持 `^4.0.1`；`dsh-llm-fallbacks` 保持 `^0.3.0`——其 0.3.3 的 peers 为 `^0.1.1-rc.1`，可由 rc.2 线满足）。对照 deepseek-harness @ `b150a55` 的 `0.1.1-rc.1 → 0.1.1-rc.2` diff 验证：变更内容为统一的 image/Files 请求管线与 permission-preset copy-and-default 回退——插件未消费其中任何面（无 image 区域读取、无 attachment 请求 payload、无 permission-preset default-copy 辅助；仅有的 `preset`/`permission` 引用是 `dsh-llm-fallbacks` 角色 seed 注册表与 dsh-core `/permission` 命令先例），零适配层改动。lock 全新解析为单份 `0.1.1-rc.2` 线——任意位置零 `0.1.1-rc.1`（及更旧）副本，无 `dsh-client-web-react` holdover。
- **Engine 公共面**：`redactSecrets` 不再从 `@mstar-harness/engine` barrel 再导出（对从裸包导入的下游为破坏性变更）；该审计模块工具改由新增的 `@mstar-harness/engine/src/audit` 子路径提供，`RedactResult` / `SecretFinding` 类型仍留在 barrel。barrel 引用方需迁移到子路径。
- **dsh**：审计 seam（`packages/dsh/src/gates/seams.ts`）改为从 `./src/audit` 子路径导入 `redactSecrets`，不再走 barrel。
- **三个迭代命令瘦身为薄包装**：共享的 PM 不变量、会话 todos、连续执行 STOP 清单与派发预检 bash（可选 warn-only + `enforcement: hard` fail-fast）统一收敛到 `skills/mstar-iteration/references/command-shared-invariants.md` 单份，`mstar-iteration` 指向该引用。frontmatter 命令名 / `description` / `agent` / `input` 与各命令独有内容（start 的 grill-me、drive 的 helper/完成定义、loop 的不加载 grill-me）保持不变。
- **`mstar-iteration` 描述触发增强**：即使宿主未触发 `/iteration-*` 斜杠命令，"start an iteration" / "drive the iteration" / "run an autonomous loop" 等自然语言也可加载该 skill；阶段标签不再以命令名充当阶段名。
- **技能指针与 callout 卫生**：`mstar-audit` Handoff 第 1 步改为在 `{WORKFLOW_DIR}/<id>/snapshot.json` 注册 workflow 与 plan 行（根 `status.json` v2 仅作 workflows 注册表）；plan-conventions 的 R# 句改为以 `{PROJECT_DIR}/<id>/residuals.json` 为 open 状态 SSOT。
- **加载条件修复**：`mstar-design-md` 在 `architect` 与 `product-manager` 角色引用中改为 **On demand**（仅 UI / design-token 条件触发）；`mstar-compound-refresh` 不再揽下 STRATEGY.md 的 bootstrap（交由 `mstar-strategy` 承接）。
- **Callout 去重守卫**：`drift-lint.ts` 新增 `checkCalloutDuplication`——归一化空白与双语变体后，同一 Engine-check callout 正文出现在多个文件即判定失败；lease（`mstar-plan-artifacts`）与 review seats（`mstar-review-qc`）callout 各保留一份 canonical，其余位置改为一行为指针。
- **共享反递归 NEVER**：五条概念性反递归红线收敛到 `mstar-roles/references/_shared/leaf-executor-core.md`，各角色文件保留角色专属条目并加一行指针。
- **策略文档精简**：`mstar-strategy` 的 create/maintain 长文替换为指向 `project-knowledge-bootstrap.md` Phase 2 的指针（六段式表格与 engine check 保留）。
- **知识使用门禁**：harness 入口、iteration §1、`iteration-start` Research、phase-gates implement 与 `knowledge-and-designs.md` 默认先发现 `{KNOWLEDGE_DIR}/README.md` 索引——即使 `plans[].metadata` 无 knowledge 链接，implementer 也须扫描索引并阅读相关 Active 行（已注册的 metadata 链接仍为强制）。
- 不新增 `audit promote` CLI（由独立的 promote plan 负责）。
- **audit-004 validator CLI 面闭环**：五个 CLI 命令（`mstar status tech-debt`、`mstar status findings-cleanup <plan-id>`、`mstar lease verify-integration`、`mstar worktree qc-alignment <file>`、`mstar host skill-root`）已用 dist 构建产物（`node packages/cli/dist/mstar-harness.js`）对仓库 fixtures 冒烟验证可运行，退出码符合各自文档语义；无任何命令实现改动。残留项 `20260816-audit-004-validator-cli-surface` 原地置为 `lifecycle: resolved`，证据见冒烟输出。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.1.3**。

## [3.1.2] - 2026-08-21

### Harness

- **空宿主绑定的反递归改为失败关闭**：`dispatch.antiRecursionPrecheck` 在宿主角色绑定字段（omp task 条目 `agent` / opencode `subagent` / cursor `subagent_type` / dsh `dispatchBinding`）为空、缺失或仅空白时，现返回 **critical** 级 `dispatch.anti-recursion.empty-binding` 违规——宿主无法证明派发代理未在递归，派发不得在 NEVER 红线未成立的情况下继续。`composeDispatchGate` 不再对空绑定跳过预检（`if (agent !== "")` 跳过已移除）；预检成为唯一决策点，对所有 Assignment 形态文本（含只读 scout/explore，无豁免）均执行。已设置绑定且等于 `Execute as` 时保留既有 critical `dispatch.anti-recursion.self-type`；已设置绑定但 `Execute as` 为空时反递归支路仍为 ok（字段存在性仍归 `validateAssignmentFields`）。
- **OpenCode 表面**：`validateDispatchAssignment`（经 `composeDispatchGate`）在 task 工具未携带 `subagent` / `subagent_type` 键时以 critical 级别警告 `dispatch.anti-recursion.empty-binding`；在 Assignment 自身 `**Enforcement**: hard` 下空绑定会硬阻断（`hardBlocked: true`）。无 `src` 改动——hook 已把默认 `""` 绑定流入 engine 组合。
- **dsh 表面**：`dispatchGateCore` 将 `config.dispatchBinding ?? ''` 传入 engine 组合，未设置绑定时每次 Assignment 形态派发都会发出 `dispatch.anti-recursion.empty-binding`（critical）——warn 模式为 advisory，hard 模式下为 `PreToolDecision { kind: 'deny' }`。启动警告文案不再声称预检被"跳过"：hard 强制下未设置 `dispatchBinding` 现失败关闭，直至绑定被设置。Zod `dispatchBinding` schema 保持不变。
- **dsh 插件**：`@deepseek-ai/dsh-*` peer 升级到 `0.1.1-rc.1` 线（`^0.1.1-rc.1`；`@deepseek-ai/cordis` 保持 `^4.0.1`；`dsh-llm-fallbacks` 重新对齐 `^0.2.0` → `^0.3.0`，使其 peers 落在 `^0.1.1-rc.1`）。对照 deepseek-harness @ `528c682e06` 的 `0.1.0-rc.8 → 0.1.1-rc.1` diff 验证：所有已消费的服务端包仅变更文档/`package.json`，客户端已消费面为纯增量，`__ModuleLoader__` 握手原样存活——零适配层改动。未消费任何 checklist seam（credentials records、pi-ai auth、index-inject、session-projection）。lock 全新解析为单份 `0.1.1-rc.1` 线——任意位置零 `0.1.0-rc.8` 副本，`dsh-client-web-react` rc.7 holdover 已消除（fallbacks 0.3.3 移除了该 peer）；`@oh-my-pi/*` / `@bufbuild/protobuf` 解析与此前 lock 一致。此线未解锁任何此前被阻塞的 mstar-dsh 目标。
- **Plan 写入路径门禁补上符号链接逃逸缺口**：`assertPlanWritingPath` 现对**已存在**的 plan 文件做 canonical 路径与 canonical `{PLAN_DIR}` 的对比（plans 目录本身可以是符号链接的合法布局）。词法上位于 `{PLAN_DIR}` 之下、但 `realpath` 指向其外的 plan 路径，现返回 **high** 级 `plan-path.symlink-escape` 违规，不再返回 `plan-path.ok`；内部别名（`plans/alias.md` → `plans/real.md`）与整目录 `plans/` 符号链接布局仍通过。文件不存在（首次写入）仅做词法检查；意外 fs 错误（EACCES 等）降级为词法判定——门禁绝不抛异常。`plan-path.outside-plan-dir` 与 `plan-path.no-harness` 语义保持不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.1.2**。

## [3.1.1] - 2026-08-20

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.1.1**。

## [3.1.0] - 2026-08-20

### Harness

- **Agent-flow 台账尾部读取**：`readAgentFlow` 现以有界的最新优先尾部方式读取大台账（超过 64 KiB 读取门限）——从 EOF 后向展开、对齐行边界，成倍回溯直至窗口含 `limit` 条完整行——目录层按字节支付 O(window)，不再解析每条历史行。小台账保留原有全量读取路径不变；两条路径共用同一解析漏斗，尾部/全量结果结构上一致。写入路径（追加 + 锁内 500 行截断）保持不变。
- **项目级研究语料**：主题研究（surveys、epic roadmaps、第三方 notes）现存放于 `{PROJECT_DIR}/<id>/references/` — 由 `mstar-project-governance`（Scope 表）、`artifact-storage-paths.md`（路径 SSOT 新行）与 `knowledge-and-designs.md`（边界：研究 ≠ specs ≠ knowledge ≠ 迭代 guides）命名。
- **Engine 文件名列表**：`packages/engine/src/project.ts` 新增 `PROJECT_REFERENCES_DIR` + `listProjectReferenceFiles(projectDir)` — 返回排序相对路径（根级文件 + 一层子目录文件；跳过 `roadmap.md` / `residuals.json` 游离文件；目录缺失 → `[]`）；仅目录元数据，不读文件正文，不做 markdown schema 校验。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.1.0**。

## [3.0.1] - 2026-08-20

### Harness

- **CI 重新运行 dsh 测试与 typecheck**：删除 link-farm 时代的 `dsh:link` 调用与 dsh 源码树可用性 gate（`DSH_SOURCE_DIR` / `~/.dsh/source/current`）——rc.8 的 seam 包改从公共 npm registry 解析，dsh 套件在 CI 无条件执行；install e2e 在 PATH 无 `dsh` bin 时仍自行跳过。测试 fixture 补齐 v3.0.0 新增的 `MstarHarnessState.project` 字段（4 个 spec 共 5 处），修复 main 上 `typecheck:tests` 的既有红态。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.0.1**。

## [3.0.0] - 2026-08-20

### Harness

- **dsh 插件**：`@deepseek-ai/dsh-*` peer 升级到 `0.1.0-rc.8` 线（`^0.1.0-rc.8`；`@deepseek-ai/cordis` 保持 `^4.0.1`）。对照本地 rc.7→rc.8 源码，已消费 seam 无需改适配层：唯一涉及的消费面变化是 `dsh-commands` 的 `CommandRuntime.execute` 新增必填 `images` 参数（插件注册不受影响，仅测试调用点更新）以及 `CommandInvocation` 新增 `attachments` 字段（纯增量）。lock 全新解析为单份 rc.8 hoist（`dsh-client-web-react` 保持 rc.7——npm 最新发布版）；`dsh-llm-fallbacks` 由 0.2.0 移至 0.2.2，9 键服务面 drift STOP gate 同步更新。
- 本仓 harness 目录统一为 `.mstar/`：维护文档并入 `.mstar/docs/`，旧维护根目录移除，探测/override 文档不再提及旧根名。`harnessDir` / `MSTAR_HARNESS_DIR` 语义不变——显式 override 优先；探测顺序保持 `.mstar/` → `.agents/` → `.plans/`/`plans/`。
- `drift-lint` 的 roadmap 引用豁免现识别 `.mstar/` 前缀（gitignored roadmap/ADR 文档）；engine/dsh/opencode 源码引用已更新到新路径。
- `.mstarc` 现在支持 `[config]` 下的全部 harness 目录符号：`plan_dir`、`sdd_dir`（per-plan 基目录）、`iteration_dir`、`knowledge_dir`、`specs_dir`（权威——跳过候选链），外加 `harness_dir`。engine 各解析器（`resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir` / `resolveSpecsDir`）从 harness 目录或其父目录的最近 `.mstarc` 读取；`mstar_path_resolve` 同时输出 knowledge 目录。
- `.mstarc` `[config] enforcement=hard|soft` 声明仓库级硬门禁策略（非法值忽略）。优先级：显式 Config > Assignment `Enforcement: hard` 头标记（仅派发）> `.mstarc` > 迭代 compass > 默认 warn-only——`.mstarc` `soft` 可回滚 hard compass，`hard` 硬化无标记的派发与各闸门。新增 engine `resolveMstarcEnforcement` / `resolveRepoEnforcement`；dsh 各闸门、opencode hook 与 omp hook 现均组合仓库策略。
- 新增 gitignored 的仓库本地配置 **`.mstarc`**（`[config] harness_dir=<dir>`）：harness 根非默认名的仓库可在其中程序化声明根目录——`resolveHarnessDir` 优先于探测读取它（显式 `opts.harnessDir` / `MSTAR_HARNESS_DIR` 仍最高优先），`sddWorkspace` 同步遵循，canonical `.gitignore` 片段（engine / CLI init fence / plan-conventions）默认忽略 `.mstarc`。解析顺序 SSOT 已更新至 `mstar-plan-conventions` § {HARNESS_DIR} 解析顺序。
- tracked 的 `*.ts` / `*.md` 文件不再引用 gitignored 的 harness 产物（`.mstar/` 下的 status.json、plans/、sdd/、iterations/、knowledge/、references/、archived/、docs/ 等路径）：engine/host/测试注释与文档改用 `{HARNESS_DIR}` / 消费者默认值或直接去掉本地路径；drift-lint 的 `.mstar/` 引用豁免已移除（该守卫现在直接强制此规则），规则已写入 AGENTS.md。
- **v3 工作流生命周期 schema（engine）**：生命周期状态从根 `status.json` 的 `plans[]` / `residual_findings` 迁入按工作流的快照（`{HARNESS_DIR}/workflows/<id>/snapshot.json`，`validateWorkflowSnapshot`）与项目 register（`{HARNESS_DIR}/projects/<id>/residuals.json`，`validateProjectRegister`）；v2 根文件只保留 `version` / `updated_at` / 活跃 `workflows[]`。新增目录解析器 `resolveWorkflowDir` / `resolveProjectDir`。
- **`mstar migrate`（CLI）**：v1→v2 树的一次性迁移（`migrateHarnessTree` / `applyMigratePlan`）——v1 根归档到 `archived/status.v1.json`，每个生命周期提升为 `workflows/<id>/snapshot.json`，播种项目 register 与 roadmap，以 v2 根替换为提交点；重跑为幂等 no-op；`--dry-run` 打印步骤计划并把 apply 期校验违规作为 warning 呈现；退出码 0/1/2；`--path` 默认取解析到的 `{HARNESS_DIR}`。
- **CLI / tools / hook 硬切到 v2 输入**：`status validate`（v2 根或快照）、`status tech-debt` / `status findings-cleanup`（项目 register）、`lease verify` / `lease verify-integration` / `iteration gate` / `worktree check`（经 `--workflow <id>` 的工作流快照）、`path resolve`（新增 workflow/project 目录）；`status archive-residuals` 移除（报错桩指向 register 关闭流程）；`tools/mstar_*` 与 omp/opencode Gate 1 hook 校验三类 v3 协调文档，P1-only engine 导出改为懒加载，旧版已发布 engine 下降级为警告而非整体丢失 hook/工具。
- **Skills v2 表面**：退役 `done-compaction` / `plans-done` / `notes.empty` 产物并清除全部引用；将 `mstar-*` skills 的 status/residual/lease/convention 表面改写为 v2 地址（`workflows/<id>/snapshot.json`、`projects/<id>/residuals.json`、`mstar status validate` / `findings-cleanup` / `tech-debt`、`mstar lease verify --workflow <id>`、`mstar iteration gate --workflow <id>`）。
- **`mstar-engine-legacy`**（新增）：engine-absent 宿主条件契约档案——status v1→v2 字段历史、lease 协议、各宿主 QC 座次 N=3/N=1 重述、反递归清单、Engine-check 样板；engine 约束激活时不加载。
- **`mstar-project-governance`**（新增）：`projects/<id>/roadmap.md` 编写约定（frontmatter schema + body 约定，warnings-only）与 `residuals.json` register 生命周期（open → verified close in place、severity 枚举、provenance 字段、`_default` 回退）；schema 与 engine `project.ts` 校验器逐字一致。
- **文档同步**：README.md / README_CN.md 布局描述与工作流图更新为 v2 状态面（workflow snapshot / project register；`.mstarc` 新增 `workflow_dir` / `project_dir` 键）；routing-eval 场景集重指向 v2 产物地址。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 3.0.0**。

## [2.4.1] - 2026-08-17

### Harness

- **dsh 插件**：`@deepseek-ai/dsh-*` peer 升级到 `0.1.0-rc.7` 线（`^0.1.0-rc.7`；`@deepseek-ai/cordis` 保持 `^4.0.1`）。对照本地 rc.6→rc.7 源码，已消费 seam 无需改适配层（`createUserMessage` / `ToolExecution` / `PreToolDecision` / `PreStepDecision` / `FsWriteIntent` / dump-config `disabled: true` 未变；`apps/cli/src` 仅为版本号）。lock 清除所有低于 `0.1.0-rc.7` 的条目——62 个唯一 `@deepseek-ai/dsh-*` 包、每包单份 hoisted、0 个嵌套副本。根 `dependencies` 保持仅 engine。
- **README 可读性**：安装表 Command 用 `<br>` 分行；`npm i -g @mstar-harness/cli` 单独成块；迭代 / 代码库审计表列名为 **命令**（完整签名），**何时** 分行说明。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.4.1**。

## [2.4.0] - 2026-08-17

### Changed

- **dsh 安装目标**：`npx @mstar-harness/cli init --target dsh` 现可一条命令装齐 dsh 全量能力——它运行**两条独立** `dsh plugin --profile web add` 调用（先 `@mstar-harness/dsh`，再 `dsh-llm-fallbacks`；绝不折叠进 patch 文件）。`doctor --target dsh` 逐行报告 `uninstalled` / `disabled` / `mounted`，存在未安装或禁用行时以非 0 退出。`--no-fallbacks`（仅 dsh target 生效）跳过 `dsh-llm-fallbacks` 行；`--dry-run` 纯预览，不探测不执行；重复执行幂等（已装行跳过）。README 双语对、`INSTALL.md`、`docs/cli.md` 已同步。
- **CLI `mstar` bin 别名**：`@mstar-harness/cli` 现随规范名 `mstar-harness` 一起安装第二个可执行文件 `mstar`——两者映射到同一个 `dist/mstar-harness.js` 入口，两个名字可互换（由新增 manifest 测试固定）。`commands/` 中的引用改用 `mstar-harness`（版本稳健：长名存在于每个已发布版本；短别名随本版本发布），`docs/cli.md` 与 README 双语对补充了别名说明。**注意**：`mstar` 属于共享 bin 命名空间——名为 `mstar` 的无关第三方 npm 包声明了同一命令名，未安装 `@mstar-harness/cli` 时裸 `npx mstar …` 只会解析到该第三方工具；脚本中请保持规范名 `mstar-harness`，冲突时用长名。已全局安装旧版的用户，下次升级即可获得 `mstar` shim：`npm i -g @mstar-harness/cli@latest`（或 bun 等价命令）会重链全部已声明 bin。
- **drift-lint 二进制前缀守卫**：`validation:drift` 现在会把 Engine-check callout 中每个反引号 CLI 引用的二进制前缀，与 `packages/cli/package.json` 声明的 `bin` 名称（manifest 为 SSOT）逐一比对，引用不存在的可执行名（如拼写错误 `mstarr`）会导致 drift-lint 失败，而不再是在子命令路径全部校验通过时被静默放过。

### Harness

- **dsh 全量支持（文档）**：`packages/dsh` README 三联的 Install 节现写明一条命令的 CLI 入口（`init --target dsh`——编排两条 `dsh plugin --profile web add` 安装）以及两条行装齐后零配置获得什么：13 个 `mode: subagent` mstar 角色种子、persona 取镜像默认（settings 可 revert、运行时 advisory 报告覆盖），并附 fresh publish 的 `minimumReleaseAge` 窗口提示（重跑 init 或显式 pin 版本）。installed-deployment e2e 闭环：真实 CLI 安装进临时 `DSH_HOME`、从安装产物 boot，断言 13 角色全部 seeded 且 persona 非空。根 README 双语对补充 dsh 全量支持一句。
- **五问 lint 运行时模式**：`lintFiveQuestion(body, mode?)` 新增 `mode: "runtime"`（默认 `"authoring"`，非破坏）与锁定别名表 `RUNTIME_HEADING_ALIASES` —— 标题同义词（如 Workflow→`process`/`playbook`、Decision Rules→`hard rules`/`门禁`、Evidence→`output format`/`证据`、References→`dependencies`/`关系`）对已发布专题 skill 计为对应 canonical 章节。`mstar skill lint` 对 `mstar-*` 目录选 runtime 模式（`mstar-skill-authoring` 恒为 authoring/strict）；`mstar-harness-core` 打印显式 **exempt** 行。Greenfield（authoring）lint 仍要求 canonical 标题。
- **运行时语料对齐**：15 个已发布 `mstar-*` 专题 skill 增加最小标注/薄章节（Evidence ×13、Workflow ×9、References ×6，另补 `mstar-host` 的 load-order/decision-rules 缺口），内容均取自既有素材 —— 全部运行时 skill 通过 runtime 模式五问 lint；`mstar-audit` 零改动。`skills/mstar-skill-authoring/SKILL.md` 记录别名表（运行时语义仍为 SSOT：别名豁免机械 lint，不豁免内容）。
- **drift-lint Guard 5（五问语料冒烟）**：`bun run validation:drift` 现在加载全部已发布运行时 `skills/mstar-*/SKILL.md`（排除 `mstar-harness-core` 与 `mstar-skill-authoring`），剥离 frontmatter 后以 runtime 模式运行 `lintFiveQuestion` —— 删除 Step-3 对齐标题或失去运行时别名覆盖都会令 CI 失败（audit finding 5）。
- **`mstar-skill-authoring` 自身 strict 自检**：fence 感知标题扫描暴露标准自身 `SKILL.md` 为 fence false-green（五问覆盖仅来自 `## 默认 Body 结构` 模板代码块），现已补真实 `## Workflow` / `## 6 条作者原则（Decision Rules，必须遵守）` / `## 验证门控（Evidence，原则 4 + 6）` 章节如实作答，`mstar skill lint skills/mstar-skill-authoring` 通过 strict（authoring）模式。
- **fragment 校验 fail-loud**：`scripts/prepare-release.ts` 现对每个 changelog fragment 的 `packages:` token 按发布面枚举（`root | cli | opencode | engine | dsh`）校验。此前拼错的 token（如 `clii`、`scripts`）不匹配任何 changelog 目标，导致该 fragment 的要点被静默丢弃；现发版准备会在任何 changelog 改动或 fragment 归档前，逐行打印错误并以 exit 1 中止。`validateFragmentPackages` 已导出供测试使用。
- **`mstar roles validate`**：新增 CLI 命令，暴露 mstar-roles skill 目录检查 —— dsh seam `validateRolesState` 的薄镜像：对 roles 目录运行 `validateRoleMapping`，并对每个同级 `mstar-*` skill 运行 `lintLoadOrder`，不可读的同级 skill 尽力跳过。默认路径走项目根解析（`--roles-dir` → `skills/mstar-roles`，`--skills-dir` → 其父目录）；exit 0 打印 OK 与计数，违规 exit 1 且每行一条。`skills/mstar-roles/SKILL.md` 的 engine-check callout 现改为引用 CLI 命令。
- **drift-lint Guard 4**：`scripts/drift-lint.ts` 中的 roles/load-order corpus 护栏（plan 003 Task 2）—— 对每个 `skills/mstar-*/SKILL.md` 文本运行 `lintLoadOrder`（每个都必须在 Load Order / First action 章节声明 `mstar-harness-core`），并对 `skills/mstar-roles` 运行 `validateRoleMapping`（映射/参数表必须与磁盘上的 `references/*.md` 布局一致）；CI drift-lint 现会在角色表或 load-order 回归时失败。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.4.0**。

## [2.3.0] - 2026-08-16

### Harness

- **SDD fix 轮次机械细节**：`mstar-sdd` 新增四条 PM fix 波次派发与收口机械规则——**未验证轮消耗轮次**（fix round 缺少验证证据——reviewer 未确认 / 报告未落盘——视为不 clean，重查并计轮，绝不进入收敛分支）、**全部问题重进**（下一轮 fix dispatch 携带全部 open findings（含上轮未验证项），绝不 slice 丢弃子集）、**跨轮上下文摘录（封顶）**（第 2 轮起 dispatch brief 附前几轮 findings 与处置摘录——约 500 词/轮、总量约 1500 词，为建议值而非硬上限）、**未收敛如实列出**（波次收尾仍有 open findings → 逐条明细 + 明确「重新喂给下一轮 fix 或转 residual 留档」处置，绝不静默收口）。C5 折入 `mstar-sdd` SKILL.md "After all tasks" + `references/file-handoffs.md` 互指（per-task fix loop 适用同一机械）。
- **Residual fail-loud 交接契约**：`mstar-plan-artifacts` 的 `status-and-residuals.md` 现要求 findings 在登记 R# 前必须过 engine 校验——单条过 `validateResidual`、全量过 `validateStatus`；畸形条目（非对象、缺九必填字段 id/title/severity/source/scope/decision/owner/target/tracking 任一、或 severity 非枚举）一律**拒绝**——修正后重写，绝不静默透传、降级写入或先写后补。C6 折入；architect 核验 D-3 分支 = 已覆盖缺测试，故 `packages/engine` 补齐非对象拒绝回归用例（`validateResidual` 级 + `validateStatus` 聚合级各 1，engine 套件 658 pass / 0 fail），零源码 diff、无新增公共 API。
- **CLI `dispatch validate` 非 ASCII 字面量修复**：bun 执行 CLI bundle 时对正则/字符串字面量的原始多字节 UTF-8 解码错误，导致合法的 `Branch policy: direct on main — <reason>`（em-dash）被误报为双 violation。`packages/engine` + `packages/cli` 共 20 个 src 文件的非 ASCII 字面量全部转 `\uXXXX`，另加 dist 构建后转义器（bun build 会把字符串转义还原为原始 UTF-8）、em-dash + ASCII 双 fixture 的 bundle-smoke 回归用例，以及 `bun run lint:ascii-literals` + CI 步骤防复发。守门范围覆盖 engine/cli 源码与 CLI dist bundle；opencode dist bundle 未接 escaper——不作为大 bun bundle 运行。
- **回归固化 paired-evidence 参考**：新增 `mstar-skill-authoring/references/regression-fixation.md`——把「真实产物」当被测对象（built bundle / 命令序列，而非源码 import）、mock 宿主钩子、双路径断言一致、修复固化（复现 → FAIL → 修复 → PASS → 入回归集）；零外部依赖，明确为可选重武器（默认仍是 P6 before/after + 应用案例）。SKILL.md 补 References 指针并同步 verdict 枚举为 4 值 SSOT（Approve | Request Changes | Needs Discussion | Unconfirmed）。
- **数据流定向调试规程**：`mstar-coding-behavior` §4 Debugging 新增紧凑诊断规程——先画数据流再下判断（输入 → 处理 → 存储 → 输出，每步谁写谁读；bug = 数据流某处状态偏离预期），四类可互验交叉检查（re-run the repro / log comparison / input-output comparison / dual-path comparison——当场无法验证的假设不构成结论），以及修复证伪（修复后重跑原复现并与预期对照；明确报告「verification failed」，绝不假装成功）——与既有 root-cause / repro-test 条目互指而非重述。
- **QC 报告证据契约 + `Unconfirmed` verdict**：`qc-specialist` report-template 的 findings 条目现要求每个严重级别都附 `Verification` + `Expected vs observed`——Critical/Warning 可用四类交叉验证（或 `diff/read/grep` 锚点），Suggestion 仅用 `diff/read/grep` 锚点——并由两条硬规则背书（无法陈述可验证交叉检查 → 不报该 finding；证据通道失败 ≠ 「无问题」——受影响范围标 **Unconfirmed**，不得默认无发现）；verdict 枚举新增 `Unconfirmed` 以覆盖证据通道失败；`deep-review-lenses.md` 现要求每个透镜 finding 附 diff/read/grep 锚点 + 预期 vs 实际（无锚点不入报告）。
- **Audit 红队攻击子步**：`mstar-audit` Phase 3 在人工 vet 前新增攻击子步——取 top candidate findings（按 leverage 排序，数量随 finding 总量自适应）逐条执行三向攻击（反例 / 更简单解释 / 证据可验证性）；survived 原样交 vet，refuted 剔除并记入 index 的 "considered and rejected" 节（沿用 `- <finding>: not worth doing because <one line>` 行格式），攻击自身产出的幻觉声明丢弃并记入红队记录行（绝不进 findings 表，也不占 "considered and rejected" 名额），未被攻击覆盖的 finding 视为未审查、保留交 vet——与 vet 步一行互指（攻击步判定「主张是否立得住」；vet 保留打开引用代码逐条核实 + by-design / mis-attribution / duplicate 处置）。
- **QC 汇总覆盖语义 + `Unconfirmed` 传导**：`mstar-review-qc` PM consolidated 节现要求——未提及 = 未审查（未被任何席位提及的 finding / severity 项 / 声明不得标记为已解决或通过，如实标注 `unreviewed` 并按需转 targeted re-review）；汇总层零注入（每条 consolidated 发现可溯源到某 `qcN.md`，PM 自身观察走独立 Status Update）；任一席位 verdict = `Unconfirmed` → gate 决策不得为 `Approve`，先补证据再收敛（走既有 targeted re-review 机制——同 `qcN.md` `## Revalidation` 原位更新 verdict，不新增形态、不改 N 规则）。PM `Consolidated Decision Template` verdict 枚举同步为 4 值（Approve | Request Changes | Needs Discussion | Unconfirmed）。
- 在 README 头部新增 **DSHFIND** badge，链接到 DSH 插件目录。
- **短命引用 lint（engine）**：新增 `findEphemeralCitations` 扫描 skill 文本中的短命引用——具体 task 工件（`task-<digits>-(brief|report|fix-report|diff)`，含点号形式 `task-N.diff`）与 SDD 深链（`.mstar/sdd/` / `.agents/sdd/` + 具体首段）——同时判别占位符形式（`task-N-report`、`<plan-id>`、`{SDD_DIR}/…`、`.mstar/sdd/**` 路径 glob）：当前 `skills/` corpus 零误报。
- **CLI `skill lint`**：`mstar skill lint` 五问 checklist 后接入第三项 `skill lint (ephemeral citations)`；每条引用报为 `skill.ephemeral.<kind>` 违规（行号 + 匹配 + 占位符改写建议）并置 exit 1。
- **drift-lint 守卫**：docs 审计枚举集合相等（docs/cli.md `<category>` 行与 README 类别聚焦列表对 engine `AUDIT_CATEGORIES`——捕获 `deps` 这类杜撰 token 与 `bug` / `direction` 这类遗漏）、push 范围内 README.md / README_CN.md 同 commit 双语配对、以及复用 `findEphemeralCitations` 的 skills corpus 短命引用守卫；另加 `citesKnowledgeConventions` 豁免 harness 本地 knowledge 引用。
- **历史改写推送安全**：`mstar-branch-worktree` 新增「History rewrite 与推送安全」节——已推送分支的任何 history rewrite 须先 `git fetch` 记录远端**精确 OID**，再以 `--force-with-lease=<branch>:<observed-oid>` 发布（禁止裸 `--force`）；改写后既有 review threads / approvals / check 结果不再构成当前证据，merge 结论前须重审；`mstar-iteration` phase-4-5 reference 现以该节为 rewrite / force-with-lease / 证据失效规则的 SSOT。
- **装置库（Authoring devices）**：`skillsbench-authoring.md` 新增 6 个小型可组合撰写装置（calibrated examples file、recall batteries、overcorrection traps、required-explicit-input、questions ≠ write authority、invocation boundary），每个映射至一至两条 SkillsBench 原则并附仓内实例。
- **双语最小对照编辑规则**：`AGENTS.md` Core Rules 新增规则——配对文档（README.md/README_CN.md、packages/dsh README 三件套）更新时只做最小对照编辑，**绝不**为应用一处更新而整篇重译，并在同一变更集内重录配对哈希（`git hash-object`）。
- **知识文档行文卫生**：`mstar-compound` workflow 新增 §3.5 HEAD-resolvability 质量门（HEAD 读者——无 chat transcript / dispatch prompt / 未合并草稿——可解析每个引用并核验每个声明），含 mstar 适配的泄漏分类（dead session citations、change narration、review choreography、无 `simplify:`/`temporary` 标记的 hedges、authoring-language slips）与 sanctioned keep 规则（review bundle 内 R#/finding id、issue 引用、measured bounds、iteration/plan id）；`writing-specialist` Output Guidance 仅以指针指向 SSOT，不复制正文。
- **未来决策价值分类轴**：`mstar-compound-refresh` Phase 2 新增第二轴——正文中的 rationale / alternatives considered / negative guarantees / reintroduction conditions 仍指导未来变更的文档**无论长度一律 Keep**——并附守护规则（captured rejected approach 仅在败方仍是 tempting、meaningful mistake 时保留），以及对 frozen-archive seal 机制的显式排除（规则 6 delete-don't-archive 保持不变）。
- **writing-specialist 编辑准则**：Output Guidance 新增 complete-proposition rule（修剪前列举 actor+action / condition / modality / negative guarantee / ownership 命题，仅当每个事实子句存活时才可修剪）、按 6 类 mstar 产物（knowledge docs / plans / review bundles / SKILL.md / README / completion reports）的 coverage-by-artifact 表，以及 doc standards（atomic-move 规则、tutorial-vs-reference 分类）。
- 在 README.md/README_CN.md 与 docs/cli.md 中补充 `/codebase-audit` 用法与关键词参数（深度级别、类别聚焦、`branch`、`next`/`roadmap`、`simplify`）。
- **QC 深度评审透镜**：`deep-review-lenses.md` 新增 5 个透镜（Lifecycle & Concurrency、Ownership / Derived-State、Bounds、Enforcement-Path、Real-Entry-Path），每个含 2–4 条可由 diff/read/grep 回答的结构化追问；加深 Testing / Contract 透镜；信号映射默认席位同步（QC3 += Enforcement-Path / Ownership；QC2 += Bounds / Real-Entry-Path）。
- **审计 playbook 探针**：`mstar-audit` playbook §1/§2/§4/§5 补 8 条代码库级探针（derived-state drift、bounds covering the final operation、enforcement bypass、real entry path、externally observable state、user-visible output is behavior、public-but-one-caller、unjustified defaults/public options）；§5 新增 prove-or-reject 方法论（消费方三分类、hand-rolled 与依赖替换的门槛、mirrored-fact test、strong-candidate 家族、守卫）。
- **`/codebase-audit simplify`**：新增 `simplify` scope variant，复用现有命令路由——面向 DEBT 的深度扫描，findings 归 Category DEBT，绝不写 inline TODO。
- cli/opencode/dsh 的 `@mstar-harness/engine` devDependency 改用 `workspace:*` 协议；移除 release-prep 中的 engine spec 同步步骤。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.3.0**。

## [2.2.0] - 2026-08-13

### Harness

- **dsh 插件**：context catalog 新增 **`agentFlow`** 证据行——实际 subagent 派发/结算 ledger（`{HARNESS_DIR}/agent-flow.jsonl`，有界 JSONL，截断至约 500 条；单一记录核心 `DshHostAdapter.dispatchGate` 覆盖 `tools/pre-execute` listener 与 `beforeDispatch` host hook 两条路径；真实结算记录——`tools/post-execute` 是已验证的 registry seam（每次工具调用都会发出）结算前台派发调用，后台任务经 `ctx.tasks.onTaskDone` 终态结算，按精确派发标识配对——绝不伪装结算，未配对调用不记录）。工作流面板主图新增预期 vs 实际 subagent 流转 pipeline：第三列阶段盒（由派发证据点亮）、可折叠事件明细 footer（role → planId#taskId、全部五种状态色、结算 ✓）以及 flow-expected / flow-actual / flow-unexpected 图例。
- **dsh 插件**：ledger 缺失文件状态现读取为空视图（面板自 plan 合并起显示「暂无实际派发」空态，而非「证据缺失」降级语）；ledger 追加路径文档化为单写者并做大小门控 + 原子截断替换。
- **dsh 插件**：修复统一 `mstar-engine-status` 目录行在迭代门禁段无法构建时（无 `status.json`、无 active 舵向 compass 或控制文档不可读）导致整轮会话失败的问题（`session event "user/message" carries non-JSON-serializable data`）。可选的 `iteration` 键现在改为省略而非以 `undefined` 呈现，注入消息在 `Session.append` 边界保持无损 JSON 可序列化。
- **dsh 插件**：修复 `@mstar-harness/dsh` 构建门禁——完整构建现可产出 web 客户端 bundle（`dist/client.js`）。根因：`tsconfig.json` 的 `types` 缺少 `react`（TS7026：面板 `.tsx` 源码无 `JSX.IntrinsicElements`），且 `@deepseek-ai/dsh-client-*` peer-stub workspace 链接缺失（TS2307），导致构建末尾的 `bunx tsc` 失败、客户端 bundle 缺失。类型检查门禁已恢复绿色；`dsh --profile web` 正常启动，插件 `/plugins/@mstar-harness/dsh/client.js` 已注册并可服务。
- **dsh 插件**：mstar 斜杠命令（`/iteration-start`、`/iteration-drive`、`/iteration-loop`、`/codebase-audit`）现在声明 `input` hint（`commands/*.md` 新增 frontmatter `input:`），dsh web 客户端在菜单点选后会 **claim** 命令而非立即执行：`/name ` 以命令高亮插入输入框、参数 hint 以 ghost text 提示、按 Enter 才提交——与 `/plan`、`/goal`、`/advisor` 相同的交互。用户键入的参数以 `## User input` 小节追加进 steer 的命令消息；带引号的 frontmatter 值（description/input）现在按去引号注册。更新 `mstar-host/references/dsh.md`。
- **dsh 插件**：`@deepseek-ai/dsh-*` peer 升级到 `0.1.0-rc.3` 线（`^0.1.0-rc.3`；`@deepseek-ai/cordis` `^4.0.1`——与 dsh-advisor 上游升级同类对齐，`dsh-external/dsh-advisor#14`）；所有低于 `0.1.0-rc.3` 的已装版本（旧 `0.0.1-rc.x` / `0.1.0-rc.2` 的 lock 条目与嵌套副本）已从 `bun.lock` + `node_modules` 清除。monorepo 根新增 `bun` `overrides` 条目，把 `@deepseek-ai/dsh-llm` 钉在 `^0.1.0-rc.3`：否则 bun 会为每个依赖它的 dsh 包安装同版本的嵌套 peer 副本，TS 5.9 的 package-id 解析把副本视为不同模块——插件在 `MessageSourceMap` 上的 augmentation（`mstar-engine-status` catalog kind）无法并入 dsh-agent/dsh-session 看到的联合类型，导致 `agent/pre-step` catalog push 处 `createUserMessage` 类型报错。`tests/peer-deps.spec.ts` 固定 `^0.1.0-rc.3`。
- **dsh 插件**：`@deepseek-ai/dsh-*` 各 seam 的开发期解析从本地 **link farm** 切到 **npm registry** `0.0.1-rc.5`（bun 凭 monorepo 根 `.npmrc` 的 `${NPM_TOKEN}` 自动安装 peer）。删除 `scripts/setup-dsh-links.ts` 与 `dsh:link`/`dsh:link:check`（`prepare` 现为纯 build）；移除 `peerDependenciesMeta.optional`（旧的跳过未发布 peer 的 workaround）并补全 peer 集合——`dsh-client-runtime`/`dsh-client-locale`/`dsh-client-ui-conversation`/`dsh-client-ui-slots`/`dsh-invariants`/`dsh-jobs` 加入既有 peer（全部 `^0.0.1-rc.5`）；新增 `keywords: ["dsh", "dsh-plugin"]` 与 `tests/peer-deps.spec.ts`（registry peer 契约 + peer 不得标 optional 的回归断言）。
- **dsh 插件**：`@deepseek-ai/dsh-*` peer 升级到 `0.1.0-rc.6` 线（`^0.1.0-rc.6`；`@deepseek-ai/cordis` 保持 `^4.0.1`）——所有低于 `0.1.0-rc.6` 的 lock 条目（`0.1.0-rc.3` 钉点与任何 `0.0.1-rc.x` 残留）已从 `bun.lock` 清除；整个 dsh 树现统一解析为 `0.1.0-rc.6`（60 条 lock 条目，每包单份 hoisted 副本）。monorepo 根的 `bun` `overrides` 条目（`@deepseek-ai/dsh-llm`）已**删除**：所有 dsh 包位于同一 `^0.1.0-rc.6` 范围时 bun 会去重为单副本，rc.3 时代的嵌套副本 workaround 不再需要（已验证：1 条 lock 条目、0 个嵌套 `dsh-llm` 副本；`MessageSourceMap` augmentation 类型检查通过）。根 `dependencies` 保持仅 engine。seam 解析文档已按公开 registry 现实更新（根 `.npmrc` 认证 token 已在 0c884d47 移除）：`packages/dsh` README（中/英）与 `tests/peer-deps.spec.ts` 不再声称存在根 `.npmrc`/`${NPM_TOKEN}`——spec 现断言 scoped-registry 映射不得回归、已装 `dsh-llm` 精确解析为 `0.1.0-rc.6`。注意：`@deepseek-ai/*` 的 `dist-tags.latest` 指向 `0.0.1-rc.1`（古老版本线，其包引用了从未发布的 peer 如 `dsh-user-interaction`），因此**不得**使用 `bun update @deepseek-ai/...`——它会降级到该线并 404；lock 清除 + `bun install` 才是受支持的升级路径。
- **dsh 插件**：`@deepseek-ai/dsh-*` 各 seam 的开发期依赖策略由提交的 `peer-stubs/` 占位包改为 **link farm**（`packages/dsh/scripts/setup-dsh-links.ts`，dsh-advisor 模式）：把本地 dsh 源码树（`$DSH_SOURCE_DIR` → `$DSH_HOME/source/current` → `~/.dsh/source/current`）中的**真实**包 symlink 进仓库根 `node_modules/@deepseek-ai/`（幂等；`bun run dsh:link` / `dsh:link:check`；已接入 `prepare`，位于 build 之前）。`peerDependencies` 保留（运行时由宿主提供；标记 optional 以避免 bun 1.2 访问私有 registry 404）；删除 `peer-stubs/` workspace。
- **dsh 插件**：CI（validate job）现检测 dsh 源码树可用性（`$DSH_SOURCE_DIR` / `~/.dsh/source/current`），不存在时跳过 dsh 测试/typecheck 步骤——CI 不跑 dsh。
- **dsh 插件**：`src/index.ts` 由 3184 行单体瘦身为 `src/gates/*` 之上的模块索引（纯重构、零行为变更——27 名导出面由 `tests/export-surface.spec.ts` 冻结不变，导出面类型层现经 `typecheck:tests`（`bunx tsc --noEmit -p tests/tsconfig.json`）进入 CI 类型检查）。
- **dsh 插件**：`HarnessResolver.forWorkspace` 现显式传入 `workspaceRoot = 会话工作区 cwd`（探测起点）——`{HARNESS_DIR}` 探测在会话工作区处停止、永不向上，工作区之上的 harness 目录（如全局 `~/.mstar` CLI 安装根）不再被采纳。dsh 边界与 CLI 的 git top-level 边界有意分叉。显式 `config.harnessDir` 仍全权优先。
- **dsh plugin**: the pre-step catalog is now ONE unified `mstar-engine-status` message — watermark (version, harness dir, enforcement) + iteration phase-gate section (when a steering compass resolves) + workspace-state digest section (plan registry, open residuals, branch/policy anchors, active leases, knowledge summary, compass direction — when the workspace has a `status.json`) — all from one cached `status.json`/compass/knowledge read.
- **dsh plugin**: the catalog row is TTL-refreshed per workspace (Config `catalogTtlMs`, default 60000 ms — mid-session plan/compass/residual changes land within one interval while the hot path stays a timestamp compare + cache hit) and digest-gated (injected once per turn, re-injected only when it changed — a long turn shows the catalog once, not per step).
- 统一本地布局约定：临时文件放 `.tmp/*`，git worktrees 放 `.worktrees/*`（均 gitignored）；约定写入 AGENTS.md。
- **dsh 插件**：web 客户端工作流面板现为 **"MStar 工作流" / "MStar Workflow"**——重构布局（header 均布版本 / harness 目录 / enforcement；右侧固定 sidebar 放 plans / residuals / knowledge / leases / branches+policy / direction；主体为 **react-flow 循环工作流图**）与全面视觉升级（dsw token 间距 ramp、层级、暗色、动效）。图经纯函数 `projectGraph` 投影 `mstar-engine-status` catalog（schema 常量与 catalog 证据严格分离；永不 throw；显式降级态）：阶段环（iteration-start → autonomous-execute → iteration-close → pr-delivery → merge-ready，loop 边）+ plan 状态机（Todo → InProgress → InReview → Done / InProgress ⇄ Blocked / unknown 桶），含当前阶段高亮、图例、缩放平移与 fitView。`@xyflow/react@^12.11.2` 内联进 `dist/client.js`（MIT；体积/许可证已审查记录）；构建脚本新增断言：产物无 `import.meta` / ESM 语句——web loader 以经典 `<script>` 执行插件 bundle，zustand v4 的 `import.meta.env` 读取（会在 parse 期破坏面板）已用 define 消除。本地安装链路复验：profile add → web boot → client.js 路由服务的正是构建产物（sha1 逐字节一致）。
- **dsh 插件**：修复 MStar 工作流面板"无样式"问题——web 客户端 bundle 中 CSS Modules 哈希类名可能以数字开头（FNV-1a → 8 位 hex，约 62.5% 概率），拼出非法选择器（如 `.20fd0e45_root`）被浏览器静默丢弃（整条规则失效）。客户端 bundle 构建现于 CSS 文本层按 WHATWG `CSS.escape` 转义数字开头的类选择器（如 `.20fd0e45_root` → `.\32 0fd0e45_root`；DOM 类名不变），并新增构建期双层断言（transform 层 + 产物 artifact 层）确保无未转义数字开头 hash 选择器残留——防止静默样式丢失再次发生。
- **dsh 公开发布准备**：移除 `@mstar-harness/dsh` 的 `prepare` 脚本（fresh checkout 下 `bun install` 不再因 gitignored 的 engine `dist/` 失败；monorepo 与 cli/opencode 一致显式构建各包），把 dsh 接入发布流程（`release-surfaces.ts` 版本表面 + changelog、`release.yml` 构建/发布），并全面公开 README——删除私有 dsh-provider 区块与私有镜像 repo-URL 安装（`dsh-external/mstar-workflow`），改为 registry 形式 `dsh plugin --profile web add @mstar-harness/dsh`（外加 local-checkout 开发安装）。清除误提交的 `.pnpm-store/`（现已 gitignore）。
- **dsh 插件**：修复 ReactFlow v12 自定义节点缺 Handle 导致边被静默丢弃的问题——整图 17 条边（阶段环 5 + 状态机 5 + connector 1 + pipeline 6）在真实浏览器中全部恢复渲染。
- **dsh 插件**：`packages/dsh` 同步到 dsh `0.0.1-rc.2` 重命名波——消费 seam 包改名（`@deepseek-ai/dsh-skill-local` → `@deepseek-ai/dsh-skill-filesystem`；测试专用 `dsh-tasks`/`dsh-tasks-fake` → `dsh-jobs`/`dsh-jobs-fake`），peerDependencies 从 `^0.0.1-rc.1` 升到 `^0.0.1-rc.2`，并同步 API 符号改名（`SkillService` → `SkillRegistry`；可选后台 seam 面 `ctx.tasks`/`onTaskDone`/`TaskId`/`TaskDoneListener`/`TaskSnapshot` → `ctx.jobs`/`onJobDone`/`JobId`/`JobDoneListener`/`JobSnapshot`；client `LocaleService` → `LocaleRuntime`、`SlotsService` → `SlotRegistry`）。文档/README 中 `skill-local` 措辞改为 `skill-filesystem`。
- **dsh plugin**: the `<mstar_engine_status>` watermark now shows one unified `mstar version` line instead of separate engine/plugin versions (single-version invariant — the bundled engine and the plugin share one version).
- 清理面向用户 skills 中的本地维护路径引用：`mstar-host/references/dsh.md` 与 `mstar-iteration/references/phase-2-worktree-lease.md` 现仅引用运行时消费者契约（复核零残留）。
- `mstar-branch-worktree` 的 feature worktree 命名统一到 workspace 根 `.worktrees/<plan-id>-<slug>` 约定（AGENTS.md「Local scratch layout」），随仓库约定 gitignore。
- **dsh 插件**：web 客户端模块清单从顶层 `dshClient` 字段迁移到嵌套 `dsh.client`（`platform: 'web'` + 声明的 inject 面），对齐上游 `client-modules` 发现逻辑（`dsh.client` + `exports["./client"]`）。旧顶层键已移除——上游无兼容回退，旧字段会静默导致客户端半体不被发现，使 "MStar 工作流" 面板从 web boot manifest（`window.__DSH_BOOT__.entries`）中消失。新增 manifest 契约防回归测试冻结新契约，上游若再次改名会先行报警。
- **dsh 插件**：版本对齐至 `2.0.5`（单一版本不变量——`@mstar-harness/engine` devDependency 精确钉定 `2.0.5`，dsh 套件中的引擎版本断言更新为 `2.0.5`），在上游 v2.0.5 合入后恢复统一的 `mstar version` 水印。
- **dsh 插件**：版本提升至 `2.1.1`（单一版本不变量——`@mstar-harness/engine` devDependency 精确钉定 `2.1.1`，dsh 套件中的引擎版本断言更新为 `2.1.1`），在上游 v2.1.1 同步后恢复统一的 `mstar version` 水印（QC F-001：发布 bundle 与工作区源码现在报告同一版本）。
- **dsh 插件**：`@mstar-harness/dsh` 包现随附 **web 客户端插件**（工作流面板），与服务器半体共享同一 `mstar` bundle 行——`dsh.client` + `exports["./client"]` 使客户端半体被自动发现（无需独立 profile 层或安装步骤）。插件在 `conversation.view` view ring 注册一个 tab（`id: 'mstar-workflow'`、`order: 20`），以结构化面板渲染最新 `mstar-engine-status` catalog 行：水印（版本 / harness 目录 / enforcement）、迭代相位段（transition、all-plans-done、gate 判定 + 违规、status/compass 锚点）、工作区状态段（plan 看板、residual、分支/策略锚点、租约、知识、方向）与新鲜度标记；刷新跟随会话快照（不轮询）。bundle 以 closure-factory CJS 产物（`dist/client.js`）在 `/plugins/@mstar-harness/dsh/client.js` 提供；已验证本地安装进 `web` profile。
- **dsh 插件**：**Known limitations**——本迭代面板为结构化分段呈现；图形化流程画（react-flow DAG）为**下迭代**范围（compass Roadmap Position）。本迭代不引入 react-flow 依赖、不改面板渲染形态。
- **dsh plugin**: `{HARNESS_DIR}` now resolves per session workspace — the probe starts from the session cwd (never the launch/process cwd), so the engine-status watermark and the gates follow the workspace the session actually works in; an explicit `harnessDir` config still wins outright.
- **dsh 宿主**：并发 subagent 派发现**强制要求 background 模式**——任何需要并行执行的 N≥2 派发（QC 三审、双轨实现）必须在同一条消息中对每个 `subagent` 调用都设置 `run_in_background: true`；前台（foreground）N≥2 调用会串行执行（工具为 fail-closed `exclusive` 分类），不算满足 N 并行要求（属派发未完成 / `Blocked`）。更新 `mstar-host/references/dsh.md`（PM dispatch + QC default）。
- **dsh 插件**：代理 canvas 图例精简 + Phase 布局优化（plan `20260813-panel-agent-canvas-legend-layout`）——(1) 图例**精简为 3 条角色卡状态条目**（`agent-running` 执行中发光 / `agent-settled` 已完成——独立绿框 + ✓，off 档角色不显示 / `agent-idle` 未工作虚线）；7 条协作边/布局技术条目（`flow-actual` / `port` / `group` / `sub-bucket` / `supervise` / `on-demand` / `unknown`）从图例文案移除（canvas 本身仍保留这些边/端口/分区——仅图例文案精简）；(2) **Phase 1 / Phase 2 两组改为左右并排**——Phase 1（review-edit-chain）在左、Phase 2（sdd-implement → qc-tri → qa-gate）在右，顶部对齐——取代原先的上下堆叠，显著节省纵向画布空间。文档同步：dsh.md SSOT + bundle 镜像 + README.md / README.zh.md / bundle/README.md。
- **dsh 插件**：代理执行 tab（spec F1.4）现为**可拖动 canvas**（取代并删除 stage 列式 AgentFlowZone）：原生 pointer 事件实现**拖拽平移**（pointerdown/move/up + `setPointerCapture`，仅 translate、无 zoom、零第三方依赖、`touch-action: none`），坐标空间内容层以 `data-canvas-pan` 暴露 pan 状态（`transform: translate(xpx, ypx)`；网格背景随内容移动）。每个 **KNOWN_AGENTS** 全集成员渲染一张实体卡——**title = agent 名**（session id / task tag 仅为记录字段）；无派发证据的 agent 显示 muted **idle 卡**（虚线框、`data-agent-idle`），有证据者按诚实状态优先级点亮（running business 发光环 / settled ✓ / error / denied / advisory）。协作边复用 `AgentEdge` 模型：dim dashed 预期 stage 骨架、business 实际交接边、**带动画的「next」边**（`@keyframes canvas-dash-flow`，`prefers-reduced-motion` 下关闭——引擎级验证）。**Legend** 在 canvas 上重新挂载，含 idle swatch（`data-mstar-legend-item="agent-idle"`）+ 协作边 swatch；canvas 降级提示现区分 settle-only ledger（`data-canvas-note="settle-only"`）与 empty/degraded；同时清理了 `zones.module.css` 中 AgentFlowZone 死样式。
- **dsh 插件**：agent canvas 已由浏览器 harness 在 **light + dark** 双主题下验证——实体卡（idle 虚线 / running 发光 / settled ✓）、legend swatch（含 idle swatch）与 next 边 stroke 均做双主题计算样式探针（host token 翻转可观测、panel/zones/canvas 三份 css 零裸色、`prefers-reduced-motion` 运行断言 next 边与 running 卡动画 computed 为 `none`）；**真实指针拖拽**序列（CDP `Input.dispatchMouseEvent`）将 `data-canvas-pan` transform 从 `translate(0px, 0px)` 平移到 `translate(60px, 30px)` 且 pointer capture 正确释放——拖拽契约端到端验证；证据见 `{SDD_DIR}/review/harness/`（browser-checklist.md + browser-results.txt）。
- **dsh 插件**：MStar 工作流面板的代理执行区现渲染真实 subagent 流转——六个 EXPECTED_ROLE_FLOW stage/phase 列承载由实际派发证据聚合的**实体卡**（agent 显示名 / role chip / 任务标签 `planId#taskId` / 状态点 / ×N 计数；执行中实体带 business glow-pulse 高亮，无证据 stage 显示虚线「待执行」占位并列出预期 role chips，头部带 `N 执行中 · M 待执行` 摘要）。流转箭头：列间 dim expected 骨架箭头、同列卡片间小交接箭头，以及**带动画的「next」边**——business dash-flow 箭头（`@keyframes agent-dash-flow`，`prefers-reduced-motion` 下关闭）自最新执行中实体所在 stage 指向常量序下一列，仅存在 running 实体时绘制。ledger 缺失/为空/仅 settle 时区降级为 muted 空态（绝无橙色 warn 框）。
- **dsh 插件**：代理区与 agent 流转事件 dock 已由浏览器 harness 在 **light + dark** 双主题下验证——对实体卡、状态点、待执行占位、next 边 dash 动画（声明 + computed `animation-name`）与 dock 事件行状态色做了双主题计算样式探针，并含一次 `prefers-reduced-motion` 运行断言动画被关闭；证据见迭代 guide `iter-20260810-panel-zones/guides/agent-flow-zone-dual-theme-verification.md`。
- **dsh 插件**：MStar 工作流面板 canvas 重构为 **HTML/CSS zone dashboard**——react-flow 循环图（`@xyflow/react` 渲染层、其 plain-`.css` text loader 与 devDependency）全部移除，构建现断言产物 `dist/client.js` **不含 `xyflow`/`reactflow` 标记**（bundle 由约 468 KB 降至约 85 KB raw）。canvas 撑满 Tab（无整页滚动）：**迭代区**（Step 1–5 竖排 stepper + `Step N/5` 徽标、激活高亮 / 未激活暗淡态、分支面板：迭代 base / 目标分支 / spec 集成分支——仅激活时渲染）、**任务区**（6 列 kanban：Todo / InProgress / InReview / Done / Blocked / unknown + 计数徽标，Done ≤5 + `+N more`）、**代理执行区**（pending 骨架——实体与流转箭头见 plan `20260810-panel-agent-flow-zone`）、底部 **fixed footer 条**（zone 图例 + gate 摘要，违规列表可折叠）与 canvas 左下角 **AgentEventDock**（agent 流转事件条，仅在有事件时挂载——0 事件时整体隐藏）。三个橙色 warn 框清零——降级态一律 muted 空态，绝无橙色框。
- **dsh 插件**：zone dashboard 全 token 驱动（零任意形式裸色），并已由浏览器 harness 在 **light + dark** 双主题下验证——对 zone 背景/边框、状态色与 muted 空态做了双主题计算样式探针（尊重 `prefers-reduced-motion`，动效 ≤200ms）；证据见迭代 guide `iter-20260810-panel-zones/guides/canvas-zones-dual-theme-verification.md`。
- **dsh 插件**：事件记录 tab（spec F1.5）现为**非 canvas 日志页**——`EventLogPage` 从投影的 `ZoneView` 切片（原样消费，零投影改动）渲染两个分区：**Agent 流转事件**（`view.events` ≤50 latest-first；off-pipeline 未匹配派发经 `expected: false` 折叠一次，绝不二次追加）与**违规记录**（`view.violations` gate 违规：severity/code/message）。**每条都是可展开的原生 `<details>`**（无 JS、键盘可达）：summary 即开关（role/agent、stage、`planId#taskId` 标签、HH:MM 时间、token 状态色 chip、settled ✓、耗时、unexpected 徽标），展开体呈现**完整 catalog 字段**（role/agent/stage/plan/task/category/time/kind/status/expected/settled/duration；违规行：severity/code/message）——缺失字段显示 muted **「—」**，绝不捏造。空态/degraded 全程 muted（双空 → 单条「暂无记录」；混合空态各分区独立降级）——绝无橙色 warn 框。canvas 角标 **`AgentEventDock`** **移除**（无双份日志，spec §5）：其行布局 + 状态色迁入本页，header TabNav 即跳转入口——全仓零 `data-agent-event-dock` 残留。新增 `data-event-log-*` 测试锚点族（分区/行/详情/字段/缺失/空态）、`PanelKey` union 新增 23 个 `event-log.*` 文案键（zh/en 对称），以及 token 驱动的 `event-log.module.css`（零裸色——dark 为宿主 token 翻转；`<details>` disclosure 箭头为 token 色 `::before`，展开时旋转 90°；150ms 悬停/旋转落在 120–150ms 窗口；动效由面板根 `prefers-reduced-motion` 规则统一关闭）。
- **dsh 插件**：事件记录页已由浏览器 harness 在 **light + dark** 双主题下验证，并完成**真实 `<summary>` 点击**展开 `<details>`（断言 open 状态 + 展开体计算样式）：分区帧（bg/border）、日志行 summary、状态 chip（business/warn/error/success）、severity chip（error/warn）、disclosure 箭头（caption token，展开时旋转）与 muted 空态均做双主题探针（宿主 token 翻转可观测、panel/zones/canvas/event-log 四份 css 零裸色、无面板侧 dark 覆盖）；`prefers-reduced-motion` 运行断言行悬停过渡 computed 为 `0s`；证据见 `{SDD_DIR}/review/harness/`（browser-checklist.md + browser-results.txt + 双主题截图，含一条已展开详情）。
- **dsh 插件**：QC 修复波（plan `20260811-panel-event-log` 复审）：「未匹配角色」徽标改为**仅派发行**显示——settle 行（完成记录）永不标记 unexpected，其详情「预期角色」座渲染「—」；`formatEventTime`/`formatEventTimeFull` 对有限但超出 Date 范围的 `ts` 不再抛 RangeError（与缺失值一样降级为「—」）；流转事件分区标题改用对称的 `event-log.section.events` locale 键；README/dsh 指南将 footer 条移除归因修正为 tabs-shell plan（本 plan 仅移除 `AgentEventDock`）。
- **dsh 插件**：面板 F2 快速修复（plan `20260811-panel-f2-quickfix`）——（1）「任务迭代」tab 的步骤行改为 5 个等分铺满单元块（flex `1 1 0`、内容居中、`--mstar-space-*` 间距），徽标为纯数字、摘要为 `n/total`——连接条（`data-step-connector*`）已移除，zh/en 均无「步骤/Step」字样；（2）`KNOWN_AGENTS` 现恰为 14 个角色——`project-manager`（主编排代理，绝非可分配 subagent）从「代理执行」roster 中移除；（3）代理画布删除 `ops-on-demand` 管线阶段（5 阶段、`qa-gate` 为终点），`ops-engineer` / `prompt-engineer` 移入独立的**按需执行列**（投影层 `zone` 语义、无 expected/next 箭头进出、本地化列标签 + 图例条目），并将 SDD 实现 ↔ 任务审查**回环反向边**（`sdd-task-review → sdd-implement`）渲染为视觉可辨的弯曲双向箭头并带独立 `data-agent-edge-loop` 锚点——`pending` 语义随之更新（11 个流内角色）。
- **dsh 插件**：面板 F3 代理 general 模型（plan `20260811-panel-f3-agent-general`）——（1）「代理执行」画布管线由 5 阶段降为 **4 阶段**（`review-edit-chain → sdd-implement → qc-tri → qa-gate`，`qa-gate` 为终点；`sdd-task-review` 阶段删除，其 SDD L2 审查者移出管线）；（2）`KNOWN_AGENTS` 现恰为 **13 个角色**——`generalPurpose` 改为 **`general` 桶**（独立末列，`stage: null`），`explore` 已移除（无卡无列——零散 `explore` 派发归入 `general`），`ops-engineer` / `prompt-engineer` 保留 on-demand 列，`project-manager` 仍不入 roster；（3）实体卡改为**按 role 聚合**而非按 session——同一角色跨 session 合并为一张卡 ×N，所有 off-roster 派发（原 `generalPurpose` 审查者、`scout`、匿名 `role === ''`）归入唯一 `general` 实体（`agent` / `task` 仅作记录字段）；（4）SDD 回环边重画为 `sdd-implement` ↔ `general`——画在**列带下方**的弯曲双向箭头（锚定列底、真实贝塞尔极值在最低列底下方 16px、`data-agent-edge-loop="autonomous-execute:sdd-implement->general"`）；（5）`AgentZone` 为 `'flow' | 'on-demand' | 'general'`（`unexpected` 列移除；列 = 4 阶段 + on-demand + general）；（6）「事件记录」页两个分区改为**左右并排**的锁定高度两列 grid（`repeat(2, minmax(0, 1fr))`——页面不再整页滚动，各分区固定标题、内部滚动），1200px 以下回退为堆叠行，`data-event-log-*` 锚点全保留（事件日志 unexpected 徽标语义不变——`expected` ⟺ 角色 ∈ EXPECTED_ROLE_FLOW union）。
- **dsh 插件**：面板 F4.2 代理视图布局（plan `20260811-panel-f4-agent-view`）——「代理执行」画布移除独立 **general 桶列**（现为 5 列：4 阶段 + on-demand；`data-canvas-column` 不再出现 `general`）：唯一 `general` 桶卡渲染于 **`sdd-implement` 桶内底部**（稳定分区——dev 卡在前、general 卡在后，虚线分隔 + 桶内小 `general` 标签，idle 占位保留，`data-agent-bucket="general"`）；`sdd-implement` ↔ `general` 的 **SDD 回环边移除**——列带下方不再绘制弯曲双向箭头、无 `data-agent-edge-loop` 锚点（`AgentEdge.loop` / `solveLoopBow` / `LOOP_BOW_MARGIN` / `GENERAL_COLUMN` 死代码清理）；3 条前向骨架箭头、同列交接箭头与带动画的 next 边不变，on-demand 桶（ops-engineer / prompt-engineer）不动。按真实派发证据的「动态线」为后续迭代路线。
- **dsh 插件**：面板 F4.3 迭代区（plan `20260811-panel-f4-iteration-zone`）——「任务迭代」页展开态头部改为**左右分栏**：分支面板（`data-iteration-head-branches`）居左小半、Steps 区（`data-iteration-head-steps`）居右大半（`data-iteration-head-split`，DOM 序 branches 在前；窄宽于既有 860px 断点回退堆叠；无激活迭代时不渲染分支面板）。当前步改为 compass 驱动：steering compass `status: active`（Phase 1 进行中——catalog `compassStatus` 字段）时 Step 1（iteration-start）渲染为**当前步**且 verdict 为 `unknown`、**无 PASS/FAIL 徽标**（Phase 1 无 gate 判定），next = Step 2；`locked` / 缺失 `compassStatus` 保持既有 gate transition 驱动的 Step 2→4 + 徽标；每一步预留固定高度 verdict 座（`data-step-verdict-seat`）使居中内容组对齐——PASS/FAIL 徽标不再歪斜、不再推挤 Step 块对齐。文档已同步（dsh.md SSOT + bundle 镜像 + READMEs + 知识库仅更新）。
- **dsh 插件**：面板 F4.1 时效性（plan `20260811-panel-f4-timeliness`）——「代理执行」画布现反映**真实**子代理完成状态：settle 仅来自已验证的完成信号——`tools/post-execute`（dsh-tools registry 对每次工具调用都会发出，已对上游源码验证）结算前台派发工具调用，`ctx.tasks.onTaskDone` 终态结算后台子代理（`completed → ok` / `killed → denied` / `failed → error`）；每个配对 settle 携带其派发的标识（`role`/`planId`/`taskId`，与派发事件同字段同语义），QC tri N=3 并发下各卡各自结算、「N 执行中」计数由 ledger 派生，未配对/非派发调用不记录（绝不捏造）。ledger 记录（派发/结算）现会**立即失效**工作区 TTL 缓存的 catalog 行——活跃编排期间面板按步刷新，不再受 60s TTL 延迟上限约束（空闲间隔保持最后快照——已文档化的限制）。
- **dsh 插件**：面板 F5 代理布局重构（plan `20260812-panel-f5-agent-layout`）——「代理执行」画布现为 **4 阶段列 + 最右 `unknown` 列**（`general` 桶获得**自己的最右列**，用户 2026-08-12 决策——原 F4.2「`sdd-implement` 桶内底部」落点被取代）；`sdd-implement` 列按投影 `entity.bucket` 拆为**子桶**——上方 **implementor**（flow 角色按 stage 原始顺序，随后 on-demand 角色 ops-engineer / prompt-engineer 带**按需徽标**；独立 on-demand 列已删除）与下方 **sdd-reviewer**（code-reviewer，SDD L2 task reviewer——v2.1.1，原 `generalPurpose` 席位），带 implementor / sdd-reviewer 标题标签；`sdd-implement` 列内新增 **双向监督线**（implementor ↔ sdd-reviewer——mstar-sdd 相互监督契约），默认 dim 虚线、仅当投影 `evidenced` 为真时亮起 business 实线（证据驱动点亮，绝不伪造激活）；`KNOWN_AGENTS` 由 **13 增至 14 角色**（`code-reviewer` 进入管线 roster）；无 harness 分支渲染**居中未激活态卡片**（文件夹图标 + 「未检测到 Morning Star harness」标题 + hint——无 tab、无 sidebar，检测到 harness 后自动呈现）。文档同步：dsh.md SSOT + bundle 镜像 + README.md / README.zh.md / bundle/README.md。
- **dsh 插件**：面板 F5 设计系统落地（plan `20260812-panel-f5-design-system`）——「代理执行」画布按用户审阅定稿的设计系统实现（design doc v3，2026-08-12 两轮反馈）：**(1) 透明度分级**——每张实体卡携带投影 `emphasis: 'current' | 'next' | 'off' | null` 分级，按迭代当前阶段派生（当前阶段角色 **100%** chrome 全强度、后续阶段预期角色 **75%**、已过阶段 / 无阶段 on-demand + general 角色 **45%**，`null` = 无迭代 → 不覆盖）；恒为 chrome **alpha 混合**（`--mstar-canvas-emphasis-*` token），绝不整卡 `opacity`——状态点与 running 辉光保持全不透明。**(2) 连线重构**——**严格四列布局**、无独立 unknown 列（`general` 桶下沉至 `qa-gate` 列底部 unknown 子分区）；`expected` 阶段骨架箭头与**带动画的 next 边**已**移除**（流转顺序由固定列序 + 列标签暗示、当前位置由 running 辉光 + 状态点承担），仅余两类语义线：证据驱动的 **`actual` 交接线**以 **bezier `C` 曲线**绘制，锚定卡片 **4 端口**（上/下/左/右四边中点；静止不可见、hover 显示），箭头尖端退让至端口外 **10px standoff**；**双向监督线**改锚**列外侧隙垂直锚点**（`x = 卡片右缘 + 18px`，垂直 bezier 流）；两条线**总则**——**H1** 箭头沿线在锚点处的局部切线、**H2** 线不叠任何文字。卡片为唯一圆角元素（辉光施加于圆角 `.card-body`，无方形外轮廓）。文档同步：dsh.md SSOT（含 leaf report 工具纪律——leaf 完成交付走 closing 消息、不调 `report` 工具，其默认 quiet 投递会在父代理 next-step 队列滞留）+ bundle 镜像 + README.md / README.zh.md / bundle/README.md。
- **dsh 插件（v4，用户第 4 轮反馈）**：「代理执行」画布落地第 4 轮设计修订（plan Task 8，design doc v4）：**(1) Phase 1/2 分组 + 当前 plan 标注**——4 列拆为**上下两个分组 band**（上：Phase 1 review-edit-chain 顺序完成链；下：Phase 2 sdd-implement → qc-tri → qa-gate 循环迭代 plans），各带组标签行；**Phase 2 组标签标注当前 plan**（投影 `activePlanId` = `state.plans[]` 中首个 InProgress plan_id；多个进行中 → `+N more` 诚实计数；无 → 灰字「无进行中 plan」）。**(2) 已完成实体独立绿框 + 绿 ✓（off 档排除）**——`settled && emphasis ≠ 'off'` 的实体获得独立全强度绿色框体（圆角卡片体 success 边框 + 1px ring）+ 状态点绿 ✓；off 档角色（已过阶段 / 无阶段 on-demand + general）显示灰字圆点、**绝不显示完成标记**（修复 v3 缺陷：off 低透明时绿✓泄漏）。**(3) 迭代信息 Section 两 tab 共用**——任务迭代页与代理执行页渲染**同一 `IterationInfoSection` 组件**、同一 `view.iteration` 数据（单实现、双挂载）。跨 band 交接线（Phase 1 ↔ Phase 2）改走侧隙垂直锚点，不穿组标签行（H2）。文档同步：DESIGN.md / DESIGN.dark.md v4（Phase 分组、完成态 token、plan 标注、共用 Section）+ dsh.md SSOT + README.md / README.zh.md / bundle/README.md。
- **dsh 插件**：面板 F5 迭代区补丁（plan `20260812-panel-f5-iteration-zone-fix`）——(1) 迭代 Steps 升级为**四态状态机**（`current` / `next` / `done` / `idle`）：current 之前的步骤投影为 `done`「已完成」（已完成的 Step 1 不再在 Step 2 current 时显示为待命 idle；`next` 仍为唯一前向目标，`idle` 仅为 schema 余项），配低调「已完成」样式——徽标成功色描边 + 淡化 chip 文案加前导 ✓（`data-step-state="done"`，投影推导、非 UI 猜测）；(2) 展开态分栏中的分支面板**宽度受约束**（`flex: 0 1 260px` + `max-width: 280px`——不再随容器撑宽；Steps 行吸收剩余宽度，<860px 竖排时重置为内容高度）。`current`/`next`/verdict 语义、Phase-1 无徽标规则与 Step-5 永不为当前的限制均保留（Step 5 仅当 Step 4（pr-delivery）为当前步时渲染 `next`——文档已校正对齐）。文档同步：dsh.md SSOT + bundle 镜像 + README.md / README.zh.md / bundle/README.md。
- **dsh 插件——面板快速修复（plan `20260813-panel-quick-fixes`）**：工作流面板三个 tab 落地 2026-08-13 快速修复。**(1) 任务迭代 tab**——kanban 现为 **5 列**（Todo / InProgress / InReview / Done / **`blocked-unknown`**——Blocked 与原有 unknown 兜底**合并为单列**「受阻/未知」/「Blocked / Unknown」）；每列渲染行数统一以 `PLAN_CAP` 封顶，并带可点击的 **「更多」/「收起」展开按钮**（`data-kanban-more` 锚点）展开全量——投影保留全部 plan 行（封顶只是渲染关注点，绝不丢弃）。**(2) 代理执行 tab**——画布只投影**当前迭代**的派发证据（steering compass `iterationId`，否则经 catalog `plans[].iterationRefs` 取最近迭代——按 8 位日期前缀 + doneAt）；可证明跨迭代的事件不产生实体/连线，roster 常驻 idle 卡，无 plan / 未知 plan / 独立 plan 的派发绝不隐藏；**`advisory` 不再终态**——软执法派发落到配对 settle（有 settle 显示绿 ✓ 已完成、无 settle 显示执行中），`denied` 仍终态，advisory verdict 仍在事件记录页呈现；连线收紧（**H1/H2**——同列纵向流的中线会穿过中间卡片时改走列**左侧隙带**（正向与反向）；反向水平 bezier 保持**方向感知**控制点位于端点**之间**——不穿卡不压字），**图例移至画布视口下方**。**(3) 事件记录 tab**——列表改为分区内部滚动：面板根节点接入宿主 `data-conversation-composer-overlay`（全高 opt-in）使 `.rowList` 的 `overflow-y: auto` 真正生效，宿主页面不再整页滚动，底部按宿主发布 `--dsh-composer-height` 预留悬浮 composer 间隙。
- 更新 `skills/mstar-host/references/dsh.md` + `packages/dsh/README.md` / `README.zh.md` / `bundle/README.md`（`harness-skills/` 镜像已 gitignore，由 `bun run bundle-assets` 重新生成，不手工提交）。
- **dsh 插件**：MStar 工作流面板 sidebar 重构（信息布局方向 #1）——header 行移除，版本 + harness 目录迁至**底部 fixed 小面板**（小字号 muted、不随 sidebar digest 滚动）；sidebar 收口并重排（计划 ≤5 时间倒序 + `+N more`、未决残留 findings ≤10 带 severity chip + 溢出提示、策略区 **enforcement 首位** + push / worktree / control worktree、租约、知识、方向）；branches 区块移出 sidebar 迁入迭代区（plan `20260810-panel-canvas-zones`）。catalog 证据：`HarnessPlanView.doneAt`（读 `done_at`）与 `MstarHarnessState.residualFindings`（open 生命周期过滤、severity 排序、上限 10）——模型可见文本保持紧凑。
- **dsh 插件**：sidebar/底栏主题审计固化——`panel.module.css` 全部 color-family 声明经 `--dsw-*` token 解析（零裸色任意形式，含 CSS Color 4 `color()`），间距走 `--mstar-space-*` ramp，动效 120–200ms 且 `prefers-reduced-motion` 关闭；暗色 = 宿主 `body[data-ds-dark-theme]` token 翻转（面板侧无主题覆盖）。已由浏览器 harness 实跑验证（light + dark 双主题计算样式探针覆盖 sidebar/底栏背景、文字、边框、状态色——46 PASS / 0 FAIL，证据见迭代 guide）。
- **dsh 插件**：MStar 工作流面板由单页 zone dashboard 重构为 **Tabs + Content** 布局——右侧 **sidebar 常驻**（所有 tab 共享：计划 / 残留 / 策略 / 租约 / 知识 / 方向 + 底部版本/harness meta dock）与固定 header nav 3 个 MenuTab（**任务迭代 / 代理执行 / 事件记录**，默认 = 任务迭代，D1）切换主 content。任务迭代 tab 全面重组织（spec F1.3）：**Content Head** 承载迭代信息（iterationId / gate verdict / 分支）并将 5 个迭代 **Steps 横排**（当前步高亮、进入当前步的连线段点亮——不做「已完成」勾选，诚实呈现 schema 的 current/next/idle 态）；**未启动（`active === false`）时整体收拢为一行摘要（可展开）**，启动后展开完整 Steps，且同一挂载实例在实时 catalog 更新把 `active` 从 false 翻转为 true 时会自动展开（用户已激活后手动收拢不被覆盖）。下方任务区为**全宽标准 Kanban**（6 列 Todo/InProgress/InReview/Done/Blocked/unknown，Done 溢出沿用 PLAN_CAP，content 区内独立滚动——不再被 canvas 高度压成小坨）；代理执行 / 事件记录两 tab 落 muted 占位页（真实页面由 `agent-canvas` / `event-log` plan 交付）。zone dashboard 布局随之收敛：`WorkflowCanvas` / `IterationZone` 删除，其 zone 级图例项与 footer/gate-summary 样式一并移除，bundle 负向 xyflow 断言保持。
- **dsh 插件**：Tabs+Content 面板已由浏览器 harness 在 **light + dark** 双主题下验证——对迭代 head / 横排 steps / 全宽 kanban / 常驻 sidebar / tab nav / muted 占位页做了双主题计算样式探针（token 翻转可观测、零裸色、`prefers-reduced-motion` 运行断言根规则关闭全部 transition）；布局不变量在浏览器内钉死：页面不整体滚动、content 区是唯一纵向滚动体、sidebar 跨 tab 切换常驻、kanban 列铺满 content 宽度（harness 发现真实布局问题——kanban 列 `min-width` 现按 border-box 计算，六列在桌面宽度下可铺满而非溢出到内部滚动条后面）；证据见 `{SDD_DIR}/review/harness/`（browser-checklist.md + browser-results.txt）。
- **同步上游 v2.1.1**：将上游 `mstar-harness` v2.1.1 线合入 dev-dsh 分支——新增 `code-reviewer` 角色（只读 L2 SDD 任务评审 / 审计执行席；取代 `generalPurpose` 作为 SDD 每任务评审席位，仅当宿主缺失该角色 agent 时回退 generic），在 engine、CLI `init` fence 与 bundled skills 中全面采用 canonical 的 harness 默认忽略 `.gitignore` 格式（`.mstar/**` + 追踪重包含 `AGENTS.md` / `knowledge/` / `specs/`），并将全部 11 个版本面对齐到 2.1.1。
- **engine**：`emitGitignoreSnippet` / `validateGitignore` / `HARNESS_PROCESS_GITIGNORE` 改为输出「默认忽略 + 重包含」格式，替代旧的逐目录平铺 ignore 清单；`ROLE_MAPPING` 扩至 14 个 id，新增 `code-reviewer`。
- **bundle-assets**：将 `packages/dsh/harness-skills` / `harness-commands` 从合并后的 `skills/` 树重同步——上游改动的 6+ 个 bundled skills 及全部 `mstar-host/references/*.md` 宿主适配（cursor/kimi/omp/opencode/zcode）均携带 v2.1.1 措辞（SDD 任务评审 → `code-reviewer`）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、`@mstar-harness/dsh`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.2.0**。

## [2.1.1] - 2026-08-12

### Harness

- canonical `.gitignore` 片段改为默认忽略整个 harness 目录（`<dir>/**`），仅白名单跟踪结果（AGENTS.md、knowledge/、specs/）—— 新增进程子目录自动被忽略。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.1.1**。

## [2.1.0] - 2026-08-12

### Harness

- 新增 **`code-reviewer` 角色（L2）**：只读席位，承担 SDD per-task 审查与 `Task category: audit` / `mstar-audit` 执行。PM 入口仍为 `/codebase-audit`；大型仓库经 Assignment `Delegation: allowed (scout/explore only, read-only)` 扇出只读 `scout` / `explore`。
- 将 `code-reviewer` 接入 SDD per-task 派发（具名 L2 reviewer id，`generic` 回退）、audit 路由（`mstar-harness-core`、`commands/codebase-audit.md`）、engine `ROLE_MAPPING`（13→14）与双语 README 角色表；`qc-specialist*`（L3）/ QA（L4）语义不变。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.1.0**。

## [2.0.6] - 2026-08-10

### Harness

- `mstar-host` 新增**宿主无关的全流程 goal 规则**：凡暴露 `/goal` 指令的宿主（Codex Goal Mode、omp 及未来 code agent），无论推进 iteration 还是非 iteration，都必须将「完整走完全流程」设置为 goal（iteration：start → per-plan cycles → close → PR delivery → merge-ready loop；per-plan：specify → clarify → plan → tasks → implement → plan QC tri + QA gate → Done），不得只设子阶段 goal。
- 移除 Codex 专属 `references/codex-plan-goal-mode-bridge.md`：goal 文本规则改为宿主无关，统一收在 `mstar-host` SKILL.md；Codex Plan Mode 直接读 `references/_shared/plan-mode-bridge-core.md`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.0.6**。

## [2.0.5] - 2026-08-10

### Harness

- `/iteration-start`：新增可选 `direction` 提示（约束 §2 候选、种子 §3 grill-me —— start 仍为交互式）与 `pause` 标志；Phase 1 锁定 + integration branch 后默认自动推进 Phase 2→5（execute → close → PR → merge-ready）。`/iteration-drive` 仍作为独立 re-entry/resume 命令保留。同步更新 `iteration-loop` 对比表、README/README_CN 命令表与流程图、OpenCode 包 quick start；新增 routing eval `iteration-start-auto-continue-phase2`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.0.5**。

## [2.0.4] - 2026-08-09

### Harness

- omp 插件：engine 版本兼容 —— 阻断 hook 与 `mstar_dispatch_validate` 不再静态导入 `composeDispatchGate`；在早于该导出的 engine 上，任务派发 gate（Gate 2）跳过并打印一次性警告（状态 gate 保持生效），派发工具返回显式升级错误而非静默消失（与 `mstar_iteration_gate` 对齐）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.0.4**。

## [2.0.3] - 2026-08-09

### Harness

- omp 插件：进程内 engine 绑定 —— 模型可调用的 mstar_* 校验工具 + 阻断型 tool_call gate hook（仅 Enforcement: hard 生效；命令层 shell-out 保留为 fallback）。
- engine：`iteration.parseCompassFrontmatter` 从 CLI 移入 engine（单一共享解析器；CLI 改从 engine 重新导入）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.0.3**。

## [2.0.2] - 2026-08-08

### Fixed

- OpenCode 插件入口改为 default export `{ server: MorningStarHarnessPlugin }`，避免辅助函数被当成 plugin 注册（修复启动时 `plugin config hook failed: N.config` / `N.dispose`）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.0.2**。

## [2.0.1] - 2026-08-08

### Fixed

- OpenCode 插件钩子不再因非 string 的 `task`/`write` 参数刷 abort 日志：Assignment 与 `status.json` 校验在 `.match` / `path.resolve` 前拒绝非 string 输入，且 `tool.execute.before` 对 `prompt`/`filePath` 只读取一次（避免 getter/Proxy 类型翻转）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.0.1**。

## [2.0.0] - 2026-08-08

### Harness

- **移除 Bash SDD/rollup 脚本（引擎 CLI 成为文档化路径）**：删除 `skills/mstar-sdd/scripts/{sdd-workspace,task-brief,review-package}` 与 `skills/mstar-plan-artifacts/scripts/tech-debt-rollup.sh`。技能正文改为文档化 `mstar sdd workspace|task-brief|review-package` 与引擎 `techDebtRollup` import（schema 门禁仍为 `mstar status validate`）；奇偶校验测试改为对照由已证明 byte-parity 的移植产物（slice 2）捕获的 golden fixtures。
- 新增 **`@mstar-harness/engine`** 包脚手架：版本对齐的工作区库（仅 `zod` + `ajv` + `node:*`，无 `bin`），提供类型化 `ValidationResult` 与 `readHarnessVersion()` 占位 core，并纳入发布面清单（10 → 11）、changelog 组装与根 workspaces。
- **Engine 加固（slice 1 QC 修复波）**：lease 位置/孤儿/双写校验（`lease.verify.*`）移入 `@mstar-harness/engine`（CLI `mstar lease verify` 改为薄包装）；`archiveResiduals` 增加 plan-id 路径穿越防护、状态写锁与追加去重；`withStatusWriteLock` 增加所有权防护（绝不删除其他 writer 的 lockdir）、`holder.pid` 崩溃诊断文件与快速失败的重入检测；`readHarnessVersion` 优先读取模块自身 manifest（发布安装不再回退为 `0.0.0`）；`tech-debt-rollup` 奇偶校验精确镜像 jq `//`（`false`/`0` 边界用例对照 bash oracle）；新增残项关闭完整性（`closed_at` + `closure_note`）与 plan 行 `Done` ⇒ 无 lease 不变量。发布脚本在根 changelog 头部确保 `@mstar-harness/engine` 注册表行与包历史链接。
- **Harness Workflow Engine 定位（iteration v2.0.0）**：统一 7 个插件 manifest 与 4 个包 manifest 的引擎优先描述；根 plugin.json 新增 `workflow-engine` / `workflow-enforcement` / `deterministic-workflow` / `harness-workflow` 关键词；README.md / README_CN.md 围绕「确定性工作流门禁由 TS 引擎强制执行（而非仅靠 prompt）、判断留在 `mstar-*` skills」重新表述，并新增交付内容表（Harness Workflow Engine / mstar CLI / `mstar-*` skills / 宿主适配）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、`@mstar-harness/engine`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 2.0.0**。

## [1.8.9] - 2026-08-07

### Harness

- 在仓库根新增便携式 **Agent Plugins v1.0.0** manifest（`plugin.json`），与 CLI 发布面保持一致（`skills/` 为 Agent Skills 组件），并新增 `mstar-harness plugin validate` 按 Agent Plugins v1.0.0 规范校验插件包（含 `mcp.json` / `skills/`）。
- **Phase 5 checkout**：merge-ready 产品修复直接在 control / `spec_integration_branch` checkout 上改；**禁止**另开 Phase 5 feature/fix worktree，也**禁止**套用 Phase 2「control 禁止产品编辑」。SSOT 在 `mstar-iteration`（`phase-4-5-pr-delivery` §5.0）；**不**写入通用 `mstar-branch-worktree` skill。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单及便携式 Agent Plugins 清单：**→ 1.8.9**。

## [1.8.8] - 2026-08-06

### Harness

- **`mstar-skill-authoring`**：将 skill-writer 六原则并入运行时撰写技能——专家流程优先、紧凑 5 问 body、1–3 skill 路由、按 model+harness 实测、只补模型缺口、每次改动做 paired 实验。Body 保留可执行门控；完整 writer 流程 / 输出模板 / 反模式 → `references/skillsbench-authoring.md`（渐进披露）。
- 收紧 `description` 触发契约（含排除条件）；保留 purpose test / frontmatter / 渐进披露 / review 模板作为可复用 SSOT。
- 重写为**通用** skill 撰写规范（任意领域/仓库）：去掉 body 中 Morning Star / 仅 `mstar-*` 品牌化表述；本仓工作仅保留最短 harness 挂钩（Load Order + `mstar-host` 路径解析）。
- 恢复 `## Skill-relative script and asset paths` 小节标题，使 `mstar-host` 的 § 交叉引用继续有效（Post-Skill-Change stale-ref 清单）。
- 收敛 `AGENTS.md` changelog 规则：§1 为唯一权威（含开发期禁止手改 assembled `CHANGELOG*`）；Quality Gate #6 保留为可执行检查；删除其余 copy-paste 重复。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单：**→ 1.8.8**。

## [1.8.7] - 2026-08-06

### Harness

- 将 SDD 派发模板改为**宿主中立**，不再固定引发单一宿主工具 schema：`implementer-prompt.md`、`task-reviewer-prompt.md`、`implementer-continuation-prompt.md` 改用 `Dispatch:` / `Role:` / `Name:` / `Prompt body:` 标签 + 内联宿主字段映射（`omp agent / Cursor subagent_type / OpenCode subagent → mstar-host C5`），替代 Cursor 专有字段（`subagent_type`、`description`、`prompt`）。L2 任务 reviewer 模板现直接给出 omp `agent` 取值（`reviewer` 或 `task` + C5b），消除 SDD 下导致 generic worker 回退的映射困惑。
- 精简 `mstar-host/references/omp.md` 与 `parallel-dispatch.md` 中**envelope-first** 的重复论述为单行机械规则 + SSOT 指针（长段散文本身会加剧注意力挤占），并在 omp SDD 段补充 L2 reviewer `agent` 映射。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp/Claude 插件清单：**→ 1.8.7**。

## [1.8.6] - 2026-08-06

### Harness（派发保真 — invoke 字段完整性门禁）

- 在派发自检处新增**逐项字段完整性门禁**：每条 Task/subagent invoke 必须携带与 `Execute as` 匹配的角色绑定字段（omp `agent` / Cursor `subagent_type` / OpenCode `subagent` / Kimi·ZCode `subagent_type`）。漏写字段（如 omp 漏 `agent` ⇒ 静默回退 generic `task`）现为**派发未完成**——与 paste-only（零 invoke）同级——避免裸 `tasks:[{task:"…"}]` 仅因 invoke 计数 = N 而蒙混过关。N=1 顺序 Review-&-Edit 链显式覆盖（count 门在该处恒过）。
- `mstar-dispatch-gates`：发送前自检 + 反模式条目；`mstar-host/references/parallel-dispatch.md`：硬规则 + 自检步骤；`mstar-host/references/omp.md`：Review-&-Edit 示例为每轮（architect / writing-specialist）展示完整 `task(...)` 块并显式 `agent`，并加 N=1 gotcha。
- `.cursor/skills/mstar-routing-eval`：新增回归信号「invoke 角色字段缺失 ⇒ 静默 generic 回退」。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.8.6**。

## [1.8.5] - 2026-08-06

### Harness（技能路径发现 — 运行时表面）

- 关闭仍留在**已发布运行时表面**上的 cwd 型 `skills/mstar-*` 陷阱：Cursor `rules/mstar-entry.mdc`、`rules/mstar-cursor-plan-mode.mdc`，以及 omp CLI 安装后提示 `packages/cli/src/adapters/omp.ts`（改为 `mstar-host → references/omp.md` / `skill://…`）。
- **`mstar-host`**：新增 § Resolve loaded skill root（按宿主 prefer + 文件系统回退：omp `skill://`、Cursor 插件 checkout、OpenCode `harness-skills/`、Codex/Kimi/ZCode 插件挂载）。各宿主 reference 指向该表；`mstar-skill-authoring` 同步 rules/CLI note 反模式。
- INSTALL / `docs/cli.md` 的 Host adapter 条目改为同一套技能相对写法（不再用 consumer cwd 的 `skills/mstar-host/references/…`）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.8.5**。

## [1.8.4] - 2026-08-06

### Harness（技能脚本路径发现）

- **技能相对脚本命名**：运行时文档改为 skill **`mstar-sdd`** → `scripts/<name>`（或 `<mstar-sdd>/scripts/…`），不再写成 consumer cwd 路径 `skills/mstar-sdd/scripts/…`。Agent 会按字面路径在应用仓库下搜索，从而找不到已加载 skill / 插件安装位置。
- 更新 `mstar-sdd`（SKILL + `file-handoffs`）、`mstar-plan-artifacts`（`tech-debt-rollup`）、`mstar-plan-conventions`、`mstar-iteration`、PM Assignment `SDD dir` cue，以及 `mstar-skill-authoring`（新增「Skill-relative script and asset paths」约定）。
- 维护者 `.cursor/LOCAL-VALIDATION.md` 仅在本 harness 仓根保留 `skills/…` smoke 命令，并加明确说明。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.8.4**。

## [1.8.3] - 2026-08-05

### Harness（omp 角色 agent 派发）

- **修正 omp C5**：插件 install/link 后，由 `agents/*.md` 发现的角色 id（`product-manager`、`architect`、`fullstack-dev`、`qc-specialist*` 等）是合法的 live `task.agent`。优先 **`agent: "<Execute as role-id>"`**；仅当 live schema 未列出该角色时才回退 `task` / `scout` / …。schema 已有对应角色却仍写 `agent: "task"` 为反模式。
- **保留 C5b**：即使 `agent` 已等于角色 id，Assignment 仍需 **Act as + skill load**（agent shell ≠ 完整 Morning Star 角色提示）。
- 更新 `skills/mstar-host/references/omp.md`（C5 + C5b 自包含）；`_shared/host-role-binding-core.md` 为 **仅 Kimi/ZCode**（文件内不再出现 omp 行/说明——其他宿主走各自 references）；并更新 `parallel-dispatch.md`、`mstar-host` skill description；同步 INSTALL / `docs/cli.md`。删除 README「宿主说明 / Host notes」旁注，Use 区只保留入口。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.8.3**。

## [1.8.2] - 2026-08-05

### 文档（README + 宿主识别）

- **README**（`README.md` + `README_CN.md`）：所有宿主表格按推荐宿主顺序重排（`omp > OpenCode > Cursor > Kimi = ZCode > Codex`）；**使用**一节重组为 通用（不跑迭代） → 迭代 → 代码库审计。
- **`mstar-host`**：重写宿主识别表，**仅用会话工具形态 / 可见命令**——`*-plugin/plugin.json` 文件无法识别宿主（在本源仓与任何多宿主安装里它们都同时存在）。合并重复的 Cursor 两行为一行，以 `subagent_type` 为关键信号。
- **宿主参考**：移除 `codex.md` / `kimi.md` / `zcode.md` / `omp.md` 各自 `Load when` 触发行里的插件标记子句，只保留工具形态 / 可见命令信号。路径参考上下文行与 plan-mode bridge 的 `plugin is installed` 前提留作文档（非识别触发）。
- **omp**：在 `references/omp.md` 记录原生 internal URL 方案（`skill://`、`local://`、`agent://`、`artifact://`、`history://`）。

### CLI

- `zcode` adapter 不再硬编码 `PLUGIN_VERSION` 常量（此前已漂移到 `1.6.0`）。marketplace 条目生成与 `doctor` 的 ZCode 版本校验改为通过 `utils.ts` 新增的共享 `readHarnessVersion()` 从 `packages/cli/package.json` 派生（`index.ts` 的 `--version` 也改用同一 helper）。修正 `INSTALL.md` 与 ZCode adapter 中陈旧的 `1.5.6` / `1.6.0` 版本字符串。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.8.2**。

## [1.8.1] - 2026-08-05

### Harness（skills + commands 优化）

- **无损优化** `skills/` 与 `commands/`，按 SkillsBench 原则（紧凑 body、progressive disclosure、dedup 到 SSOT）。无任何规则、门禁、字段名或 NEVER 条目被改动或删除——规则只移动或压缩，绝不消失。
- **提取到 `references/`**：`mstar-iteration` Phase 3 → `phase-3-iteration-close.md`、Phase 4/5 → `phase-4-5-pr-delivery.md`（body 574 → 384 行）；`mstar-compound` Q1–Q8 + Phase 1–7 → `compound-workflow.md`（275 → 103）。
- **压缩**：`mstar-coding-behavior` 216 → 142（保留 The Ladder、`simplify:` 标记、minimal-check）；`qc-specialist/deep-review-lenses.md` 11 个透镜清单 → 每透镜一行（155 → 94）。
- **去重**：反模式清单 → `mstar-harness-core` 索引；新增 `_shared/leaf-executor-core.md`（9 个 leaf 角色的 Completion Report + Git NEVER 去重）；新增 `_shared/host-role-binding-core.md` + `_shared/plan-mode-bridge-core.md`（kimi/zcode/omp 宿主文件 + 5 个 plan-mode bridge 去重）。
- **命令 → 薄编排器**：4 个命令 943 → 388 行（−59%）；新增 `mstar-iteration/references/phase5-helper-discovery.md`。
- **描述**：收紧 `coding-behavior`、`branch-worktree`、`phase-gates` 的 frontmatter 为触发契约。
- **文档**：`README.md` + `README_CN.md` 增加推荐宿主顺序（`omp ≥ OpenCode ≥ Cursor > Kimi = ZCode > Codex`）。
- **命名**：`Completion Report v2` → `Completion Report`（模板已统一，去掉版本后缀）。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.8.1**。
## [1.8.0] - 2026-08-05

### Harness（代码库审计 skill）

- **新增 `mstar-audit` skill**：只读顾问式工作流，改编自 [improve](https://github.com/shadcn/improve) skill（MIT，© shadcn）。跨 9 个类别审查代码库（正确性/安全/性能/测试/技术债/依赖/DX/文档/方向），vet findings，按 leverage 排序，向 `{PLAN_DIR}/audit-<date>/` 写入自包含的改进计划。**不**引入 improve 的 `execute`/`reconcile`/`--issues` 变体——mstar 的 SDD、`status.json` 与 residual 追踪已替代它们。
- **新增 `plan-quality-bar` 参考**（`mstar-plan-artifacts/references/plan-quality-bar.md`）：计划自包含标准——验证门、STOP 条件、drift check、机器可检查的 done criteria。适用于 SDD task-brief、Prepare plan 与 audit plan。
- **新增 `/codebase-audit` 命令**（`commands/codebase-audit.md`）：独立入口。以 `codebase-` 前缀命名避免宿主命令冲突（沿用 `iteration-*` 约定）。接线：`mstar-harness-core` Task category `audit` + skill 索引；`mstar-phase-gates` Plan 质量门；`mstar-sdd` 引用；`mstar-roles` architect 加载项；`pm` skill 入口；`iteration-start` §1 Research 可选来源。
- **致谢**：improve（MIT，© shadcn），在 `mstar-audit/SKILL.md` 与 `plan-quality-bar.md` 中标注。

### CLI（`@mstar-harness/cli`）

- **Codex adapter**：`CODEX_PROJECT_COMMAND_NAMES`（从 `CODEX_ITERATION_SKILL_NAMES` 重命名）现包含 `codebase-audit`；project-scoped 安装将其物化为 `.agents/skills/codebase-audit/SKILL.md`。
- **omp adapter**：smoke 测试与安装说明包含 `codebase-audit`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.8.0**。

## [1.7.1] - 2026-08-05

### CLI（`@mstar-harness/cli`）

- **omp doctor**：解析 omp 17.x 的 `omp plugin list --json` 形状 `{ npm, marketplace }`（不再只认数组/`plugins`），并匹配 `manifest.name`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.7.1**。

## [1.7.0] - 2026-08-05

### Harness（omp 宿主面）

- **omp 作为第六宿主面**：标记 `.omp-plugin/plugin.json` + `.claude-plugin/plugin.json`（插件根 = 仓库根；挂载 `./skills/`、`./commands/`、`./agents/`）。新增 `skills/mstar-host/references/omp.md`，覆盖 `task`/`ask`/`hub`、文件名 slash 命令（`/iteration-*`）、以及 C5/C5b 内置 `task.agent` + prompt 角色绑定。`omp-plan-mode-bridge.md` 用于 `/plan` 双写。`mstar-host` detect 表、`pm` 入口、`parallel-dispatch` 已同步。
- 安装：`omp plugin install github:btspoony/mstar-harness` 或对本地 harness checkout 执行 `omp plugin link`；`omp plugin list` 中的包名为根 `morning-star`。

### CLI（`@mstar-harness/cli`）

- **`omp` 安装目标**：`npx @mstar-harness/cli init --target omp` 确保 `~/.mstar/harness` 并执行 `omp plugin link`（失败则回退 `omp plugin install github:btspoony/mstar-harness`）。`doctor --target omp` 校验标记、skills/commands 冒烟与 `omp plugin list`。`shared-install` 的 `HARNESS_MARKERS` 接受 `.omp-plugin/plugin.json`。

### 版本对齐

- 提升 monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor/Codex/Kimi/ZCode/omp 插件清单：**→ 1.7.0**。

## [1.6.1] - 2026-08-04

### Harness（QC = 代码审查席，非测试执行席）

- **L3 Plan QC 明确为 diff/逻辑审查**：`mstar-review-qc` 边界 + `qc-specialist*` workflow/shared NEVER——共享 `Review cwd` 上的并行三审 **不得**跑 test/build/install/lint/typecheck（工具链争用导致 peer QC `Blocked`）。覆盖率从 **diff** 判断，不靠重跑 suite。
- **运行时证据归 L1 / L4**：QA `acceptance-only` 复用 implementer/CI/既有 QA 日志；QC 报告是 findings，不是测试日志。PM Assignment 反模式与 `qa-trigger-matrix` 同步。
- **OpenCode `qc-specialist*` agents**：bash 白名单收束为 git + 轻量只读分析（移除 eslint/tsc/ruff/clippy 等）。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi/ZCode 插件：**→ 1.6.1**。

## [1.6.0] - 2026-08-03

### Harness（ZCode 宿主面）

- **ZCode 作为第五宿主面**：插件根 = 仓库根，经 `.zcode-plugin/plugin.json` 挂载（`./skills/`、`./commands/`、`./agents/`）；无 `sessionStart`（ZCode 不支持——PM 入口手动 `/morning-star-harness:pm`）。新增 `skills/mstar-host/references/zcode.md`，tool map 按真实 ZCode 会话工具编写（`Agent` / `AskUserQuestion` / `EnterPlanMode`·`ExitPlanMode` / `TodoWrite` / `Bash` / `Read` / `Edit` / `Write` / `WebSearch` / `WebFetch` / `TaskOutput`·`TaskStop`），复用 Kimi **C5b role-in-prompt binding**（ZCode 仅内置 `subagent_type` profile）。`zcode-plan-mode-bridge.md` 处理 Enter/Exit 双写。
- **`mstar-host` SKILL.md**：description、detect-host 表、兜底行加入 ZCode。

### CLI（`@mstar-harness/cli`）

- **`zcode` 安装 target**：`npx @mstar-harness/cli init --target zcode` 注册 `mstar-local` marketplace 到 `~/.zcode/cli/plugins/known_marketplaces.json` + `marketplaces/mstar-local/marketplace.json`，两者均指向 **`github:btspoony/mstar-harness`** 仓库 source（与 ZCode 内建 marketplace source 形状一致）。Project scope 另在 `.zcode/plugin-checkout` 保留本地 checkout 做 agent 文件 smoke 校验。`doctor --target zcode` 校验两个 JSON + checkout + gitignore。`shared-install` 的 `HARNESS_MARKERS` 新增接受 `.zcode-plugin/plugin.json`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi/ZCode 插件：**→ 1.6.0**。

## [1.5.6] - 2026-07-28

### Harness（residuals）

- **`Findings cleanup: zero-residual | allow-residual`**：计划级「不残留」模式——可修 findings 尽量在当轮 fix→re-review 清干净。正式 **iteration Phase 2** 默认 **`zero-residual`**（仅真 blocker-defer + Durable Roadmap 可留 open R#）。独立 `/pm`、hotfix、`inline` 仍默认 **`allow-residual`**。
- Assignment 字段 + 可选 `plans[].metadata.findings_cleanup`；SSOT 在 `mstar-plan-artifacts`；贯通 `mstar-review-qc`、PM NEVER / Assignment、iteration close、QA 矩阵说明与 routing-eval。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.5.6**。

## [1.5.5] - 2026-07-27

### Harness（worktree / L1）

- **默认 gitignore 下的 control-path harness**：进程产物（`plans/`、`iterations/`、`status.json`、`sdd/` 等）仍本地；经 **control worktree** 绝对路径读写。Feature worktree 只改产品代码——**禁止**因 feature 缺 plans 而 waive worktree；**禁止**把「无 flock」当成 worktree 豁免（仅 `Plan parallelism: serial`）。
- Assignment：绝对 **`Control harness root`**、control 系 **`Plan Path`** / **`SDD dir`**、feature **`Worktree path`**。
- **`sdd-workspace`**：支持 `MSTAR_CONTROL_ROOT` / control-root 参数；linked worktree 无 `status.json` 时 fail closed。
- routing-eval：无 flock 串行保留 worktree、gitignore control-path 场景。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.5.5**。

## [1.5.4] - 2026-07-27

### Harness（Cursor 宿主）

- **`mstar-host` Cursor Task invoke schema**：文档化扁平并列字段（`prompt` + `subagent_type` + `description`）、范例、反模式（嵌套/字符串化 JSON、OpenCode `subagent`、MCP 包装、漏传 `subagent_type`）与发送前自检，降低 Task 首次参数格式失败。`parallel-dispatch.md` 增加指针。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.5.4**。

## [1.5.3] - 2026-07-25

### Harness（commands / frontmatter）

- **Frontmatter YAML**：对含 `: ` 的 `description` 加引号，避免 Cursor/插件发现不到 command/skill（`iteration-loop`、`mstar-branch-worktree`、`mstar-phase-gates`、`mstar-plan-artifacts`、`mstar-review-qc`、`mstar-sdd`）。
- **`/iteration-loop` scale**：新增 **`XL`** = **>4** 个业务 plan（`S`/`M`/`L`/`XL`；默认仍为 `M`）。SSOT：`mstar-iteration` §1.2 + `references/autonomous-direction-lock.md`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.5.3**。

## [1.5.2] - 2026-07-23

### Harness（git 策略 + SPECS_DIR）

- **进程 vs 结果 Git 策略**：`{HARNESS_DIR}` 下默认 tracked — `AGENTS.md`、`knowledge/`、`specs/`；默认 gitignored — `plans/`、`iterations/`、`status.json`、`sdd/`、`archived/`、`notes.json`。跨 clone handoff = tracked 结果 + 根目录 `CONCEPTS.md` / `STRATEGY.md`；residual 经 compound 提升，**勿**默认 `git add` `status.json` / `plans/`。
- **`{SPECS_DIR}` 解析顺序**：`{HARNESS_DIR}/specs/` → `docs/specs/` → 仓库根 `specs/`（空目录跳过；greenfield 创建 `{HARNESS_DIR}/specs/`）。Legacy 只读：非空 `designs/` 路径。
- 已对齐：`mstar-plan-conventions`、`mstar-plan-artifacts`、`mstar-sdd` file-handoffs、宿主 Plan 模式桥接、双语 README、`.cursor/LOCAL-VALIDATION.md`。
- **CLI**：`init`/`doctor` 追加/检查完整 process gitignore 集（见 `packages/cli/CHANGELOG.md`）。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.5.2**。

## [1.5.1] - 2026-07-22

### Harness（Phase 5 push cadence）

- **Phase 5 push cadence（HARD）**：发现 CI/review 问题可**本地提前修**，但 **`git push` 必须等**当前 head 上一波 CI **与** review 全部跑完。CI 结束后若出现新 reviews，可继续本地修；**禁止在 CI 仍在跑时 push**（会打断 AI reviews，浪费 token 且无完整结果）。SSOT：`mstar-iteration` §5.1a；已对齐 `iteration-drive` / `iteration-loop` 与 core 反模式。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.5.1**。

## [1.5.0] - 2026-07-22

### Harness（迭代 Phase 2 worktree + lease）

- **Phase 2 control worktree**（`spec_integration_branch`）+ 每 plan **feature worktree**，配合 `execution_lease` / `integration_merge_lease`（同机独占写锁；合入 integration 串行；`Done` 仅在 merge 成功后）。
- 多会话跨 plan 并行 implement（lease 门控）；`Worktree mode: waived` **不**豁免跨 plan 并行安全闸；`Plan parallelism: serial` 仅调度串行。
- routing-eval 与双语 README Phase 2 默认说明已更新。

### Harness（Phase 5 helpers）

- **Phase 5 merge-ready helpers**：优先 `babysit` 或任意 `*-babysit`；`greploop` **仅当**仓库具备 Greptile/`greploop` 时可选。两者都适用时先 babysit/`*-babysit`，再可选 greploop。已更新 `mstar-iteration` §5 指针与 `commands/iteration-drive` / `iteration-loop`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.5.0**。

## [1.4.0] - 2026-07-17

### Harness（Kimi Code 宿主）

- **Kimi 宿主支持**：`.kimi-plugin/plugin.json`（与 Cursor/Codex 同构的 host 目录布局；`sessionStart.skill: pm`）；`mstar-host` Kimi 参考 / Plan 模式桥；角色绑定写在 Agent prompt（内置子 agent 仅 `coder` / `explore` / `plan`）。
- **安装**：主路径为 Kimi TUI `/plugins install https://github.com/btspoony/mstar-harness` 后 `/plugins reload`（无 CLI `--target kimi`）。
- 插件命令：`/morning-star-harness:iteration-start` · `iteration-drive` · `iteration-loop`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex/Kimi 插件：**→ 1.4.0**。

## [1.3.2] - 2026-07-15

### Harness（Cursor Plan Phase 1 反馈驱动）

- **`/iteration-start` Cursor Plan 路径**：feedback-driven — 用户只提方向/意见；Agent 探索、推荐并改 plan。`grill-me` 仅在反馈结束后、仍有阻塞缺口时发起。
- **Single CreatePlan URI（HARD）**：Phase 1 Plan 会话只 CreatePlan 一次；后续原地改同一文件；误开第二份则合并并删除。
- **`mstar-host` / rule / `mstar-iteration` §1.2**：Phase 1 Plan UX 写明反馈驱动与推荐 branch policy（禁止静默 `main`/`master`）。
- **Routing eval v20**：`iteration-phase1-cursor-plan-feedback-driven`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.3.2**。

## [1.3.1] - 2026-07-13

### Harness（迭代 package 目录化）

- **`iterations/<id>/` 目录优先**：compass 迁至 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md`，同目录含 `guides/`、`specs/`、可选 package `README.md`。根 `{ITERATION_DIR}/README.md` **一行 = 一次迭代**（不再 compass + workspace 双行）。
- **Legacy 只读兼容**：根目录 flat `{ITERATION_DIR}/<id>-delivery-compass.md` 仍可读；新写必须走 package 路径。
- 涉及：`mstar-iteration`（及 references）、`mstar-compound` package 提升、`mstar-plan-conventions` / `mstar-plan-artifacts` 路径文档、角色壳、`/iteration-start` · `/iteration-drive` · `/iteration-loop`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.3.1**。

## [1.3.0] - 2026-07-11

### Harness（bootstrap 吸收）

- **退役 `/mstar-bootstrap` 命令**：7 阶段项目知识 bootstrap 流程迁入 `mstar-compound-refresh/references/project-knowledge-bootstrap.md`；`mstar-compound-refresh` 与 `mstar-harness-core` 保留简短指针。

### CLI（Codex iteration skills）

- **项目级 Codex 安装**：将 `iteration-start`、`iteration-drive`、`iteration-loop` 物化为 `.agents/skills/*/SKILL.md` 符号链接（源自 harness commands）；`doctor` 校验链接；全局安装跳过并给出明确警告。

### 文档

- **根目录 `INSTALL.md`**：从 README 抽离的可机读安装步骤。
- **精简双语 README**：CLI 优先 Quick Start；厘清 `/iteration-start` → `/iteration-drive` 与 `/iteration-loop` 使用路径。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.3.0**。

## [1.2.1] - 2026-07-10

### Harness（Cursor Plan 模式 × Phase 1 分阶段方向锁）

- **`/iteration-start` Cursor Plan 路径**：Boot 后先 CreatePlan 空白 Phase 1 脚手架，再动态分阶段 `grill-me` 并每段更新 plan；Review & Edit / lock / integration 分支仅在 **Build** 后执行。Agent / OpenCode 仍为 Research → Explore → grill-me → Write → Review。
- **`mstar-host` Cursor bridge / rule**：补充 `mstar-iteration` Phase 1 in Plan mode（skills 不反向引用 command 名）。
- **`mstar-iteration` §1.2**：宿主 Plan UX 可先 scaffold 再分阶段收敛；非 Plan 宿主不变。
- **Routing eval v19**：`iteration-phase1-cursor-plan-staged-grill`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.2.1**。

## [1.2.0] - 2026-07-10

### Harness（`/iteration-loop` + autonomous direction lock）

- **`/iteration-loop`**：新 PM 命令，自动化完整 Phase 1→5（适合 cloud agent）。可选参数 `direction` + `scale`（`S`\|`M`\|`L`，默认 `M`）；代码优先自动锁方向（不跑 grill-me）；保留顺序 Review & Edit 链；Continuous execution 直至 Phase 5 merge-ready。与 `/iteration-start`（仅 Phase 1 + grill-me）、`/iteration-drive`（仅 Phase 2→5）区分。
- **`mstar-iteration` §1.2**：direction lock 模式 `interactive` | `autonomous`；scale budget **只计业务 plan**（不计 harness 流程）；autonomous branch resolve。细则 → `references/autonomous-direction-lock.md`（skill 为能力提供者，不反向引用 command 名）。
- **文档**：README / README_CN / OpenCode 包 README 命令表区分 start / drive / loop。
- **Routing eval v18**：`iteration-loop-autonomous-direction-lock` — 禁止例行方向确认、禁止 grill-me、禁止静默默认 `main`、禁止把流程 plan 计入 scale。

### CLI / CI / 发布

- **OpenCode `init` 快路径**：不再交互选模型，也不再调用 `opencode models`（该命令可能无输出卡住）。默认只写 `$schema` + `@mstar-harness/opencode@latest`，角色模型用 OpenCode 默认；可选 `--*-model` 仍作高级覆盖。
- **CI**：对 `packages/cli`、`packages/opencode` 及 bundled `skills`/`agents`/`commands` 做 path 过滤构建；含 CLI smoke + pack。
- **Release**：改用 Node 24 自带 npm 做 Trusted Publishing；去掉 Node 22 上损坏的 `npm install -g npm@latest`（修复 `MODULE_NOT_FOUND: sigstore`）；发布前先 build。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.2.0**。

## [1.1.0] - 2026-07-08

### Harness（临时 review bundle）

- **Review bundle 默认策略**：QC/QA 原始过程报告现在进入 `{SDD_DIR}/review/`（gitignored）；进入 git 的 handoff 产物是主 plan gate summary 与 `{HARNESS_DIR}/status.json` residual findings。
- **Legacy tracked reports**：`{PLAN_DIR}/reports/` 仅作为 legacy / 显式 audit mode，不再是默认 QC/QA 报告目标。
- **Iteration compass**：新增 `Quality Gate Summary` 区块，用于迭代级 QC/QA verdict 与 residual 汇总，不替代 per-plan summary 或 `status.json`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.1.0**。

## [1.0.6] - 2026-07-08

### Harness（SDD per-task reviewer 派发）

- **`mstar-sdd`**：L2 per-task reviewer 固定为 **`subagent_type: generalPurpose`**；task 级禁止 `qc-specialist*`（全部 task 完成后的 plan QC tri 仍为 L3）。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.0.6**。

## [1.0.5] - 2026-07-07

### Harness（分层 QA gate + 角色域 QC/QA 引用）

- **分层 QA gate**（`mandatory` | `pm-acceptance` | `report-only`）与 PM 派发矩阵（`qa-trigger-matrix.md`）；hotfix/小型干净后端默认 `pm-acceptance`；中型+、UI、residual 仍须 mandatory QA。
- **L4 验收收窄**（`qa-engineer/acceptance-gate.md`）：复用 QC consolidated 证据；`QA mode: acceptance-only` 时默认不全量重跑测试。
- **角色域执行引用**：leaf QC → `mstar-roles/references/qc-specialist/`；L4 QA → `qa-engineer/`；**`mstar-review-qc`** 收窄为 PM 编排层。
- **正面加载列表**：各角色只写「该读什么」，避免 leaf agent 被反向引导去读 `mstar-review-qc`。
- **Routing eval v17**：hotfix/small-backend → `pm-acceptance`；UI 仍 `mandatory`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.0.5**。

## [1.0.4] - 2026-07-07

### Harness（并行 implement worktree 门禁）

- **新增 `mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**：同仓 **≥2 可写 implement 并发** 的派发前 SSOT 清单 — `git worktree add`、绝对路径 **`Worktree path`**、PM 留在集成分支、未就绪则 emit-zero。
- **`mstar-dispatch-gates`**：**双门禁表** — 工具并发（同条消息 N 次 invoke）与同仓写隔离；明确 **N invoke ≠ worktree 合规**。
- **`mstar-branch-worktree`**、`mstar-iteration`、`mstar-phase-gates`、`project-manager`、`dispatch-and-assignment`、`fullstack-dev-shared`：瘦身为指向 reference 的短链；去除重复清单正文。
- **`mstar-harness-core`**：反模式索引新增「并行 implement 无 worktree」。
- **Routing eval v16**：并行 implement 缺 per-track **`Worktree path`** 硬失败；强化并行开发场景的 worktree 断言。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.0.4**。

## [1.0.3] - 2026-07-07

### Harness（iteration 连续推进）

- **`iteration-drive`**：新增 Phase 2–5 **Continuous execution（HARD）** — 进度汇报后禁止例行 yes/no；turn 须以 in-flight dispatch 收束；per-plan 串行 implement；明确合法 STOP 边界。
- **`mstar-iteration` §2.6**：扩展 **Push 纪律（Autonomous Execute）** — Phase 5 merge-ready exit 前连续编排；task/plan/phase 间禁止确认问句。
- **`pm` skill**：恢复 **Autonomous Execute push** 为第 4 条规则；迭代语义 SSOT 仅 **`mstar-iteration`**（runtime skills 不引用 command 名）。
- **Skills 与 command 分层**：自 runtime `mstar-*` skills 移除 `iteration-drive` 反向引用（host、project-manager、sticky implementer、dispatch-and-assignment）。
- **Routing eval v15**：mid-execute 向用户 check-in 硬失败；新增 `iteration-drive-continuous-after-plan-wave` 场景。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.0.3**。

## [1.0.2] - 2026-07-07

### Harness（iteration 产物边界收紧）

- **`mstar-iteration` §1.5.5 / §1.6**：Phase 1 边界 — `{SPECS_DIR}/` 为已锁定长期规格；`{ITERATION_DIR}/<iteration-id>/` 工作区（`guides/`、`specs/`）存迭代级草案；**iteration-start 禁止**向 `{KNOWLEDGE_DIR}/` 新增。
- **`iteration-start` / `mstar-dispatch-gates`**：Review & Edit 链 — product/architect 改 specs + workspace；writing-specialist 做 **specs corpus hygiene** 与既有 knowledge 归档。
- **`mstar-compound`**：iteration-close **强制盘点** `<iteration-id>/` workspace，将值得保留的 specs/guides **提升**至 `{KNOWLEDGE_DIR}/`（结构化重写，非整文件复制）。
- **新增 reference**：`iteration-artifact-boundaries.md`、`iteration-corpus-hygiene.md`、`iteration-workspace-readme-template.md`；`knowledge-and-designs.md`、角色引用、`artifact-storage-paths.md` 已对齐。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.0.2**。

## [1.0.1] - 2026-07-07

### Harness（SDD iteration-drive + sticky implementer + pm shim）

- **`iteration-drive` / `mstar-iteration`**：Phase 2 显式强制 per-task SDD 循环（Boot 载入 `mstar-sdd`）；禁止多 task plan 用 inline 大包派发。
- **Sticky implementer**（`SDD implementer session: sticky`）：可选同一 dev subagent 跨 task 续会话（Cursor Task `resume`）；`implementer-session.json` 账本；**task reviewer 仍每 task fresh**。
- **`pm` skill**：精简为跨宿主入口 shim；iteration 编排 Boot 在 **`commands/`**；SSOT → `project-manager.md`。
- **派发模板**：`SDD implementer session` 字段；SDD vs inline Assignment 对照表。
- **Routing eval v14**：iteration Phase 2 SDD 硬失败项；新增 `sdd-sticky-implementer-multi-task`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.0.1**。

## [1.0.0] - 2026-07-07

### Harness（SDD + plan QC 三审）

- **新增 `mstar-sdd`**：文件交接、per-task implementer + **task reviewer**（L2）、`progress.md` 账本。
- **SDD 路径 plan QC**：**强制 tri-review**（QC#1/#2/#3 交叉审整分支，**N=3**）— 单 plan 与 iteration 均适用；**不是**仅一次单席 final review。
- **单席 `qc.md`**：仅 `Execution mode: inline` / hotfix 或用户 override。
- **Plan 模板**：Global Constraints、Interfaces、自检门；`status.json` 可选 `sdd_dir`、`task_commits[]`。
- **PM Assignment**：`Execution mode`、`SDD dir`、`Model tier`；多 task 默认 SDD。
- **CLI**：`init`/`doctor` 追加/检查 `.mstar/sdd/` gitignore。
- **Routing eval v11**：SDD + 强制 tri-review；inline/hotfix 单席。

### Breaking changes

1. 多 task 实现默认 **`Execution mode: sdd`**。
2. **SDD 下 plan QC 强制三审**；per-task 由 **task reviewer** 负责，不是单席 QC 代替。
3. **单席 `qc.md`** 仅 inline/hotfix 或 override。
4. 新 plan 须含 Global Constraints + Interfaces。
5. `.mstar/sdd/` 须 gitignore。

### 与 Superpowers v6

L2 task reviewer + L3 **tri 交叉审**（非 v6 仅 single final reviewer）。详见 `.harness/specs/sdd-1.0.0-design.md`。

### 版本对齐

- monorepo、OpenCode、CLI、Cursor/Codex 插件：**→ 1.0.0**。

## [0.7.9] - 2026-07-06

### Harness（Assignment plain role id / OpenCode `@` 卫生）

- **Assignment SSOT**：`dispatch-and-assignment.md` 模板、PM 路由表、`project-manager.md` Language 规则 — Assignment **正文**角色引用一律 **plain role id**（无 `@`）；宿主派发用 task tool **`subagent`** 对齐 `Execute as`。
- **`mstar-dispatch-gates`** 与 **leaf-executor checklist**：反递归 NEVER 改为 `role-id` 提及表述（避免 `@<role>` 字面量）。
- **`mstar-host/references/opencode.md`**：Role-mention hygiene — Assignment 正文 vs task-tool 派发；警告文案不含会触发 OpenCode 自动派发的 `@` 字面量。
- **iteration commands**、**`mstar-branch-worktree`**、**`mstar-plan-artifacts`**（plan 勾选职责）、**`pm` skill**、各 **role NEVER** 引用已对齐 plain id。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.8 → 0.7.9**。**`@mstar-harness/cli` 保持 0.5.4**。

## [0.7.8] - 2026-07-06

### Harness（iteration Phase 4–5 / PR merge-ready loop）

- **`mstar-iteration` Phase 4–5**：生命周期扩展为 **PR 交付**（Phase 4）与 **PR merge-ready loop**（Phase 5）——验证—修复—再验证，直至 mergeable、required CI 全绿、review threads resolved（修复后须 per-thread comment + resolve）。Loop SSOT 留在 `mstar-*`；不反向引用 host command。
- **`iteration-drive`**：编排 Phase 2 → 3 → 4 → 5；**Done** 仅以 Phase 5 exit checklist 为准。Phase 5 可按环境发现 **non-`mstar-*`** helper（`greploop`、`babysit`）；fallback 与 babysit 同级（CI + reviews）。
- **`mstar-harness-core`**：迭代 lifecycle 索引与「开 PR 后跳过 Phase 5」反模式；PM load contract 覆盖 `mstar-iteration` Phase 1–5。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.7 → 0.7.8**。**`@mstar-harness/cli` 保持 0.5.4**。

## [0.7.7] - 2026-07-04

### Harness（`mstar-*` 自洽 / 解耦第三方 runtime）

- **Standalone harness 护栏**（`mstar-harness-core`）：`mstar-*` load order 不得依赖仓库外 skills、CLI、MCP；库文档/API 问题优先 Read/Grep 项目内文档与源码。
- **bundled `grill-me` 仅 `/iteration-start`**：新增 `skills/grill-me/SKILL.md`；仅 command §3 引用，不进入 `mstar-*` 索引或 load matrix。`mstar-iteration` §1.2 增加通用 **Direction lock**（不点名 grill-me）。
- **移除 runtime 路径中的第三方耦合**：删除 `library-docs-protocol.md`（Context7）、`openviking-memory-plugin.md`（OpenViking）；`mstar-host` 去掉 Context7 节；`mstar-design-md` 去掉 Open Design 集成；`mstar-host/references/opencode.md` 去掉 Optional MCPs 表。
- **`open-harness-principles.md` 蒸馏**：harness 术语对照并入 `mstar-harness-core`；`AGENTS.md` 分层 → `mstar-plan-conventions/references/harness-bootstrap-and-agents-layering.md`；原文件删除。
- **`mstar-roles`**：保留 **Role → typical topic skills** 跨角色矩阵；专题索引仍在 `mstar-harness-core`。**`prompt-engineer`** 保留新建/大改 skill 时的 **`skill-creator`** 要求（`AGENTS.md` 记录 standalone 例外）。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.6 → 0.7.7**。**`@mstar-harness/cli` 保持 0.5.4**。

## [0.7.6] - 2026-07-01

### Harness（iteration 派发 / commands–skills 分层）

- **Commands 与 skills 分层**：`iteration-start`、`iteration-drive` 负责编排（Boot、phase 状态机、步骤 checklist）；`mstar-iteration`、`mstar-dispatch-gates` 保持与 command 名无关的 SSOT。移除 skill ↔ command 循环引用。
- **`iteration-start` / `iteration-drive`**：PM invariants、Phase 2→3→PR 过渡门禁、派发回合纪律、Phase 3 开 PR 前置条件；仅剩 1 个非 Done plan 时追加 `phase-3-iteration-close` host todo。
- **`mstar-iteration`**：Phase transition gates 表；§2.5 派发回合规则；compass 模板字段按 Phase 1–3 标注（不再用 command 名）。
- **`mstar-dispatch-gates`**：**Specialist review-and-edit dispatch**（通用）；Phase 1 链为**顺序**派发；paste-only 与跳过 Phase 3 反模式。
- **`mstar-host`**：删除 Mode A/B/C 补充执行路径；统一 canonical invoke 派发；无可用工具时 **`Blocked`**；`codex.md`、`parallel-dispatch.md` 对齐。
- **`pm` skill**：迭代段落去重，仅指向 `mstar-iteration`。
- **Phase 1 Review & Edit chain**：改为**顺序** `product-manager` → `architect` → `writing-specialist`（上一角色落盘后再 invoke 下一角色）；本链禁止并行 batch。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.5 → 0.7.6**。**`@mstar-harness/cli` 保持 0.5.4**。

## [0.7.5] - 2026-07-01

### Harness（iteration / 分支策略）

- **显式迭代分支策略**：正式 iteration 必须在 compass frontmatter 与 `status.json` metadata 中登记 `iteration_base_branch`、`spec_integration_branch`、`target_branch`。禁止静默默认 `main` / `master` 作为集成分支起点或最终 PR 目标。
- **`iteration-start` / `iteration-drive`**：grill-me 分支确认、pre-commit checklist 分支项、§2.0 branch metadata 门禁、创建 integration 分支时显式 `git checkout -b <spec_integration_branch> <iteration_base_branch>`。
- **`mstar-iteration` §2.3**：metadata 解析链（`status.json` → compass frontmatter → 询问用户）；QC `Review range` merge-base 使用 `target_branch` 或 PM 指定 ref。
- **Compass 模板**：新增 `## Delivery Branch Policy`；`status-and-residuals.md` 补充 metadata 示例 JSON。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.4 → 0.7.5**。**`@mstar-harness/cli` 保持 0.5.4**。

## [0.7.4] - 2026-07-01

### Harness（skills / docs）

- **移除 Morning Star 运行时对 Superpowers 的依赖**：删除 Superpowers 安装引导与对齐表述；Morning Star assignment 改为依赖 mstar-native 的 dispatch、worktree、plan、review 与 evidence 契约。
- **将 execution practices 并回 `mstar-coding-behavior`**：删除 `mstar-execution-practices`；将 review feedback handling 并入 `mstar-coding-behavior`；RCA、测试优先检查、完成证据留在编码行为基线，PM 门禁证据仍由 `mstar-phase-gates` / `mstar-review-qc` 承担。
- **新增 `mstar-skill-authoring`**：提供 Morning Star-native 的 skill 编写指导，覆盖 trigger contract、渐进披露、pressure scenarios 与行为变更证据。`prompt-engineer` 在新建 skill、重大重写或修改触发描述前必须读取该技能。
- **文档与宿主适配同步**：README / README_CN、OpenCode 安装说明、角色引用与 host references 不再要求外部 skill 插件。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.3 → 0.7.4**。**`@mstar-harness/cli` 保持 0.5.4**。

## [0.7.3] - 2026-06-30

### Harness（iteration-close / commands / docs）

- **`mstar-iteration` Phase 3 收口门禁**：iteration-close 明确为所有 plan `Done` 后的独立 phase；final plan closure 只能提供输入，不能替代 close。收口要求按需规范化 compass 结构，打印 close entry / close exit checklist，执行 compound round，更新 roadmap，写入 compass frontmatter `status: completed` + `end_date`，并在 PR 前 commit 到 integration 分支。
- **Compass 模板加固**：新 compass 模板不再预填 `end_date`；`## Roadmap Position`、`## Compound Round Summary`、`## Iteration Retrospective (minimal)` 是 close 阶段的预期写入位置。历史正文 completion status 必须在 close 时规范化为 YAML frontmatter。
- **Compound 索引门禁**：iteration-close compound round 中每篇新增 knowledge doc 都必须完成 `mstar-compound` Phase 6，并登记到 `{KNOWLEDGE_DIR}/README.md`；lightweight capture 不豁免。
- **README / README_CN**：Harness Commands 列出 `/mstar-bootstrap`、`/iteration-start`、`/iteration-drive`；Harness Workflow 更新为 `iteration-start → per-plan execute loop → iteration-close → PR`；Core Skills 表补齐 iteration、design、compound、compound-refresh、strategy 等专题技能。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.2 → 0.7.3**。**`@mstar-harness/cli` 保持 0.5.4**。

## [0.7.2] - 2026-06-30

### CLI / Cursor 安装

- **Cursor 插件路径布局**：`mstar-harness init --target cursor` 在 Cursor 插件路径安装**真实 git checkout**（`git clone` / `git pull`），不再软链接到 `~/.mstar/harness`。Cursor **无法发现**软链接形式的插件目录。
- **`doctor --target cursor`**：插件路径为 symlink 时报错；`init` 会删除已有 symlink 并 clone。
- **文档**：`docs/cli.md` § Install path layout；README/CN 手动安装与维护者刷新说明已更新。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.1 → 0.7.2**。**`@mstar-harness/cli`**：**0.5.3 → 0.5.4**。

## [0.7.1] - 2026-06-30

### Harness（skills / iteration-start）

- **`/iteration-start` Review & Edit chain 硬门禁**：§5 在 integration 分支 commit 前强制完成——通过 Task 派发 `@product-manager`、`@architect`、`@writing-specialist`（可并行）；PM 线程不得代做全部专业角色编辑。Done = 已修订的 compass/plans/specs + compass `status: locked`，而非初稿落盘即完成。
- **`mstar-iteration` §1.6**：将 review chain 记为 integration 分支前置条件（skill SSOT）；**不**要求 `reports/<iteration-id>/` 审查报告——与 per-plan QC 不同，迭代审查无后续审计链，SSOT 为被编辑的文档本身。
- **`skills/pm`**、**`mstar-dispatch-gates`**、**`mstar-harness-core`**：iteration-start dispatch-first 规则、反模式与 pre-commit checklist 与命令 §5 对齐。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.7.0 → 0.7.1**。**`@mstar-harness/cli` 保持 0.5.3**。

## [0.7.0] - 2026-06-30

### Harness（skills / iteration, compound, strategy, qc, commands）

- **新增 `mstar-compound` 技能**：知识结晶，含 Bug/Knowledge 双轨模板、YAML frontmatter schema、8 题自检清单、重叠检测（更新已有文档而非创建重复）、可发现性检查（提议 AGENTS.md 更新）、CONCEPTS.md 词汇协同。在**迭代收口**时执行，非 per-plan Done 后。
- **新增 `mstar-compound-refresh` 技能**：知识维护——对照当前代码库审查/更新/合并/替换/删除知识文档，CONCEPTS.md reconciliation。
- **新增 `mstar-strategy` 技能**：STRATEGY.md 创建与维护，作为项目上游锚点（愿景、技术方向、指导原则、决策日志）。
- **新增 `mstar-iteration` 技能**：完整迭代生命周期管理——Phase 1 iteration-start（范围/Roadmap 锁定、compass 创建），Phase 2 Autonomous Execute（per-plan 派发循环：分支→实现→QC→QA→Done→合并，跨 plan 进度同步），Phase 3 iteration-close（compound 轮、roadmap 更新、回顾、commit）。Autonomous Execute driver 从 `skills/pm/SKILL.md` 移入此处；PM skill 精简为角色身份、host 入口与 dispatch-first 规则。
- **新增 `/mstar-bootstrap` 命令**：为空白/残旧知识项目从代码库提炼 STRATEGY.md、CONCEPTS.md 与基线知识文档（7 阶段流程）。
- **新增 `artifact-storage-paths.md`**：产物路径集中 SSOT，位于 `mstar-plan-conventions` 下，所有产出技能引用此表，防止路径漂移。
- **QC deep review 透镜**：以自检透镜清单（12 个透镜、6 个触发信号）替代 persona subagent 派发。不派发子代理，解决与 `mstar-dispatch-gates` 的反递归冲突。
- **索引更新**：`mstar-harness-core` 拆分为 per-plan 与迭代级周期；全部 skill 索引表、`mstar-roles` 依赖矩阵、`mstar-phase-gates` per-plan 门禁均已更新。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`：**0.6.22 → 0.7.0**。**`@mstar-harness/cli` 保持 0.5.3**。

## [0.6.22] - 2026-06-27

### Harness（skills / dispatch-gates, roles）

- **反递归：身份剥夺框架替代纯禁止规则**：leaf executor（QC reviewer、dev、QA）仍然进入"考虑 dispatch"的意图窗口，因为 `NEVER` / `MUST NOT` 禁止规则要求模型先激活被禁止行为再抑制。本次修复将语义从"你不能用 Task"（禁止）转为"你就是 leaf executor，Task 不是你的工具"（身份 + 能力剥夺）。
  - Assignment 模板（`dispatch-and-assignment.md`）：在 `**You MUST NOT:**` 列表之前新增 **IDENTITY** + **CAPABILITY BOUNDARY** 块。`Delegation` 字段移至 `Execute as` 之后，提升可见性。
  - `mstar-dispatch-gates/SKILL.md`：在 Load order 与 NEVER 列表之间插入 leaf-executor 身份前言，并显式回指 Assignment 的 IDENTITY 块。
  - `qc-specialist-shared`：`Non-Recursive Dispatch Rule` 改为第一人称身份断言，附带递归 dispatch 陷阱识别（"If you ever think 'this would be more efficient if I dispatched X' — stop"）。
  - `leaf-executor-checklist`：checklist 项之前增加第一人称前言。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`：**0.6.21 → 0.6.22**。**`@mstar-harness/cli` 保持 0.5.3**，Cursor / Codex 插件 manifest 保持 **0.6.21**。

## [0.6.21] - 2026-06-26

### Harness（skills / design-md）

- **DESIGN.md YAML frontmatter 作为 SSOT**：`mstar-design-md` 模板和规范现在使用 YAML frontmatter 作为 token 值的唯一数据源。模板格式版本升至 0.1.0。明暗双主题模板（`DESIGN.md.template`、`DESIGN.dark.md.template`）、规范参考、完整性检查清单以及 Vercel 示例均已更新。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、`@mstar-harness/cli`、Cursor / Codex 插件 manifest：**0.6.20 → 0.6.21**。CLI：**0.5.2 → 0.5.3**。

## [0.6.20] - 2026-06-26

### Harness（commands）

- **`/iteration-start` Review & Edit 链**：§5 从"Review Chain"改为"Review & Edit Chain"。product-manager、architect、writing-specialist 三个角色现在 review 后直接编辑文档，而非仅标记问题。PM 只做最终 review 和 lock，不再承担汇总其他 reviewer 修订的工作。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.19 → 0.6.20**。**`@mstar-harness/cli` 保持 0.5.2**。

## [0.6.19] - 2026-06-26

### Harness（skills / coding-behavior）

- **将 Ponytail 编程守则蒸馏入 `mstar-coding-behavior`**：四节均加强：
  - **§1 Think Before Coding**: 新增"先读懂再偷懒"——先完整阅读任务和每个涉及文件再动手；小 diff 改错地方是第二个 bug，不是效率。
  - **§2 Simplicity First**: 新增 YAGNI 门禁（"是否需要写代码？"）、The Ladder（7 级决策层级：不写→复用已有→stdlib→原生平台→已安装依赖→一行→最少代码）、"删除优于添加 / 简洁优于聪明"、`simplify:` 标记规范（有意简化时标注天花板和升级路径）。
  - **§3 Surgical Changes**: 新增"Bug 修根因，不休症状"——编辑前 grep 所有调用点；在共享入口修一次，不只修 ticket 提到的那条路径。
  - **§4 Goal-Driven Execution**: 新增"非平凡逻辑的最小检查"——任何非平凡改动须留下一个可运行检查（assert/最小 demo/单个 test）；YAGNI 同样适用于测试。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.18 → 0.6.19**。**`@mstar-harness/cli` 保持 0.5.2**。

## [0.6.18] - 2026-06-26

### Harness（commands）

- **`/iteration-start` Boot 节**：新增显式 `## 0. Boot` 节，与 `/iteration-drive` 对齐。在开始调研前加载 `mstar-harness-core`、`mstar-roles` → `references/project-manager.md`、`skills/pm/SKILL.md`（Host entry + Boot）、`mstar-phase-gates`（Prepare）以及 `mstar-plan-conventions` / `mstar-plan-artifacts`。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.17 → 0.6.18**。**`@mstar-harness/cli` 保持 0.5.2**。

## [0.6.17] - 2026-06-26

### Harness（commands）

- **`/iteration-drive` PR 目标修复**：最终 PR 的目标分支改为从迭代元数据（`status.json` → `target_branch`）解析，而非硬编码 `main`。未设置 `target_branch` 时默认 `main`。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.16 → 0.6.17**。**`@mstar-harness/cli` 保持 0.5.2**。

## [0.6.16] - 2026-06-25

### Harness（commands）

- **新增 `/iteration-drive` 命令**：添加调用 PM Autonomous Execute driver（`skills/pm/SKILL.md` § Autonomous Execute driver）的命令，将全部非 `Done` plans 推进至完成。命令首先检查三个前置条件门禁；若 Prepare 未完成，则引导用户使用 `/iteration-start`。否则执行完整的 implement → QC → QA → Done 逐 plan 循环，直到所有 plans 完成，最后可选从集成分支向 `main` 提交 PR。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.15 → 0.6.16**。**`@mstar-harness/cli` 保持 0.5.1**。

## [0.6.15] - 2026-06-24

### Harness（commands）

- **新增 `iteration-start` 命令**：添加可复用的命令（`/iteration-start`）用于启动新一轮 harness 迭代。命令引导 PM 完成六个检查站步骤：调研（结构化 harness 目录 + 非结构化 glob 搜索 `roadmap*.md`、`deferred*.md`、`features*.md` 等）、探索产品完备性候选方向、使用 `grill-me` 锁定方向、编写迭代 compass 与 plans、运行审查链（`@product-manager` → `@architect` → `@writing-specialist` → PM 锁定）、从 `main` 创建迭代集成分支。同时注册到 Cursor（`commands/` 自动发现）和 OpenCode（通过插件代码捆绑 `harness-commands/`）。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.14 → 0.6.15**。**`@mstar-harness/cli` 保持 0.5.1**。

## [0.6.14] - 2026-06-24

### Harness（skills / design-md）

- **新增 `mstar-design-md` 技能**：用于创建、审计和维护项目级 `DESIGN.md` 设计系统规范的专用技能。三级完整性检查清单（MVP/标准/生产）渐进定义了 agent 从设计系统生成一致 UI 所需的内容，避免猜测 token。包含 Vercel Geist 作为带注释参考范本、light/dark 双主题支持（`DESIGN.md` + `DESIGN.dark.md`，相同 token 名、不同值）以及内置 `LEVEL*_PLACEHOLDER` 标记用于迭代成熟度升级。技能包含完整 references（`design-md-spec.md` 规范、`completeness-checklist.md`、`vercel-example.md`）和 templates（`DESIGN.md.template`、`DESIGN.dark.md.template`）。
- **Phase gate：DESIGN.md 检查**：PM Prepare 快速判定新增"若 plan 涉及 UI 工作，DESIGN.md 是否存在且满足声明的 completeness level"。
- **角色集成**：`mstar-design-md` 在所有相关角色依赖中注册 —— architect 为主创建者，product-manager 提供设计意图/需求，frontend-dev 和 fullstack-dev 为消费方（实现 styled UI 前读取 token），qc-specialist 为验证方（检查 UI 与 DESIGN.md 对齐），qa-engineer 验证视觉输出。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.13 → 0.6.14**。**`@mstar-harness/cli` 保持 0.5.1**。

## [0.6.13] - 2026-06-20

### Harness（agents）

- **移除 `model: inherit`**：清除全部 13 个 `agents/*.md` 文件中的 `model: inherit` 行。这些 agent 通过插件 manifest 继承默认模型，无需逐个显式覆盖，减少 frontmatter 噪音并避免与模型固定混淆。（Cursor frontmatter 清理。）

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.12 → 0.6.13**。**`@mstar-harness/cli` 保持 0.5.1**。

## [0.6.12] - 2026-06-20

### Harness（skills / dispatch gates）

- **Assignment 反模式头部**：每个 PM Assignment 开头新增 `**You are a leaf executor. You MUST NOT:**` 块，针对该分配的角色+上下文列出最易发生的派发违规。PM 在通用底线（禁止递归派发、禁止将路由叙事当 invoke、工具可用≠授权）之上追加具体反模式。`Orchestration Guard` 节引用此新顶部块。（`mstar-roles/references/project-manager/dispatch-and-assignment.md`）
- **Leaf executor 自检清单**：更新为要求每次收到 Assignment 时首先阅读 `**You are a leaf executor. You MUST NOT:**` 块。（`mstar-dispatch-gates/references/leaf-executor-checklist.md`）
- **派发门禁**：在反递归红线节追加了对新 Assignment 级反模式块的引用。（`mstar-dispatch-gates/SKILL.md`）

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.11 → 0.6.12**。**`@mstar-harness/cli` 保持 0.5.1**。

## [0.6.11] - 2026-06-16

### Cursor 插件 / agents

- **Subagent 注册**：全部 `agents/*.md` frontmatter 改为 Cursor 优先（`name`、`description`、`model: inherit` 置于 OpenCode `mode`/`tools`/`permission` 之前），使插件 manifest 中的 `agents/` 可被 Task 识别，**无需**额外安装到 `~/.cursor/agents/`。
- **CLI Cursor 安装路径**：global/project 插件软链统一为 `morning-star-harness`（与 `.cursor-plugin/plugin.json` 的 `name` 一致）。
- **CLI doctor**：校验 plugin agent 文件存在且使用 Cursor 优先 frontmatter。
- **文档**：更新 README（中英）、CLI 指南、插件 README、LOCAL-VALIDATION subagent 冒烟测试及 `mstar-host` Cursor 参考。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.10 → 0.6.11**。
- `@mstar-harness/cli`：**0.5.0 → 0.5.1**。

## [0.6.10] - 2026-06-11

### Harness（skills / agents）

- **Profile B Done 压缩（`plans-done.json`）**：权威 schema 收紧为**仅** `{ "plans": [<plan-id>, ...] }`，不再使用富字段目录对象（`title`、`done_at`、`plan_file`、`archived_record` 等）。单条详情以 `archived/plans/<plan-id>.json`（单个 `plans[]` 行快照）为准。SSOT：`mstar-plan-artifacts/references/done-compaction.md`。
- **模板与初始化**：新增 `templates/plans-done.empty.json`；在 `mstar-plan-conventions` harness bootstrap 与 PM `plan-management.md` 中补充 Profile B 初始化说明。
- **Profile B 约束**：禁止并行索引（`_index.json`、对象数组目录）；旧版 `plans-done.json` 须整文件改写为 id 列表。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.9 → 0.6.10**。**`@mstar-harness/cli` 保持 0.5.0**。

## [0.6.9] - 2026-06-09

### Harness（skills / agents）

- **`pm`（PM 编排入口）**：从仅 Cursor/Codex `/pm` 扩展为跨宿主通用入口 — **Cursor/Codex** 以 `/pm` 启动 `project-manager` 并驱动 Execute 自动化；**OpenCode** 在当前 agent 非 PM 时切换为 PM 编排身份。
- **Autonomous Execute driver**：Pre-implement **GO** 后读取 `{HARNESS_DIR}/status.json` 待办，检出 iteration **`spec_integration_branch`**，按 plan 执行 **`create <plan-feature> from integration` → implement → QC/QA → merge 回 integration**，直至全部 plan `Done`；每波工作前设置宿主 todos（Cursor `TodoWrite`、Codex `update_plan`、OpenCode UI），避免会话目标漂移。
- **`mstar-roles`（PM 壳）**：交叉引用更新，指向 `pm` skill 新章节（宿主入口、Execute driver、dispatch-first）。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.8 → 0.6.9**。**`@mstar-harness/cli` 保持 0.5.0**。

## [0.6.8] - 2026-06-04

### Harness（skills / agents）

- **QC 修复后复验（默认）**：dev 修完 blocking 项后，PM **只派**提出该问题的 QC 席（**targeted re-review**），不再默认无脑重派三审。各 QC **原位更新**同一份报告（`## Revalidation`）；PM 原位更新 `qc-consolidated.md`。仅当 Assignment 写明 **`QC re-review: full tri-review`** 时才复跑三审并使用 `qcN-rev2.md` 新文件名。
- **QC 报告命名**：`{PLAN_DIR}/reports/<plan-id>/` 下使用 `qc1.md`、`qc2.md`、`qc3.md`、`qc-consolidated.md`（文件名**不再**带 `<plan-id>` 前缀；`plan_id` 在 frontmatter 与目录中体现）。SSOT：`mstar-plan-artifacts/references/plan-files-and-reports.md`。
- **派发**：`mstar-dispatch-gates` 与 `mstar-host` 并行派发支持 targeted 复验 **N=1–3** 同条消息；首轮三审仍为 **N=3**。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.7 → 0.6.8**。**`@mstar-harness/cli` 保持 0.5.0**。

## [0.6.7] - 2026-06-03

### Harness（skills / agents）

- 新增 Codex Plan / Goal Mode bridge reference，明确 `/plan`、`update_plan`、`/goal`、goal progress 与 thread summary 不能替代 `.mstar/` SSOT 或 Morning Star Done 权限。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.6 → 0.6.7**。**`@mstar-harness/cli` 保持 0.5.0**。

## [0.6.6] - 2026-06-03

### Harness（skills / agents）

- 新增 `codex/agents/` 下的 Codex custom-agent 源文件，使可派发的 Morning Star 角色可安装到 Codex 的 `agents/*.toml` 子代理配置面；`project-manager` 仍通过 `/pm` 进入。
- 将项目 `{HARNESS_DIR}` 主推荐默认值改为 `.mstar/`，同时继续识别 `.agents/`、`.plans/`、`plans/` 等 legacy 布局。

### CLI

- Cursor 与 Codex 安装流程改为维护共享本地仓库 `~/.mstar/harness`，再创建宿主侧软链接；不再默认使用 Cursor project submodule 或 Codex URL-source marketplace 条目。
- `init` 会将 `codex/agents/*.toml` 链接到全局或项目 Codex agents 目录，`doctor` 同步校验这些链接。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.5 → 0.6.6**。
- `@mstar-harness/cli`：**0.4.0 → 0.5.0**。

## [0.6.5] - 2026-06-03

### Harness（skills / agents）

- **Durable Roadmap Gate**：强化 `mstar-harness-core`、`mstar-phase-gates`、PM 门禁、Cursor Plan 模式桥接，以及产品/架构模板；凡分批、部分交付或临时 workaround，都必须在 implement GO / Done 前写清目标状态与 roadmap。
- **编码行为**：将 `Simplicity First` 明确定义为“最小耐久切片”，不是临时补丁；暂缓项必须进入 plan/status 工件，不能只写在对话里。
- **Cursor routing-eval**：路由评估升至 v8，新增 `durable-roadmap-required-for-staged-work`，防止“先做一半，后续 plan 再说”的失败模式。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.4 → 0.6.5**。**`@mstar-harness/cli` 保持 0.4.0**。

## [0.6.4] - 2026-06-03

### Cursor Plan 模式 × Harness

- **Build resume contract**：Cursor Build 视为 plan resume，而不是 `/pm` replay。Morning Star plan 必须重新加载 harness 上下文，恢复 PM 编排，并通过 dispatch 执行实现，禁止父 Build 会话直接改产品代码。
- **Cursor routing-eval**：新增 `cursor-plan-build-resume`，防止在 SSOT plan 注册、PM Assignment 与 host Task dispatch 之前由父会话直接实现。
- **Cursor 插件 manifest**：`.cursor-plugin/plugin.json` 注册 `agents/`，与插件文档和本地校验清单对齐。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.3 → 0.6.4**。**`@mstar-harness/cli` 保持 0.4.0**。

## [0.6.3] - 2026-06-03

### Harness（skills / agents）

- **`pm`（`/pm`）**：精简入口（约 60 行），以 **`/pm`-only rules** 为 SSOT — **dispatch-first**（implement 须 Assignment + invoke，禁止父代理写产品代码、禁止以会话上下文跳过 Task）、**Autonomous Execute push** 定义为派发循环（单迭代可多 plan）、**branch truth**（禁止 plan/`status.json` 与 cwd 静默不一致）。细则指向 `mstar-dispatch-gates`、`mstar-host` 与 `project-manager` 引用。
- **`mstar-roles`（PM 壳）**：`/pm` 会话改为指向 `skills/pm` § `/pm`-only rules`，避免重复长文。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.2 → 0.6.3**。**`@mstar-harness/cli` 保持 0.4.0**。

## [0.6.2] - 2026-06-02

### Harness（skills / agents）

- **`pm`（`/pm`）**：新增 **Autonomous Execute push** — Execute 阶段启动后（`plan` 锁定、Pre-implement **GO**），按**当前迭代**连续推进全部待办（可跨**多个** `plan_id`），直至 implement → InReview → Done 收尾；不向用户追问基础性 yes/no，按 PM 推荐默认执行；流程与门禁以 **`mstar-*`** 技能为准（仅真冲突或 plan/spec 未覆盖的不可逆范围取舍时 **Blocked** / 升级用户）。
- **`mstar-roles`（PM 壳）**：补充指向 `skills/pm` § Autonomous Execute 的说明，供 `/pm` 会话对齐。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.1 → 0.6.2**。**`@mstar-harness/cli` 保持 0.4.0**。

## [0.6.1] - 2026-06-01

### Harness（skills / agents）

- **`mstar-plan-artifacts`**：新增只读 `scripts/tech-debt-rollup.sh`（jq），从 open `residual_findings` 计算 `metadata.tech_debt_summary` 并输出 PASS/DRIFT；在 `references/status-and-residuals.md`（英文）中作为 canonical 汇总路径。
- **`mstar-roles`（PM）**：当存在 **>=2 个独立** 后端/全栈任务单元时，默认在 `fullstack-dev` 与 `fullstack-dev-2` 间并行双轨或串行轮换；合并到单一 dev id 须 `single_stream_justified` 与书面 override。
- **Cursor routing-eval**：新增 `sequential-backend-batches-rotation`；收紧 `two-parallel-backend-modules` 对无 justification 单 dev 的 hard_fail。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.6.0 → 0.6.1**。**`@mstar-harness/cli` 保持 0.4.0**。

## [0.6.0] - 2026-05-30

### 统一宿主 skill

- **破坏性变更**：将 `mstar-host-opencode` 与 `mstar-host-cursor` 合并为 **`mstar-host`**（`skills/mstar-host/`，自动识别宿主 + `references/opencode.md`、`cursor.md`、`codex.md`、`parallel-dispatch.md`、`cursor-plan-mode-bridge.md`）。
- 新增 `references/codex.md`，覆盖 Codex 插件 skills、clarify 行为、沙箱文件/命令、工具发现，以及没有真实 multi-agent invoke 工具时的派发边界。
- 删除 `skills-cursor/` 与 `packages/opencode/skills/`；OpenCode 仅注册 `harness-skills/`；Cursor 插件仅挂载 `./skills/`。
- 同步角色/专题引用与 Plan 规则路径。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.5.1 → 0.6.0**。**`@mstar-harness/cli` 保持 0.4.0**。

## [0.5.1] - 2026-05-29

### Cursor Plan 模式 × Harness（Cursor 插件）

- **双写桥接**：CreatePlan 须同步落盘至 `{HARNESS_DIR}` / `{PLAN_DIR}` SSOT（`.agents/plans/`、`status.json`）；固定前缀 todo：`harness-init`、`spec-register`、`mirror-plan`；implement todo 完成前须 per–task-ID commit。详见 `skills-cursor/mstar-host/references/cursor-plan-mode-bridge.md`，及 `mstar-host-cursor`、`pm`、`mstar-harness-core` 更新。
- **Rules**：新增 `rules/mstar-cursor-plan-mode.mdc`（`alwaysApply`）；`.cursor-plugin/plugin.json` 注册 `"rules": ["rules/"]`，确保插件 rules（含 `mstar-entry`）可被加载。
- **维护者**：发版前自检清单迁至 `.cursor/LOCAL-VALIDATION.md`（自 `.cursor-plugin/` 移除）。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.5.0 → 0.5.1**。**`@mstar-harness/cli` 保持 0.4.0**。

## [0.5.0] - 2026-05-26

### Codex 集成

- 将已过时的仓库内 `.codex/marketplace.json` 路径替换为当前支持的个人 marketplace：`~/.agents/plugins/marketplace.json`，并使用指向本仓库的 `"source": "url"` 条目。
- `@mstar-harness/cli` 增加 Codex 支持：`init --target codex` 写入个人 marketplace 条目，`doctor --target codex` 校验该配置。
- 更新英文 / 中文安装文档，覆盖 Codex CLI 安装与手工 personal marketplace 配置。

### Harness（skills / agents）

- 修复 `/pm` skill frontmatter，使 Codex 插件可从仓库根目录通过校验。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.4.1 -> 0.5.0**。
- `@mstar-harness/cli`：**0.3.1 -> 0.4.0**。

## [0.4.1] - 2026-05-19

### Harness（skills / agents）

- **`mstar-plan-artifacts`**：将 `templates/`（`status.empty.json`、`notes.empty.json`）从 `mstar-plan-conventions` 迁入，与 `status.json` / residual SSOT 同 skill；`mstar-plan-conventions` 仍负责路径发现与初始化步骤，模板路径指向 `mstar-plan-artifacts/templates/`。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.4.0 → 0.4.1**。**`@mstar-harness/cli` 保持 0.3.1**。

## [0.4.0] - 2026-05-19

### Harness（skills / agents）

- **专题 skill 拆分**（按需加载）：新增 `mstar-phase-gates`、`mstar-dispatch-gates`、`mstar-branch-worktree`、`mstar-plan-artifacts`（含 `status.json` / residual SSOT，不再单独 `mstar-status-residuals`）；瘦身 `mstar-harness-core` 与 `mstar-plan-conventions`；`mstar-phase-gates` / `mstar-branch-worktree` 规则内联于 `SKILL.md`。
- **角色**（`mstar-roles`）：各 `references/<role>.md` 增加 **Required Skill Dependencies**；hub 矩阵在 `mstar-roles` SKILL.md；PM 子文档 severity SSOT 指向 `mstar-plan-artifacts`。
- **宿主**（`mstar-host-cursor`、`mstar-host-opencode`）：加载顺序与 QC/worktree 引用对齐专题 skill。
- **计划目录**（`mstar-plan-conventions`）：正式约定 `{ITERATION_DIR}` 与 `{KNOWLEDGE_DIR}`；`docs/` 与 harness 子树边界；`status.json` 可选 `iteration_compass` / `iteration_refs`。
- **Prepare · clarify**（主文 **`mstar-phase-gates` SKILL.md**）：`clarify` 核心纪律 — 共享理解、设计决策树逐枝、先探索、每问推荐答案、收口摘要。

### 文档

- **README.md** / **README_CN.md**：扩展核心 skill 表；说明 `.harness/` 为 gitignore 的维护工作区（spec/plan，非发布用 skill 树）。
- **AGENTS.md**：`.harness/` 维护约定；专题 skill 路由表。

### 版本对齐

- monorepo 根、`@mstar-harness/opencode`、Cursor / Codex 插件 manifest：**0.3.2 → 0.4.0**。**`@mstar-harness/cli` 保持 0.3.1**。

## [0.3.1] - 2026-05-15

### Harness（skills / agents）

- **Plan / Git 对齐**（`mstar-plan-conventions`、`mstar-harness-core`）：多 Plan 共用一条 **Spec**（`primary_spec`）时，约定 **Spec 集成分支** 与各 **Plan 实现分支**；各 Plan 完成后将变更 **merge 回 Spec 集成分支**；再合入 `main` / 默认保护分支时 **必须走 PR**（或等价受控合入；`Branch policy` 窄例外不变）。补充 `spec_integration_branch`、澄清 `merge_target`（`references/status-and-residuals.md`），在 `references/plan-files-and-reports.md` 中衔接 worktree/QC 叙述，并在 `references/branch-and-worktree.md` 增加交叉引用。

### 版本对齐

- npm workspace（`morning-star`、`@mstar-harness/cli`、`@mstar-harness/opencode`）与 Cursor / Codex 插件 manifest：**0.3.0 → 0.3.1**。

## [0.3.0] - 2026-05-14

### Harness（skills / agents）

- **PM 角色**：将 `project-manager` 细则拆到 `skills/mstar-roles/references/project-manager/*.md`，壳文件保持精简编排入口。
- **角色正文**：`mstar-roles` 角色 reference 与总线英文化；宿主适配器用技能名（`mstar-host-opencode`、`mstar-host-cursor`）引用，避免在角色文中写包内路径。
- **AGENTS.md**：宿主适配器说明改为技能名 + 仓库内源路径（Cursor：`skills-cursor/mstar-host`）。
- **PM 路由**：阶段切换前短 pre-flight；OpenCode 上 **前提回合 vs 派发回合** 与防「只粘贴 Assignment、无 invoke」说明写入 `mstar-harness-opencode`。
- **OpenViking（可选）**：新增 `mstar-harness-core/references/openviking-memory-plugin.md`，仅在存在 **`memsearch`** 工具时适用；在 `mstar-harness-core` SKILL 中设入口。
- **加载契约**：明确 `mstar-coding-behavior` 面向实现/审查/QA/运维等承接方，**不要求**纯编排的 `project-manager` 必读。

### 文档

- 从 `README.md` / `README_CN.md` 中删减已被当前流程替代的 plan 引导模板段落。

### 版本对齐

- npm workspace（`morning-star`、`@mstar-harness/cli`、`@mstar-harness/opencode`）**0.2.0 → 0.3.0**。
- Cursor / Codex 插件 manifest **0.1.0 → 0.3.0**，与 monorepo 发布线一致。

## [0.2.0] - 此前

`@mstar-harness/cli` 的 0.2.0 说明见 [packages/cli/CHANGELOG.md](packages/cli/CHANGELOG.md)。OpenCode 打包、`skills/` + `agents/` 随 postinstall 同步等与 0.2.0 同期变更见根目录英文 CHANGELOG 中 0.2.0 一节。
