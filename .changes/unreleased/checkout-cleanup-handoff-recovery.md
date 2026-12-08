---
category: Fixed
packages: commands, engine
---

- **Superseded checkout releases no longer block cleanup.** `mstar worktree cleanup` now reads only a path's current operation-record cohort — every active record, or the latest released records — so an earlier workflow that released the same checkout before a later handoff no longer refuses it as changed or claims it as a foreign owner. Superseded releases are named in the plan notes.
- **A repeated release no longer reclaims a superseded checkout.** An operation-record write that re-releases the same head and branch a workflow already released keeps its recorded timestamp, so a fresh retry by the earlier holder cannot displace the later holder as the checkout's current owner; reactivating the checkout or releasing a changed tuple still establishes a new cohort.
- **Cleanup names a state-admissible recovery for a changed operation checkout.** When a checkout moved since a workflow released it, `mstar worktree cleanup` now names that holder's own sequence: direct reactivate-and-release for a running or paused lifecycle, `mstar workflow reopen` before reactivation for a stopped or failed one, and, for a completed one, leads with restoring the recorded branch and head (or its detached head) while stating the expected head.
- **Every emitted cleanup recovery is shell-safe, harness-bound and retains the restore.** Checkout paths, recorded branch/head values, workflow and plan ids, and an explicitly selected `--harness` are rendered as single shell arguments. A changed holder's recovery retains restoring the recorded tuple as an alternative. For a completed holder, discard is terminal-row housekeeping; the note evaluates the post-discard owner from current records, excluding protections not currently revisable, and otherwise warns to restore or establish another owner first. A terminal lifecycle's protection is not currently revisable; stopped or failed lifecycles can use `mstar workflow reopen` to revise it again. Cleanup retries include the selected `--workflow` and explicit `--harness`.

<!-- CN -->
- **已被接替的检出释放不再阻塞清理。** `mstar worktree cleanup` 现在只读取路径当前的 operation 记录组——全部 active 记录，或最新一批已释放记录；因此更早的工作流在后续接手前释放同一检出后，不会再把它判定为 changed 或作为外部 owner 认领。被接替的释放记录会在计划备注中说明。
- **重复释放不会再收回已被接替的检出。** 当工作流重复释放它已释放过的同一 head 与 branch 时，operation 记录保留原有 recorded_at；因此更早的持有者重新发起释放时，不会取代后续持有者成为检出的当前 owner。重新激活检出或释放已变更的元组仍会建立新的记录组。
- **清理为已变更的 operation 检出给出符合其状态的恢复步骤。** 当检出在工作流释放后发生移动，`mstar worktree cleanup` 现在给出该持有者自身状态允许的序列：running 或 paused 生命周期直接重新激活并释放，stopped 或 failed 先执行 `mstar workflow reopen` 再重新激活，completed 则以恢复已记录的分支与 head（或其中的分离 head）为首选，并说明期望的 head。
- **每条清理恢复提示都适配 shell、绑定显式 harness，并保留恢复路径。** 检出路径、已记录的 branch/head、工作流与计划 id，以及显式选择的 `--harness` 都作为单个 shell 参数渲染。已变更持有者的提示保留恢复已记录元组这一备选。对于已完成的持有者，discard 是终态记录清理；提示依据当前记录评估 discard 后的 owner，排除目前不可修改的保护声明，否则提醒先恢复或确立其他 owner。终态生命周期的保护声明目前不可修改；stopped 或 failed 生命周期可通过 `mstar workflow reopen` 恢复修改。清理重试包含所选 `--workflow` 和显式 `--harness`。
