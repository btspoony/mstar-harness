---
category: Changed
packages: root
---

- **skill-eval review/sub-agent call observation (schema 4):** `runner.ts` exports `AGENT_CALL_SHAPES` (empty until a host's sub-agent item shape is verified) and counts declared host-shaped calls per report unit as `delegation.reviewCalls` / `subagentCalls`; undeclared hosts stay `null` with a reason, started/completed pairs sharing one item identity count once, usage child cost stays `null`, and `RUNNER_SCHEMA_VERSION` 4 refuses earlier state and reports instead of migrating or fabricating zero. `compare` adds `reviewCalls` / `subagentCalls` deltas and sums delegation counts; the README and tooling specs document the measurement contract.

<!-- CN -->
- **skill-eval review/sub-agent 调用观测（schema 4）：** `runner.ts` 导出 `AGENT_CALL_SHAPES`（在宿主 sub-agent item 形态经真实事件流验证前保持为空），按声明的宿主形态逐报告单元统计 `delegation.reviewCalls` / `subagentCalls`；未声明宿主保持 `null` 并给出原因，共享同一 item 身份的 started/completed 只计一次，usage 子成本仍为 `null`，`RUNNER_SCHEMA_VERSION` 4 拒绝旧状态与报告而非迁移或伪造零值。`compare` 增加 `reviewCalls` / `subagentCalls` 差值并汇总 delegation 计数；README 与工具规格同步记录该计量契约。
