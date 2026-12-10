---
category: Added
packages: root
---

- Added **truthful run resource limits and resumable runs**: a lead and its children share one run origin, `capped` / `timed_out` / `interrupted` stay distinct from completed work and quality failure, every enforced limit states its owner, purpose, measurement source and recovery, and a run's resume checkpoint records verified units so a resume skips them instead of replaying an unsettled operation.
- Added `mstar run origin`, `mstar sdd checkpoint` and `mstar sdd resume`; `dispatch validate` reports the limits that govern an Assignment.
- **Resumable boundaries hold their evidence**: a ledger that exists but cannot be read blocks resume, checkpoint, and paired launch with the same `resume.ledger-unreadable` code and names the `progress.md` to restore before retrying, a reconciled attempt keeps the run origin it started with, only a recorded start can be settled, `--task-review none` is required for a `review mode: none` row to verify a unit (including on a paired launch), a `review clean` row without a non-empty `review:` pointer stays unfinished, one plan records one in-flight unit at a time, and a stale transition lock is reclaimed by a single exclusive claim.
- `mstar sdd exec --task <n> --operation <id>` records the unit attempt before spawning and settles it after a normal exit, so a cancelled or signal-terminated launch leaves an operation to reconcile; without the pair the launch reports resume unsupported. `dispatch validate` refuses a review `budget` wider than 12 file opens or 10 minutes and projects that refused declaration as undeclared, and a run clock behind the shared origin keeps the child's own result under the named `sdd.exec.run-clock-invalid`.

<!-- CN -->
- 新增**如实的运行资源上限与可恢复运行**：lead 与子 run 共享一个 run origin，`capped` / `timed_out` / `interrupted` 与已完成、质量失败明确区分，每个强制 limit 说明其 owner、purpose、测量来源与恢复方式，恢复 checkpoint 记录已验证单元，resume 跳过这些单元而不盲目重放未结算的 operation。
- 新增 `mstar run origin`、`mstar sdd checkpoint`、`mstar sdd resume`；`dispatch validate` 报告约束该 Assignment 的 limit。
- **恢复边界守住已有证据**：ledger 存在但不可读时，resume、checkpoint 与成对启动都以同一 `resume.ledger-unreadable` 阻断，并指明恢复可读后重试的 `progress.md`；settled 保留该 attempt 启动时的 run origin，只有记录过的 started 才能 settle，`review mode: none` 行需 `--task-review none` 才算验证（成对启动同样如此），缺少非空 `review:` 指针的 `review clean` 行保持未完成，每个计划同一时间只有一个 in-flight unit，陈旧转换锁由单一独占 claim 回收。
- `mstar sdd exec --task <n> --operation <id>` 在 spawn 前记录 unit attempt、正常退出后 settle，被取消或被信号终止的启动因此留下待核对的 operation；未给出该对时结果声明不可恢复。`dispatch validate` 拒绝宽于 12 次文件打开或 10 分钟的 review `budget`，并把被拒绝的声明投影为未声明；run 时钟落后于共享 origin 时以具名 `sdd.exec.run-clock-invalid` 保留子进程自身结果。
