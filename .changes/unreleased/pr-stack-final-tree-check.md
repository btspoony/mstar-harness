---
type: fixed
---

- Replace the mandatory per-commit publication boundary with `mstar worktree check --delivery-check`: one temporary detached checkout of the final PR head runs the caller's dependency install, build, and scoped tests. Intermediate commits no longer block publication; per-commit validation remains a local bisect/release diagnostic.

- 将强制的逐 commit 发布边界改为 `mstar worktree check --delivery-check`：只在最终 PR head 的临时 detached checkout 中运行一次依赖安装、构建和聚焦测试。中间 commit 不再阻断发布；逐 commit 验证仅保留为本地 bisect/release 诊断。
