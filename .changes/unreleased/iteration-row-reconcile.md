---
category: Added
packages: root, engine, commands
---

- **Active iterations reconcile reviewed plan rows.** Re-running `mstar iteration run` on an existing iteration whose registered compass gained plans now appends only those missing rows, atomically as `Todo` with sealed inputs, before the phase gate is evaluated; existing rows, receipts and input pins are unchanged.
- An exact retry under the same compass and `--operation` appends nothing, while a changed intent under a committed operation id refuses with `execution.operation-conflict` and needs a new `--operation`. Foreign, duplicate, unreadable or inadmissible rows refuse the whole batch without a partial append. Appended rows still reach `Done` only through `plan prepare` / `plan progress` / `plan done` on real evidence.

<!-- CN -->
- **ACTIVE 迭代可核对追加已评审的 plan 行。** 对已注册 compass 新增 plan 的既有迭代重跑 `mstar iteration run` 时，命令在评估 phase gate 之前只把缺失行原子追加为 `Todo` 并封存输入，既有行、receipt 与输入钉保持不变。
- 同一 compass 与 `--operation` 的精确重试不追加任何行；已提交 operation id 下意图改变以 `execution.operation-conflict` 拒绝并需新的 `--operation`。异源、重复、不可读或准入不合格的行会整批拒绝且不产生部分追加。追加行仍只能经 `plan prepare` / `plan progress` / `plan done` 以真实证据推进到 `Done`。
