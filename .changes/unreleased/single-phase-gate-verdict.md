---
category: Fixed
packages: engine, commands
---

- **The phase gate has one verdict owner.** `evaluatePhaseGate` takes the caller-owned entry findings the engine cannot derive itself (`entryFindings`, with `unverifiable` for a set that proves nothing), folds them into `entry`/`violations`/`ok`, and remains the sole source of the verdict. The `iteration gate` command no longer rebuilds `entry`, `violations` or `ok` from the engine result: it passes the iteration layer findings in once, returns the gate unchanged, and keeps only the actionable refusal code. Behavior is preserved — a layer violation blocks the phase-3 window and stays report-only while a plan is unfinished, an unreadable `## Plans` header refuses in every window, and the post-merge close path and no-layer callers are unchanged.

<!-- CN -->
- **阶段门禁只有一个裁决方。** `evaluatePhaseGate` 现接收引擎自身无法推导的调用方 entry 发现项（`entryFindings`；`unverifiable` 表示该组发现项无法证明任何事），并自行把其折入 `entry`/`violations`/`ok`，继续作为裁决的唯一来源。`iteration gate` 命令不再根据引擎结果重新拼装 `entry`、`violations` 或 `ok`：它只把 iteration 分层发现项一次性传入、原样返回该 gate，仅保留更具可操作性的拒绝码。行为保持不变——分层违规在 phase-3 窗口阻断、在 plan 未完成时只做报告，`## Plans` 表头不可读时在任何窗口都拒绝，合并后收口路径与无分层调用方行为不变。
