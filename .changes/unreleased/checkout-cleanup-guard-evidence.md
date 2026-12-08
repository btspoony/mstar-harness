---
category: Fixed
packages: engine, commands
---

- **A failed registration probe preserves the temporary checkout.** When `git worktree list --porcelain` fails during final-tree delivery cleanup, the check now keeps the temporary checkout and its parent directory and says so, instead of deleting them and leaving a Git registration whose directory is gone. The reported recovery inspects the registration, removes or prunes it as appropriate, and deletes the preserved directories afterwards.
- **Cleanup proves each removal against the plan that authorized it.** A checkout whose head moved between the invocation's first inventory read and the destructive wave's own re-plan is now removed instead of refused, while a checkout that moves after that plan is still refused with the plan-observed and live facts named.

<!-- CN -->
- **注册探测失败时保留临时检出。** 最终树交付清理中 `git worktree list --porcelain` 失败时，检查现在保留临时检出及其父目录并明确说明，而不再删除它们、留下一个目录已消失的 Git 注册记录。报告中的恢复步骤会先检查注册状态，按需移除或 prune，之后再删除保留的目录。
- **清理按授权该次删除的计划校验。** 检出在调用的首次盘点与破坏性波次自身的重新计划之间移动 HEAD 时，现在按计划事实移除，而不再误拒；在计划之后才移动的检出仍会被拒绝，并给出计划观测与实际观测的事实。
