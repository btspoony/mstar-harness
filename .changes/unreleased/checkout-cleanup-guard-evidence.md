---
category: Fixed
packages: engine
---

- **A failed registration probe preserves the temporary checkout.** When `git worktree list --porcelain` fails during final-tree delivery cleanup, the check now keeps the temporary checkout and its parent directory and says so, instead of deleting them and leaving a Git registration whose directory is gone. The reported recovery inspects the registration, removes or prunes it as appropriate, and deletes the preserved directories afterwards.

<!-- CN -->
- **注册探测失败时保留临时检出。** 最终树交付清理中 `git worktree list --porcelain` 失败时，检查现在保留临时检出及其父目录并明确说明，而不再删除它们、留下一个目录已消失的 Git 注册记录。报告中的恢复步骤会先检查注册状态，按需移除或 prune，之后再删除保留的目录。
