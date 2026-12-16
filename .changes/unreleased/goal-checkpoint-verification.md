---
category: Added
packages: root
---

- Added opt-in high-risk **in-flight goal checkpoints**: a plan or iteration declares `## Goal Checkpoints` at high-risk pivot boundaries, and its producer probe observation is judged by a read-only `verifier` Checkpoint Pulse with `on-track` / `impl-drift` / `goal-or-assumption-break` / `evidence-missing` recovery; absence leaves the current continuous flow unchanged.
- Documented the authoritative contract in `mstar-verification` § Goal checkpoints, wired compact pointers through prepare, phase-gate, plan-quality, plan-template, routing, verifier, acceptance, SDD and iteration guidance, kept `Rescheduling checkpoint` scheduling-only, and recorded the opt-in Pivot to Ambitious decision in an implemented ADR.

<!-- CN -->
- 新增可选启用的高风险**飞行中目标检查点**：plan 或迭代可在高风险转折边界声明 `## Goal Checkpoints`，由生产方运行探针并记录事实观察，PM 将干净盲包交只读 `verifier` Checkpoint Pulse 判定，按 `on-track` / `impl-drift` / `goal-or-assumption-break` / `evidence-missing` 路由恢复；未声明该节则保持原连续流程不变。
- 在 `mstar-verification` § Goal checkpoints 写入唯一权威契约，并通过精简指针接入 prepare、phase-gate、plan-quality、plan-template、routing、verifier、acceptance、SDD 与 iteration 指引；`Rescheduling checkpoint` 保持纯调度用途，并以已实施 ADR 记录采用可选启用「Pivot to Ambitious」政策的决策。
