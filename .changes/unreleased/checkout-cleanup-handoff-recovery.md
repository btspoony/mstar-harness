---
category: Fixed
packages: commands, engine
---

- **Superseded checkout releases no longer block cleanup.** `mstar worktree cleanup` now reads only a path's current operation-record cohort — every active record, or the latest released records — so an earlier workflow that released the same checkout before a later handoff no longer refuses it as changed or claims it as a foreign owner. Superseded releases are named in the plan notes.
- **A repeated release no longer reclaims a superseded checkout.** An operation-record write that re-releases the same head and branch a workflow already released keeps its recorded timestamp, so a fresh retry by the earlier holder cannot displace the later holder as the checkout's current owner; reactivating the checkout or releasing a changed tuple still establishes a new cohort.
- **Cleanup names a state-admissible recovery for a changed operation checkout.** When a checkout moved since a workflow released it, `mstar worktree cleanup` now names that holder's own sequence: direct reactivate-and-release for a running or paused lifecycle, `mstar workflow reopen` before reactivation for a stopped or failed one, and, for a completed one, states that it is never reopened and offers restoring the released branch and head (or its detached head) or `mstar workflow discard`.

<!-- CN -->
- **已被接替的检出释放不再阻塞清理。** `mstar worktree cleanup` 现在只读取路径当前的 operation 记录组——全部 active 记录，或最新一批已释放记录；因此更早的工作流在后续接手前释放同一检出后，不会再把它判定为 changed 或作为外部 owner 认领。被接替的释放记录会在计划备注中说明。
- **重复释放不会再收回已被接替的检出。** 当工作流重复释放它已释放过的同一 head 与 branch 时，operation 记录保留原有 recorded_at；因此更早的持有者重新发起释放时，不会取代后续持有者成为检出的当前 owner。重新激活检出或释放已变更的元组仍会建立新的记录组。
- **清理为已变更的 operation 检出给出符合其状态的恢复步骤。** 当检出在工作流释放后发生移动，`mstar worktree cleanup` 现在给出该持有者自身状态允许的序列：running 或 paused 生命周期直接重新激活并释放，stopped 或 failed 先执行 `mstar workflow reopen` 再重新激活，completed 则说明其永不重开，并提供恢复已释放分支与 head（或其中的分离 head），或使用 `mstar workflow discard` 的路径。
