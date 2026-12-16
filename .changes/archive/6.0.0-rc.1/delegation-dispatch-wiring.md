---
category: Changed
packages: root, engine, commands
---

- `mstar dispatch validate` now validates a declared lead/child delegation decision (`delegation_reasons`, `delegation_reason`, `delegation_isolated`, `delegation_unit`) through the engine's `decideDelegation` and returns the checked decision; an Assignment that declares none of these keys behaves as before.
- Assignment front matter gains optional `review_risks` / `review_handoffs` keys: `mstar dispatch validate` runs the review selection for `sdd` rounds (an `sdd` Assignment must declare `review_risks`, `none` allowed) and `mstar review seats` falls back to the same keys when `--risks` / `--handoffs` are omitted.
- `mstar sdd resume` without `--task-review` now reads each progress-ledger row by its own review clause, so a mixed ledger no longer reports completed units as gaps; explicit `--task-review selected` keeps only reviewed rows and explicit `--task-review none` keeps only `review mode: none` rows.
- Updated the `mstar-roles`, `mstar-dispatch-gates` and `mstar-use-cli` references for the new dispatch fields.

<!-- CN -->
- `mstar dispatch validate` 现通过引擎 `decideDelegation` 校验 Assignment 声明的委托决策（`delegation_reasons`、`delegation_reason`、`delegation_isolated`、`delegation_unit`）并回传校验后的决策；未声明这些键的 Assignment 行为不变。
- Assignment front matter 新增可选 `review_risks` / `review_handoffs` 键：`mstar dispatch validate` 对 `sdd` 轮执行 review selection（`sdd` Assignment 必须声明 `review_risks`，可写 `none`），`mstar review seats` 在省略 `--risks` / `--handoffs` 时回退读取同一 front matter。
- `mstar sdd resume` 未传 `--task-review` 时按每条 progress ledger 行自身的 review clause 判定，混合 ledger 不再把已完成单元报成缺口；显式 `--task-review selected` 只保留已 review 的行，显式 `--task-review none` 只保留 `review mode: none` 的行。
- 同步更新 `mstar-roles`、`mstar-dispatch-gates` 与 `mstar-use-cli` 中关于新 dispatch 字段的引用说明。
