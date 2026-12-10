---
category: Added
packages: root
---

- Added **truthful run resource limits and resumable runs**: a lead and its children share one run origin, `capped` / `timed_out` / `interrupted` stay distinct from completed work and quality failure, every enforced limit states its owner, purpose, measurement source and recovery, and a run's resume checkpoint records verified units so a resume skips them instead of replaying an unsettled operation.
- Added `mstar run origin`, `mstar sdd checkpoint` and `mstar sdd resume`; `dispatch validate` reports the limits that govern an Assignment.

<!-- CN -->
- 新增**如实的运行资源上限与可恢复运行**：lead 与子 run 共享一个 run origin，`capped` / `timed_out` / `interrupted` 与已完成、质量失败明确区分，每个强制 limit 说明其 owner、purpose、测量来源与恢复方式，恢复 checkpoint 记录已验证单元，resume 跳过这些单元而不盲目重放未结算的 operation。
- 新增 `mstar run origin`、`mstar sdd checkpoint`、`mstar sdd resume`；`dispatch validate` 报告约束该 Assignment 的 limit。
