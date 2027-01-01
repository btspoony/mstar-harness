---
category: Fixed
packages: dsh
---

- **Native subagent start dispatch gate:** `startActivation` now validates every effective spawn target (mapped tool-default/role preset and prompt-derived `execute_as`, including plain prompts) against `DISPATCH_MATRIX` / caller-scoped anti-recursion before calling the provider, while preserving pass-through for unmapped custom `agent_preset` values.
- **Plain-prompt dead branch removed:** dropped the unreachable `enforceCallerOnPlainPrompt = false` parameter/branch in `gateAssignmentText`; plain-prompt behavior is unchanged.
- **Deny reason deduplication:** `DshHostAdapter.dispatchGate` now merges `extraViolations` by violation `code`, so each `dispatch.*` code appears once in a denial reason.

<!-- CN -->
- **原生子代理启动派发门禁：** `startActivation` 现在在调用 provider 前，对所有最终生效的 spawn 目标（映射后的工具默认/角色 preset 与 prompt 派生的 `execute_as`，含 plain prompt）执行 `DISPATCH_MATRIX` / caller-scoped 反递归校验，同时保留未映射自定义 `agent_preset` 的透传。
- **删除 plain-prompt 死分支：** 移除 `gateAssignmentText` 中不可达的 `enforceCallerOnPlainPrompt = false` 参数与分支，plain-prompt 行为保持不变。
- **拒绝原因去重：** `DshHostAdapter.dispatchGate` 合并 `extraViolations` 时按 violation `code` 去重，确保拒绝原因中每条 `dispatch.*` code 只出现一次。
