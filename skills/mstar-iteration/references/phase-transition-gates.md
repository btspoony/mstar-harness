# Phase transition gates

SKILL.md owns the responsibility rows; each phase reference owns its checklist. These are the file-native probes and state boundaries.

| 边界 | 触发与必须 | 禁止 |
|------|------------|------|
| **→ Phase 2** | §2.0 五道闸全过；`mstar worktree verify --run <id> --entry` 与 plan 门禁通过 | 缺 base/target 时猜 `main`；切主 checkout 的 lifecycle 分支 |
| **→ Phase 3** | 所有 plan `Done`、每个 track landed、pending publication 对账；打印 §3.1 checklist | 以开 PR 或 final plan 结论替代 close |
| **close → delivery chain** | §3.5 全 `[x]` + `completed`/`end_date`；非空 delta 才开 close PR | 空 close successor；单层 merge 后声称完成 |
| **→ Run Close Out** | 整链证明已记录，所有 track 由 `mstar run land` 证明 | 证明未过仍 archive 为 completed |
| **→ 迭代交付完成** | `mstar run archive` 成功，投影对齐与清理交接完成 | 把 merge-ready 或单层 merge 当完成 |

## File-native probes

- `mstar run status --run <id>`：读 run/track/head/PR/landed；不推断 DB 执行状态。
- `mstar worktree verify --run <id> --entry`：主 checkout 驻留、delivery checkout、branch metadata 与 merge-lock 边界。
- `mstar verify status --run <id>`：验证证据、checkpoint 与 Steering Memo；未处置 Steering Memo 硬停。
- `mstar run land --run <id> --track <track-id>`：纯 Git `proveLandedDelivery`；ancestor 或等价树证明失败即拒绝，不写 landed；未处置 Steering Memo 拒 `coordination.steering-unresolved`（`run archive` 同）。
- `mstar pr checks --pr <n>` / `mstar pr merge-gate --pr <n> [--run <id>]`：CI/review 与 unresolved-thread 证据，不代替 merge authorization；未处置 Memo 拒 `coordination.steering-unresolved`，ledger 不可读拒 `pr.merge-gate.run-unreadable`。

## State ownership

- Run/track/landed/archive：`{RUNS_DIR}/<run-id>/ledger.json`；可读摘要 `ledger.md`；并发 landing/archive 由 `merge.lock` 协调。
- Plan 状态：`{PLAN_DIR}/<plan-id>.md` frontmatter；compass `## Plans` 是迭代镜像。不一致时先核实交付证据再修正。
- 分支/HEAD：Git 与 ledger 记录的实际 refs；compass 不替代 Git 证明。
- 文档 identity/kind 由路径与 frontmatter 决定；README 仅散文，不维护登记表。

## Misread signals

有 close 产物或「所有 plan 完成」但未打印 §3.1/§3.5 checklist → Phase 3 未执行。有 landed 字样但无 `mstar run land` 结果 → 证明未完成。archive 非零退出 → 不得声称 Run Close Out 完成。
