---
category: Added
packages: engine, commands, cli
---

- Added a **workflow operation-checkout record**: `mstar workflow checkout --workflow <id> --path <absolute> --reason <text>` records, refreshes or releases one linked checkout a workflow uses for review, review-fix, propagation or validation, with `--purpose` required for a first record and `--status` defaulting to `active`; the observed HEAD and branch are read from the checkout, never supplied.
- Added guarded ownership proof: the path must be the top level of a linked checkout of the control repository, never the control checkout, the workflow's delivery checkout, a plan row's checkout or another workflow's active claim, and never the checkout an unfinished plan's working or track branch runs in. A release requires an existing record, pins the ending HEAD, and a released checkout that moved must be reactivated before it is released again. A completed lifecycle refuses to leave an active record behind, while a failed/stopped close keeps it resumable through `workflow reopen`.

<!-- CN -->
- 新增**工作流操作检出记录**：`mstar workflow checkout --workflow <id> --path <绝对路径> --reason <文本>` 可记录、刷新或释放该工作流用于评审、评审修复、传播或验证的一个 linked checkout；首次记录必须给出 `--purpose`，`--status` 默认为 `active`，HEAD 与分支由检出自身读取而非调用方声明。
- 新增归属证明门禁：路径必须是本仓库某个 linked checkout 的顶层，不得是主控检出、该工作流的交付检出、计划行自有检出、其他工作流的活跃占用，也不得是未完成计划的工作分支/track 分支所在检出。释放要求已存在记录并钉住结束时的 HEAD；已释放后发生移动的检出必须先重新激活再释放。完成的生命周期不允许遗留活跃记录，failed/stopped 收尾则保留记录并可通过 `workflow reopen` 恢复后释放。
