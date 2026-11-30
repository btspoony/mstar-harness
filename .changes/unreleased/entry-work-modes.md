---
category: Changed
packages: root
---

- **Two work modes replace the single PM-only entry model.** `lead` entries — `pm` and `/iteration-*` — keep the lifecycle: state machine, independent QC, PM Acceptance, delivery chain, Done. `direct` entries finish one bounded unit and end at a report, or at an `AC | Evidence | Result` table when they write code; they register no plan, sign no Done, and run no delivery chain.
- **Command naming now states the write boundary.** `amazing-*` commands make no repository writes (read-only or verification); `codebase-*` commands write the repository.
- Renamed `/codebase-audit` to `/amazing-audit`; no compatibility alias ships.
- Added the `drt` skill entry — a skill entry like `pm`, not a slash command — for direct requests that have no dedicated command. The command count stays nine.
- **One owner for the skill loading order.** The entry and Boot order is owned by `mstar-harness-core` → `references/entry-contract.md`; `mstar-roles` owns role identity and preset selection only.

<!-- CN -->
- **两种工作模式取代原来的单一 PM 入口模型。** `lead` 入口 —— `pm` 与 `/iteration-*` —— 继续跑生命周期：状态机、独立 QC、PM Acceptance、交付链、Done。`direct` 入口完成一个有界单元即结束：停在报告，写了代码则停在 `AC | Evidence | Result` 表；它不登记 plan、不签署 Done、不跑交付链。
- **命令命名直接表达写入边界。** `amazing-*` 命令不写仓库（只读或验证）；`codebase-*` 命令写仓库。
- 将 `/codebase-audit` 重命名为 `/amazing-audit`；不提供兼容别名。
- 新增 `drt` skill 入口 —— 与 `pm` 同为 skill 入口，不是斜杠命令 —— 承载没有专属命令的 direct 请求。命令总数仍为九条。
- **skill 加载顺序只由一个所有者定义。** entry 与 Boot 顺序归 `mstar-harness-core` → `references/entry-contract.md`；`mstar-roles` 只负责角色身份与预设选择。
