---
category: Fixed
packages: engine, commands
---

- **A failed registration probe preserves the temporary checkout.** When `git worktree list --porcelain` fails during final-tree delivery cleanup, the check now keeps the temporary checkout and its parent directory and says so, instead of deleting them and leaving a Git registration whose directory is gone. The reported recovery inspects the registration, removes or prunes it as appropriate, and deletes the preserved directories afterwards. That recovery also lists ignored files (`git status --porcelain --ignored`) and requires copying needed ignored output out before removal, because `git add -A` cannot capture ignored paths.
- **Cleanup proves each removal against the plan that authorized it.** A checkout whose head moved between the invocation's first inventory read and the destructive wave's own re-plan is now removed instead of refused, while a checkout that moves after that plan is still refused with the plan-observed and live facts named.
- **A detached checkout is removed only while a surviving ref holds its commit.** Every detached checkout is proved, not just a delivery or recorded operation one: an ordinary feature checkout detached at a commit no ref contains is retained with its recovery instead of removed with its commit left unreferenced.
- **Deferral and branch deletion read the branch wave's own inventory.** A checkout that switches onto a merge-evidence base before the opening plan is deferred until the branch waves finish, and `git branch -d` runs from the checkout that plan finds on that base, so a dependent branch merged only into the base no longer needs the invocation's first read to have seen it.

<!-- CN -->
- **注册探测失败时保留临时检出。** 最终树交付清理中 `git worktree list --porcelain` 失败时，检查现在保留临时检出及其父目录并明确说明，而不再删除它们、留下一个目录已消失的 Git 注册记录。报告中的恢复步骤会先检查注册状态，按需移除或 prune，之后再删除保留的目录。该恢复步骤还会列出 ignored 文件（`git status --porcelain --ignored`），并要求在移除前把需要的 ignored 产物复制出去，因为 `git add -A` 无法收录 ignored 路径。
- **清理按授权该次删除的计划校验。** 检出在调用的首次盘点与破坏性波次自身的重新计划之间移动 HEAD 时，现在按计划事实移除，而不再误拒；在计划之后才移动的检出仍会被拒绝，并给出计划观测与实际观测的事实。
- **只有存活引用仍持有提交时才移除游离检出。** 现在对每个游离检出都做可达性证明，而不只针对交付或已记录操作检出：普通功能分支检出若游离在任何引用都不包含的提交上，会被保留并给出恢复步骤，而不再连同其唯一引用一起被移除。
- **延后与分支删除读取该分支波次自身的盘点。** 在开波计划之前切换到合并证据基的检出会被延后到分支波次结束，`git branch -d` 从该计划所见的基检出执行，因此只合并进基的依赖分支不再依赖调用首次读取恰好看到它。
