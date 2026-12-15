---
category: Changed
packages: root
---

- Migrated `/codebase-comment-cleanup`, `/codebase-arch-governance` and `/codebase-skills-improve` to bounded command-form task packs: each router now declares Mode/View/Authority/Escalation plus one `Closure:` line, and each card keeps its writable gate — `dry-run` writes nothing, the AC list precedes the first edit, and issue capture, lifecycle rows, plan files and merges stay outside the pack.
- Added the three triggered detail references `references/direct/comment-cleanup.md` (`classify`), `architecture-governance.md` (`batch`) and `agent-text-ablation.md` (`method`), each under 4,096 bytes, and registered them in the skill budget manifest.
- Closed the entry inventory: every direct row is now a bounded pack, and `drt` is registered as the one `tracked exception` whose closure comes from `mstar-roles/references/capability-declarations.json`; the retired `drt` Closure value is now a `taskpack.inventory.untracked` finding instead of a transient row.

<!-- CN -->
- 将 `/codebase-comment-cleanup`、`/codebase-arch-governance`、`/codebase-skills-improve` 迁移为有界命令行式任务包：每个路由改为声明 Mode/View/Authority/Escalation 加一行 `Closure:`，每张卡片保留其可写门禁——`dry-run` 不写任何内容、AC 列表先于首次编辑发布，issue 捕获、生命周期行、plan 文件与合并留在包外。
- 新增三个按 token 触发的细节引用 `references/direct/comment-cleanup.md`（`classify`）、`architecture-governance.md`（`batch`）与 `agent-text-ablation.md`（`method`），各小于 4,096 字节，并登记到 skill 预算清单。
- 收口 entry inventory：每个 direct 行现在都是有界包，`drt` 登记为唯一的 `tracked exception`，其闭包在运行时由 `mstar-roles/references/capability-declarations.json` 选取；已退休的 `drt` Closure 值现在产生 `taskpack.inventory.untracked` 发现，而不再是过渡行。
