---
category: Removed
packages: cli
---

- **Uncalled dashboard path helper.** Removed `projectOverviewPath` from the dashboard projects data module; it had no caller, and the project screen keeps building the project-scoped overview URL through `readOverview`.

<!-- CN -->
- **移除未调用的 dashboard 路径辅助。**从 dashboard projects 数据模块移除 `projectOverviewPath`；该函数没有调用者，项目页面仍通过 `readOverview` 构造项目级 overview URL。
