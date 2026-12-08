---
category: Fixed
packages: cli
---

- **Cancellation regressions exercise real MCP cancellation and teardown recovery.** `worktree.check --delivery-check` is driven through the production MCP registration, so the refusal codes and the engine's own checkout cleanup are asserted against the product result. A surviving process group must surface as `worktree.delivery.cleanup-failed` with no signal sent to a historical group, and that preservation is also covered when the temporary directory path contains spaces. Restored `PATH` and the closed MCP transport are the fixture verifying its own teardown, not a product outcome.

<!-- CN -->
- **取消回归测试走真实 MCP 取消与 teardown 恢复路径。** `worktree.check --delivery-check` 通过生产 MCP 注册调用，因此拒绝码与引擎自身的 checkout 清理都针对产品结果断言。存活进程组必须以 `worktree.delivery.cleanup-failed` 呈现，且不给历史进程组发送信号；临时目录路径含空格时的保留行为同样覆盖。`PATH` 复原与 MCP 传输关闭属于 fixture 自身的 teardown 验证，不算产品结果。
