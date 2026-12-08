---
category: Fixed
packages: cli
---

- **Cancellation regressions exercise the real MCP path.** The final-tree cancellation coverage now runs `worktree.check` through the production MCP registration, and a surviving process group must surface as a `worktree.delivery.cleanup-failed` refusal with no signal sent to a historical group. The three fixture-helper probes whose assertions no product regression could falsify are replaced by product-outcome cases.

<!-- CN -->
- **取消回归测试走真实 MCP 路径。** 最终树取消覆盖现在通过生产 MCP 注册调用 `worktree.check`；存活进程组必须以 `worktree.delivery.cleanup-failed` 拒绝呈现，且不给历史进程组发送信号。三个无法被任何产品回归证伪的夹具自测探针已被产品结果用例取代。
