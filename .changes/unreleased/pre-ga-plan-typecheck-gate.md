---
category: Changed
packages: root
---

- **Plans that touch package code typecheck affected packages on the integrated branch before plan QC:** `execute-gates`, the plan quality bar, the plan template and the SDD after-all-tasks step now require running the affected packages' own `typecheck`/`typecheck:src` scripts (else, with generated prerequisites in place, `bunx tsc --noEmit` in each package; a package build counts only where it runs `tsc` after prerequisites) and recording the exact command and result in the plan or task report, scoped to package code changes and never a full-repository suite.
- Updated `mstar-phase-gates`, `mstar-artifacts` and `mstar-sdd` guidance; no package scripts changed.

<!-- CN -->
- **改动 package 代码的 plan 须在 plan QC 前于集成分支完成受影响包的类型检查：** `execute-gates`、plan 质量标准、plan 模板与 SDD after-all-tasks 步骤现要求运行受影响包自带的 `typecheck`/`typecheck:src` 脚本（无则先备好生成的前置产物再在各受影响包内运行 `bunx tsc --noEmit`；仅在前置产物之后实际调用 `tsc` 的 package build 等效），并在 plan 或 task report 记录精确命令与结果；范围仅限 package 代码改动，不要求全仓测试套件。
- 更新 `mstar-phase-gates`、`mstar-artifacts` 与 `mstar-sdd` 指引；未改动 package 脚本。
