---
category: Fixed
packages: root
---

- **Cleanup failure classification.** Every expected `worktree cleanup` operator blocker now refuses with `worktree.cleanup.refused` from its throw site: an unresolvable main worktree, a missing harness, an unreadable live worktree inventory, branch/worktree merge-evidence mismatches, a failed branch or worktree removal, and a `git push --force-with-lease` rejected as a stale lease because the remote tip moved since the plan. Everything genuinely unexpected — a programming fault, a cancellation, a non-stale push failure (network, auth, permission) — stays unclassified and reaches the shared classifier, so it can no longer masquerade as an operator-repairable refusal.
- **Scoped header-revision retry.** A `workflow evidence` header-revision conflict publishes the terminal repair's retry in `next[]` beside the `status validate` re-read, both naming the resolved store, so the continuation is runnable from a fresh process instead of living only in the recovery prose.

<!-- CN -->
- **清理失败分类。** `worktree cleanup` 中所有面向操作者的预期阻塞现在都在抛出点以 `worktree.cleanup.refused` 拒绝：无法解析主 worktree、harness 缺失或无法读取、无法读取实时 worktree 清单、分支/worktree 合并证据不匹配、分支或 worktree 删除失败，以及 `git push --force-with-lease` 因远端在计划后前移而被判为 stale lease。真正意外的情况——程序错误、取消、非 stale 的 push 失败（网络、认证、权限）——保持未编码，交由统一分类器，不再伪装成可修复的拒绝。
- **带作用域的版本冲突重试。** `workflow evidence` 的 header 版本冲突在 `next[]` 中与 `status validate` 复查并列给出终态修复的重试命令，两者都指向已解析的存储，使续跑命令可在新进程中直接执行，而不再只存在于恢复文案里。
