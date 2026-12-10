---
category: Fixed
packages: engine, commands
---

- **A failed spawn no longer poisons resume.** When `mstar sdd exec --task <n> --operation <id>` cannot create the child at all (missing executable, permission failure), the pre-spawn `started` boundary is rolled back under the checkpoint lock while its recorded origin and verified units stay intact, so a retry with a new operation starts instead of being refused as an ambiguous in-flight attempt. A spawned child that is cancelled or signal-terminated still stays recorded as started for explicit reconciliation.

<!-- CN -->
- **spawn 失败不再污染 resume。** 当 `mstar sdd exec --task <n> --operation <id>` 根本无法创建子进程（可执行文件不存在、权限失败）时，会在检查点锁内回滚 spawn 前写入的 `started` 边界，同时保留已记录的 origin 与已验证单元，因此用新 operation 重试可以直接开始，而不再被判为未结算的在途尝试而拒绝。已经启动的 child 若被取消或被信号终止，仍会保留为 started 等待显式对账。
