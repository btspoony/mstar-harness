---
category: Changed
packages: root
---

- Promoted the zero-ceremony intent kernel ADR and the model-calibrated harness maintenance ADR to `docs/adr/implemented/` with their delivery evidence.
- Recorded Alpha 4/5 telemetry: per-success medians of 41,904 and 41,863 tokens against the historical 61,718 baseline leave the proposal-time `baseline / 10` and `baseline / 5` thresholds unmet; the numeric token target is replaced by static closure/schema contraction, zero success/safety regression and ambient-separated overhead tracking, and GitHub #1083 is deferred to milestone `6.1`.
- Added the host-stream observability boundary to the maintenance ADR: require `childTokens` when the host exposes parent/child attribution, otherwise explicit `null` with a reason plus `subagentCalls`/`reviewCalls`, and make no fixed-model or token-saving claim where identity or cost is unobservable.

<!-- CN -->
- 将零仪式意图内核 ADR 与模型校准维护 ADR 迁入 `docs/adr/implemented/`，并记录交付证据。
- 记录 Alpha 4/5 遥测：每成功任务中位数 41,904 与 41,863 tokens 对比历史基线 61,718，提案期的 `baseline / 10` 与 `baseline / 5` 阈值均未达到；数字 token 目标改为静态闭包/schema 收缩、零成功率/安全回退与剔除环境底噪后的开销跟踪，GitHub #1083 推迟到里程碑 `6.1`。
- 在维护 ADR 中补充宿主事件流可观测性边界：宿主暴露父子归因时要求 `childTokens`，否则显式 `null` 加原因并用 `subagentCalls`/`reviewCalls` 代理；身份或成本不可观测时不得声称固定模型或节省 token。
