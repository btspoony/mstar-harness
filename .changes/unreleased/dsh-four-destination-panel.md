---
category: Changed
packages: dsh
---

- **The sidebar panel now renders the four dashboard destinations.** Overview, Issues, Projects and Runtime read the engine's dashboard views directly through the plugin's own transport, with Workflows and Iterations as the two browsers nested under Runtime instead of primary entries — the same shape the CLI host shows (`packages/cli/web/route.ts`).
- **A collaboration observation answers each destination once.** An incomplete observation downgrades Overview's collaboration members and Focus's project panels together, refuses the lists whose rows require collaboration (Issues, its issue detail, the iteration detail, the assign picker) with the authority's own named cause, and discloses the Workflows catalog gap above the rows and the record it opens, so an optional join column never reads as "nothing to link".
- **The Runtime sub-nav stays on screen while a record is open**, so switching to the other browser or back to the graph no longer requires pressing Back.
- **The session digest gates Focus alone.** A missing, failed or unbound digest no longer takes Overview, Issues, Projects or Runtime down with it: they read the store themselves.

<!-- CN -->
- **侧栏面板现在渲染仪表盘的四个目的地。** 总览、问题、项目与运行时通过插件自有的传输直接读取引擎的仪表盘视图，工作流与迭代作为「运行时」下的两个浏览页，而非一级入口——与 CLI 宿主一致（`packages/cli/web/route.ts`）。
- **同一份协作观测对每个目的地只给出一个答案。** 观测不完整时，总览的协作成员与 Focus 的项目面板一同降级；对行需要协作的列表（问题页、问题详情、迭代详情、指派选择器）以权威方给出的具名原因拒绝；工作流目录缺口在列表行与其打开的记录上方披露，使可选的关联列不会被读成「没有可关联项」。
- **打开记录时「运行时」子导航仍在屏上**，因此切换到另一个浏览页或返回执行图不再需要按返回键。
- **会话摘要只约束 Focus。** 摘要缺失、失败或未绑定不再连带总览、问题、项目与运行时：它们自行读取存储。

