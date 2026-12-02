---
category: Added
packages: root, engine, commands, cli
---

- **Commit-boundary readiness check.** `mstar worktree check --commit-boundary <json>` validates a bounded `base..head` range: every commit is checked out in its own temporary detached worktree and must pass the caller's scoped `testCommand`, and the first red boundary stops the run with the commit, command and exit/signal. `maxCommits` (default 50) and `timeoutMs` (default 10000) bound the matrix, and `--harness` stays transport root context rather than a conflicting selector.
- **Dispatch and layer publication.** L2 readiness is now the conjunction of worktree/branch isolation and green commit boundaries: path/branch alignment alone is not readiness, a fresh wave declares its boundary pending until its commits exist, explicit serial execution remains supported but does not waive the check, and a red boundary blocks layer-ref creation and its push (`Build: pass` requires both the build probe and the boundary check).

<!-- CN -->
- **提交边界就绪检查。** `mstar worktree check --commit-boundary <json>` 校验有界的 `base..head` 区间：每个 commit 都在独立临时 detached worktree 中检出，并须通过调用方指定的 scoped `testCommand`；首个 red boundary 即停止运行，并给出失败的 commit、命令与退出/信号。`maxCommits`（默认 50）与 `timeoutMs`（默认 10000）为矩阵设界，`--harness` 仍是传输根上下文而非冲突选择器。
- **派发与层发布。** L2 就绪现为 worktree/分支隔离与提交边界全绿的合取：仅路径/分支对齐不构成就绪，新 wave 在其 commit 存在前把边界记为 pending，显式串行执行仍受支持但不豁免检查；red boundary 阻断层 ref 创建及其推送（`Build: pass` 须同时通过 build probe 与边界检查）。
