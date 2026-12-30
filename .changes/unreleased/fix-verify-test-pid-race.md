---
category: Fixed
packages: commands
---

- **`verify.journey` test PID-file race:** `packages/commands/test/verify.test.ts` now publishes grandchild PIDs atomically and synchronizes abort and exit assertions on observed state instead of fixed timers, removing startup-load flakiness.

<!-- CN -->
- **`verify.journey` 测试 PID 文件竞态：** `packages/commands/test/verify.test.ts` 现以原子方式发布孙进程 PID，并基于可观察状态而非固定定时器同步取消与退出断言，消除了启动负载下的抖动。
