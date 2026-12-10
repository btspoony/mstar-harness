# Routing and long-task discipline

Load this section only for route selection, dispatch, long-horizon scope decisions, or Durable Roadmap Gate checks. This section owns the task taxonomy, Prepare/registration hard rule, Explore boundary and Durable Roadmap Gate; role allocation → **`mstar-roles/references/project-manager/routing-and-dev-allocation.md`**.

## Task category

PM 在 Assignment 写 **`Task category`**（主类 + 可选 `secondary`）。分类为 `visual`、`deep`、`quick`、`logic`、`ops`、`docs`、`audit`；各类的倾向角色与路由冲突优先级以 **`mstar-roles/references/project-manager/routing-and-dev-allocation.md`** 为准，本文件不复制角色映射。

**硬规则**：`quick` **从不**跳过 `specify → clarify → plan`；禁止把新 CLI/API/多模块/新测例标为 `quick`。已启用 `{HARNESS_DIR}` 时，首次 implement 前须有主 plan 路径 + workflow/plan 行登记（ACTIVE 在 store.db，经 `mstar workflow register` 等公共注册动词；无 store 则 plan 不登记——走对话追踪（no-plan mode），见 **`mstar-conventions`**）。workflow 注册本身是 authorized domain operation（经授权 producer 的引擎原语，不自创第二注册机制），语义 → 冻结契约 `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`。

## Explore boundary

- 已分派角色的 Assignment：**禁止**用 `@explore` 代替实现/测试/审查/文档交付。
- 允许短窄只读辅助；`glob`/`grep`/`read` 够用时不必 `@explore`。
- PM 分派前摸底：**推荐**；分派后承接方**勿**转包。

## Long-task discipline

可追踪清单（plan `tasks` 或 Todo）；偏离时 PM 拉回；完成前须可核对证据（实现方（`fullstack-dev*` / `frontend-dev` / `ops-engineer`）自检见 **`mstar-coding-behavior`**；门禁证据见 **`mstar-phase-gates`** / **`mstar-review-qc`**）。

**Durable Roadmap Gate**：凡声明“分批 / 后续 / next plan / later / temporary workaround”的非热修任务，必须在可追踪载体写清后续路线（批次、依赖、owner/触发条件、完成定义）。可接受载体：`{PLAN_DIR}` 主 plan、CreatePlan mirror、store.db issue、PM Task Board，或 `{HARNESS_DIR}/store.db` 的 milestone —— milestone ID + 关联 issue 的 acceptance/owner/dependency/trigger 证据（`mstar milestone` 家族写入与只读 rollup；规则唯一权威 → **`mstar-project-governance`「Milestone」**，本 skill 不复述）。只在对话或 Completion Report 里说“以后做”不算可追踪，不能进入 implement GO 或 Done。
