---
category: Added
packages: root
---

- **Criterion and task trace in the plan template**: the plan template now carries a `## Acceptance Criteria` table with the six columns `ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition` and one synthetic row, plus a `Satisfies:` slot in every task block, so a plan states which confirmed contract revision and goal item each criterion serves and which criteria each task satisfies.
- The plan quality bar and the Prepare gate document the same trace: every criterion repeats the plan's contract revision, names at least one enumerated goal item and exactly one evidence type (`test`, `trace`, `screenshot/video`, `manual checklist`); an untraced criterion, an uncovered goal item, an invalid evidence type or a task without `Satisfies` refuses lock.
- Every shared plan renderer (engine, CLI, dsh, omp test support) emits the traced table and goal item by default, so registration and admission suites exercise the real shape.

<!-- CN -->
- **plan 模板中的 criterion 与任务溯源**：plan 模板新增六列 `## Acceptance Criteria` 表格（`ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition`）及一条合成示例行，并在每个 task 块中加入 `Satisfies:` 槽位；plan 因此写明每条 criterion 对应的已确认契约 revision、goal item，以及每个 task 满足哪些 criterion。
- plan quality bar 与 Prepare 门禁同步记录该溯源：每条 criterion 重复 plan 的契约 revision、至少关联一个已枚举的 goal item 且只声明一个 evidence type（`test`、`trace`、`screenshot/video`、`manual checklist`）；未溯源的 criterion、无 criterion 覆盖的 goal item、非法 evidence type 或缺少 `Satisfies` 的 task 均拒绝锁 plan。
- 各共享 plan renderer（engine、CLI、dsh、omp 测试支持）默认产出带溯源的表格与 goal item，使注册与准入测试覆盖真实形态。
