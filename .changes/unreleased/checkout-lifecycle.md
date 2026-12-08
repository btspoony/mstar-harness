---
category: Added
packages: engine, commands, cli
---

- Added a **workflow operation-checkout record**: `mstar workflow checkout --workflow <id> --path <absolute> --reason <text>` records, refreshes or releases one linked checkout a workflow uses for review, review-fix, propagation or validation, with `--purpose` required for a first record and `--status` defaulting to `active`; the observed HEAD and branch are read from the checkout, never supplied.
- Added guarded ownership proof: the path must be the top level of a linked checkout of the control repository, never the control checkout, the workflow's delivery checkout, a plan row's checkout or another workflow's active claim, and never the checkout an unfinished plan's working or track branch runs in. A release requires an existing record, pins the ending HEAD, and a released checkout that moved must be reactivated before it is released again. A completed lifecycle refuses to leave an active record behind, while a failed/stopped close keeps it resumable through `workflow reopen`.
- `mstar worktree cleanup` now consumes those records: a released checkout whose recorded head and branch still match is removable even while its workflow is running, because the release clears only that workflow's own non-terminal obstacle (its layer ref and every other workflow's claim still refuse); an active record retains the checkout as `cleanup.refuse.operation-active` and a release whose checkout moved retains it as `cleanup.refuse.operation-changed`, each with the verb that clears it; a row's `metadata.cleanup_protective_worktree_paths` entry retains its checkout as `cleanup.refuse.protective-path` whatever that row's status.

<!-- CN -->
- 新增**工作流操作检出记录**：`mstar workflow checkout --workflow <id> --path <绝对路径> --reason <文本>` 可记录、刷新或释放该工作流用于评审、评审修复、传播或验证的一个 linked checkout；首次记录必须给出 `--purpose`，`--status` 默认为 `active`，HEAD 与分支由检出自身读取而非调用方声明。
- 新增归属证明门禁：路径必须是本仓库某个 linked checkout 的顶层，不得是主控检出、该工作流的交付检出、计划行自有检出、其他工作流的活跃占用，也不得是未完成计划的工作分支/track 分支所在检出。释放要求已存在记录并钉住结束时的 HEAD；已释放后发生移动的检出必须先重新激活再释放。完成的生命周期不允许遗留活跃记录，failed/stopped 收尾则保留记录并可通过 `workflow reopen` 恢复后释放。
- `mstar worktree cleanup` 现在会消费这些记录：已释放且记录中的 HEAD 与分支仍与现状一致的检出，即使所属工作流仍在运行也可被清理——释放只解除该工作流自身的未完成态障碍（其 layer ref 与其他工作流的占用仍然拒绝）；活跃记录以 `cleanup.refuse.operation-active` 保留检出，释放后检出发生移动则以 `cleanup.refuse.operation-changed` 保留，两者都给出解除该状态的命令；计划行 `metadata.cleanup_protective_worktree_paths` 中列出的检出无论该行状态如何都以 `cleanup.refuse.protective-path` 保留。
