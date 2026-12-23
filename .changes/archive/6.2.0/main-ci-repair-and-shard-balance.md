---
category: Fixed
packages: root
---

- Repaired the main CI export regression and rebalanced the six CLI test shards: moved the heaviest remainder files into `test-cli-coordination` and `test-cli-ops-a`, keeping exact-once discovery coverage and all job names unchanged.
- Updated `.github/workflows/ci.yml` so the modeled slowest shard is ~178.9s, down from a 322.55s baseline.

<!-- CN -->
- 修复主分支 CI 导出回归并重新平衡六个 CLI 测试分片：将最重的动态剩余文件移入 `test-cli-coordination` 与 `test-cli-ops-a`，保持每个测试文件恰好执行一次且作业名不变。
- 更新 `.github/workflows/ci.yml`，建模最慢分片约 178.9s，低于 322.55s 基线。
