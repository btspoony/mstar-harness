---
category: Changed
packages: root, engine, commands, cli
---

- Rebalanced tests across the verification (`verification`, `verify`), PR-review (`prreview`, `prreview-execution`, `pr-checks`, `pr-review`, `pr`, `review`, `prreview-execution-cli`, `pr-review-cli`, `review-cli`), and worktree/path (`process`, `worktree-cleanup`, `worktree`, `cleanup`, `path`, `worktree-cli`, `path-resolve`) clusters: deduplicated cross-layer edge matrices into their single owning layer, extracted in-file fixtures and helpers, table-drove repeated scenarios, and added explicit 30s timeouts to consolidated multi-spawn subprocess tests while preserving protected CI shard paths, `tsconfig.test.json` entries, and `gate-registry.ts` selectors with zero production changes.

<!-- CN -->
- 完成验证（`verification`、`verify`）、PR 评审（`prreview`、`prreview-execution`、`pr-checks`、`pr-review`、`pr`、`review`、`prreview-execution-cli`、`pr-review-cli`、`review-cli`）与工作树/路径（`process`、`worktree-cleanup`、`worktree`、`cleanup`、`path`、`worktree-cli`、`path-resolve`）集群的测试再平衡：将跨层重复的边界矩阵收敛至唯一归属层，提取文件内夹具与辅助函数，将重复场景表格化，并为合并后的多子进程用例补充显式 30s 超时；同时原样保留受保护的 CI 分片路径、`tsconfig.test.json` 条目与 `gate-registry.ts` 选择器，零生产代码改动。
