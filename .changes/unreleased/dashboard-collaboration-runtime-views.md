---
category: Changed
packages: root, engine, commands
---

- **Dashboard reads split by authority.** `overview` is now a collaboration-only aggregate: the project list with each project's open-issue count, residual counts scoped to the resolved project, that project's milestones and the dated issue flow. An unavailable execution store, projection or document corpus can no longer empty or break the page, and the retired `workflows` member is gone rather than kept as an alias.
- **New `runtime` view and its `/api/runtime` route.** A paged, display-only read of the current execution graph: workflow identity, lifecycle header, branch anchors and plan rows, plus the terminal rows the active registry no longer lists. It is served inside the read transaction the handle already owns, requires an ACTIVE execution authority (a missing store, an execution schema below the domain floor and a staged authority each refuse by name), publishes no mutation token, session or lease, and accepts only `limit`/`offset`.
- **Projection observation follows the request.** The `projection` block is read only when the view declared it needs projected rows; a collaboration or runtime read reports `observed: false` instead of a projection health verdict it never took.
- **Runtime shows a plan's recorded progress.** A plan row's `progress` now reports the summary its last progress update wrote, so a plan that is being worked on no longer reads as "records no progress"; the summary is the only member of the coordination block the published DTO takes.
- **One scope per page in the dashboard shell.** A project-scoped Overview narrows its project member, so the page never lists a project its own counts do not answer for. The footer keeps the facts of the read that produced them — keyed by the full scoped address, so switching Overview between all projects and one project no longer clears them — a severity count opens that scope's issues, switching the project selector drops the Issues page index instead of opening an empty page, and Runtime discloses its terminal rows even when no workflow is active.

<!-- CN -->
- **仪表盘读取按权威拆分。** `overview` 现在是纯协作聚合：项目列表及每个项目的未决问题数、按解析出的项目限定的遗留问题计数、该项目里程碑与按日问题流。执行存储、投影或文档语料不可用不再使该页面变空或报错；旧的 `workflows` 成员直接删除，不留别名。
- **新增 `runtime` 视图及 `/api/runtime` 路由。** 对当前执行图做分页、只读展示：工作流标识、生命周期头部、分支锚点与计划行，以及活动注册表不再列出的终态行。它在句柄已持有的读事务内提供，要求 ACTIVE 执行权威（存储缺失、执行 schema 低于域下限、staged 权威都按名拒绝），不发布 mutation token、会话或租约，仅接受 `limit`/`offset`。
- **投影观测跟随请求。** 只有视图声明需要投影行时才读取 `projection` 块；协作或 runtime 读取报告 `observed: false`，而不是给出一次它从未进行的投影健康判定。
- **Runtime 显示计划记录的进度。** 计划行的 `progress` 现在报告最近一次进度更新写入的摘要，正在推进的计划不再显示为「未记录进度」；摘要也是已发布 DTO 从协调块中取用的唯一成员。
- **仪表盘外壳每页只有一个作用域。** 限定项目的 `overview` 会收窄其项目成员，页面不再列出自身计数无法回答的项目。页脚只保留产生它的那次读的事实：按完整作用域地址索引，因此在「全部项目」与某个项目之间切换不再清空；严重度计数打开该作用域的问题列表；切换项目选择器会丢弃问题页索引，而不是打开一个空页；`runtime` 即使没有活动工作流也会披露其终态行。
