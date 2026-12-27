---
category: Added
packages: root, cli, engine, commands
---

- Added `mstar audit drift`: a read-only miner that clusters Steering Memos, repeated issue occurrences, and optional operator-supplied PR findings by root cause, reports multi-occurrence cross-source candidates with prevention carriers, and skips insufficiently evidenced clusters with reasons.
- Added repeatable `--bot-check` settlement to `mstar pr checks`, with per-bot states, one aggregate result, and an explicit `requiredCi: none` diagnostic when no required checks are configured.
- Added blind-packet guards to `mstar verify packet`: prior-verdict and score markers are refused with `verify.packet-contaminated` and an executable recovery, while observations without test-output evidence receive a non-blocking advisory.

<!-- CN -->
- 新增 `mstar audit drift`：只读挖掘 Steering Memo、重复问题记录和可选的运维人员提供的 PR 发现，按根因聚类，输出跨来源的多次发生候选及预防载体，并附带原因跳过证据不足的聚类。
- 为 `mstar pr checks` 新增可重复的 `--bot-check` 结算：分别报告每个机器人的状态和汇总结果；未配置必需检查时，明确返回 `requiredCi: none` 诊断，不再暗示必需 CI 已通过。
- 为 `mstar verify packet` 新增盲包守卫：出现既有结论或评分标记时，以 `verify.packet-contaminated` 拒绝并给出可执行的恢复方式；观察内容缺少测试输出证据时，仅给出不阻断的提示。
