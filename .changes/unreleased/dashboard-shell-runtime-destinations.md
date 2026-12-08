---
category: Changed
packages: cli
---

- **The dashboard's four primary destinations are Overview, Issues, Projects and Runtime.** Workflows and Iterations are now the two browsers nested under Runtime (`#runtime/workflows`, `#runtime/iterations`), the execution graph's drilldowns; a workflow or iteration detail returns to the page that opened it — the graph, one of its browsers, or any page that is not itself a record (a filtered issue list, for example) — never to another record, and falls back to the browser that lists its kind when nothing recorded an origin.
- **The retired top-level `#workflows` / `#iterations` hashes are removed, not aliased.** Like every retired destination they are unrecognised input and land on Overview, so a record has one address and one way back.
- **Every destination reads only what it displays.** The shell no longer fetches the aggregated page on every navigation or a second time for "the first project": the Overview reads once on its own mount, the footer states the counts and revision of the page it is under, and the Issues dated-history trend reads `/api/issue-flow` for its own scope instead of a whole five-member aggregate.

<!-- CN -->
- **仪表盘的四个主目的地为总览、问题、项目与运行时。** 工作流与迭代改为「运行时」下的两个浏览页（`#runtime/workflows`、`#runtime/iterations`），即执行图的下钻；工作流或迭代详情返回打开它的那个页面——执行图、其中一个浏览页，或任何本身不是记录的页面（例如带筛选的问题列表）——绝不返回另一条记录；若未记录来源，则退回列出该类记录的浏览页。
- **下线的顶层 `#workflows` / `#iterations` 哈希被移除而非别名。** 与所有已下线目的地一致，它们属于无法识别的输入并落到总览，使一条记录只有一个地址、一条返回路径。
- **每个目的地只读取它展示的内容。** 外壳不再在每次导航时抓取聚合页、也不再为「第一个项目」二次抓取：总览只在自身挂载时读取一次，页脚陈述其所在页面自身的计数与修订，问题页的按日历史趋势按自身范围读取 `/api/issue-flow`，而非整个五成员聚合。
