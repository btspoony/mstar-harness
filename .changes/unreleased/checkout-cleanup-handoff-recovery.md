---
category: Fixed
packages: commands
---

- **Superseded checkout releases no longer block cleanup.** `mstar worktree cleanup` now reads only a path's current operation-record cohort — every active record, or the latest released records — so an earlier workflow that released the same checkout before a later handoff no longer refuses it as changed or claims it as a foreign owner. Superseded releases are named in the plan notes.

<!-- CN -->
- **已被接替的检出释放不再阻塞清理。** `mstar worktree cleanup` 现在只读取路径当前的 operation 记录组——全部 active 记录，或最新一批已释放记录；因此更早的工作流在后续接手前释放同一检出后，不会再把它判定为 changed 或作为外部 owner 认领。被接替的释放记录会在计划备注中说明。
