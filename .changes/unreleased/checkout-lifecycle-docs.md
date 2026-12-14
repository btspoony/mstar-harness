---
category: Changed
packages: root
---

- Documented the **checkout lifecycle** in `skills/mstar-branch-worktree/references/worktree-cleanup.md`: a creator/owner/phase-trigger/lifetime/recovery inventory for the source, review, final-tree, fix, propagation, delivery and close checkouts, plus the K/P/R responsibility mapping stated as a mapping rather than new branch prefixes.
- Recorded the **public calls and their limits** in the same reference — `mstar worktree register` record/reactivate/release, `mstar plan prepare --protect-worktree-path` / `--unprotect-worktree-path`, and `mstar worktree cleanup` — with the normal-loop checkpoints, the retraction/resume sequence, recorded-checkout retention rule 4 and its machine codes, and the five operator-facing limits. Replaced the nonexistent `cleanup.refuse.facts-changed` citation with the shipped `worktree.cleanup.refused` stale-lease refusal, and pointed the `mstar-iteration`, `mstar-roles` and `mstar-branch-worktree` call sites at this sole body.

<!-- CN -->
- 在 `skills/mstar-branch-worktree/references/worktree-cleanup.md` 记录**检出生命周期**：source、review、final-tree、fix、propagation、delivery、close 七类检出的创建者/记录归属/阶段触发/存活期/恢复口径清单，并把 K/P/R 职责映射写清为映射，而不是新的分支前缀。
- 同一 reference 记录**公开调用与其边界**——`mstar worktree register` 的记录/reactivate/释放、`mstar plan prepare --protect-worktree-path` / `--unprotect-worktree-path`、`mstar worktree cleanup`——连同正常循环检查点、撤回/恢复顺序、recorded-checkout 保留规则 4 及其机器码，以及操作者必知的五条限制。把不存在的 `cleanup.refuse.facts-changed` 引用替换为实际发布的 `worktree.cleanup.refused` 过期租约拒绝，并让 `mstar-iteration`、`mstar-roles`、`mstar-branch-worktree` 的 call site 指回这个唯一正文。
