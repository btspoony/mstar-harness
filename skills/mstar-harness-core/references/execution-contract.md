# Core execution contract

This reference is part of `mstar-harness-core`. Load only the section required by the current action; the startup kernel keeps the authority summary and topic index.

## Standalone harness

- **`mstar-*` skill 体系**在本仓库内自洽运行：正文与 load order **不得**依赖仓库外的 skills、CLI、或 MCP 服务。
- **Entry**（如 `pm-iteration` skill）可引用本仓库 bundled、**非 `mstar-*`** 的辅助资产（例如 `skills/grill-me/`）；该引用**仅**存在于 entry/skill 层，**不**进入 `mstar-*` 专题索引或 load matrix。
- 框架/SDK/API 问题：先读项目文档、规格与源码；仍不确定时再澄清。不将第三方文档工具写入 `mstar-*` 必读路径。

## Execution state

执行态是文件原生 run：`{RUNS_DIR}/<run-id>/ledger.json` 与 `ledger.md` 记录任务、证据、checkpoint 与结果，`merge.lock` 串行化交付合并；`{HARNESS_DIR}/planboard.md` 只保存短期指针。用 `mstar run init|track|status|land|archive --run <id>` 管理生命周期，用 `mstar planboard show|add|done|prune` 管理速记板；不得直接改写 ledger。
持久知识归 Git documents；Issues/Milestones 与 issue-sync 归 `collaboration.db`。归档前确认证据与协作品项已落到相应权威载体；`mstar run archive` 只收口文件原生 run。`status snapshot` 是只读摘要，不是第二执行权威。

**`store.db` 执行态已彻底退役**；没有执行表、CAS/session/2PC/lease，也没有兼容写入路线。字段与恢复语义以存活 CLI 和 `mstar-artifacts` 为准。

## Routing and long-task discipline

Task category、`@explore` 边界、可追踪清单与 Tracked Follow-up Gate → **`references/routing-and-long-task.md`**。只在路由、派发或长期范围决策时读取。
## Version alignment

- 全局 CLI 与已安装的宿主插件**独立升级**；版本漂移是已知故障源。
- 检查：`mstar doctor --target <host>`（各宿主 target 名 = `mstar-host` 检测表中该宿主的 id；已实现的宿主以 `mstar-host` 与 CLI `--help` 为准）。
- **CLI 较新** → 提示用户将宿主插件更新到同版；**插件较新** → 已发布时用 `npm i -g @mstar-harness/cli@<installed>` 安装与插件同版的 CLI；未发布时用同一源码树构建的 CLI，或将两者都换到同一已发布版本。
- 触发纪律：harness 行为异常/疑似过期、已知新版本发布后、或用户要求时运行——**不是**每个会话都跑。

## Verification boundaries

全部角色的范围、验证授权、摩擦预算与完成边界 → **`references/verification-boundaries.md`**；run outcome、limit 与 checkpoint 恢复 → **`references/run-outcome.md`**。执行实现、审查或验收前读取；只在启动、恢复或解释受限运行时读取 run outcome。

## Engineering invariants

Global engineering invariants apply to all harness roles; implementation practice → **`mstar-coding-behavior`** for implementer roles (`fullstack-dev*`, `frontend-dev`, `ops-engineer`), and its review-side sections (§ Requirement-first simplicity, § Surgical diagnosis and review, the § Evidence keep/delete rule, comment necessity, `mstar-coding-behavior/references/evidence-selection.md`, `mstar-coding-behavior/references/test-reliability.md`) for the review and audit seats that judge it (`code-reviewer` — the audit executor, and any permitted unified `pr`-variant review seats); a Stage 1 `pr`-variant **collect** seat returns leads and produces no findings table, so it is not one of them.

- Do not preserve backward compatibility for internal/unreleased code, shims, or retired CLI/engine contracts; delete obsolete paths instead of adding compatibility layers, fallbacks, or migrations. For already-persisted user data and historical session logs, preserve backward read compatibility by default unless explicitly retired.
- Choose the simplest implementation that fully meets the current requirements. Avoid speculative abstractions, configuration, and indirection.
- Grow the system in layers. Start from the smallest version that works end to end, and add each new capability on top of a product that already works. Never trade a working product for unfinished complexity.
- Keep components modular and concerns clearly separated.
- Prefer established, well-maintained libraries when they reduce overall complexity and improve reliability. Do not reimplement common functionality without a clear reason.
- Lean on the dependencies already in the project before writing your own implementation or adding packages. Do not assume a library lacks a capability without checking its documentation and types.
- Make architectural decisions for the long term. Do not accept a stopgap that only works for now and is meant to be replaced later.

## Information priority

1. 当轮用户显式指令
2. 项目 `AGENTS.md` / `CLAUDE.md`
3. 当轮相关 knowledge 文档（直接读 `{KNOWLEDGE_DIR}` 下的 Git 文件；title / document kind / lifecycle 取自路径与 frontmatter；`{KNOWLEDGE_DIR}/README.md` 若存在仅为散文导览，无登记行义务）
4. `mstar-*` skills（本 skill + 专题）
5. `mstar-roles` 角色正文

冲突且用户未覆盖 → **暂停升级人工**。Knowledge **永不**高于用户 / `AGENTS.md`。

## Loading conventions

加载顺序只由 **`references/entry-contract.md`** 的 `### Boot chain` 定义；各角色的追加读物由 **`mstar-roles`** § Load Order 的 preset 菜单拥有。本 skill 只保留三条执行约定：

- **Entry 解析**：Mode / View / Boot 由 entry contract 决定，任何 skill 正文都不复述这条链。
- **专题 skill**：生命周期专题声明 core-first 加自身前置；Layer 3 纯领域方法按需独立加载，从不重述全局链。
- **主题按需**：每任务 **1–3** 个专题 skill，从专题索引取；宿主只适配调用方式。
