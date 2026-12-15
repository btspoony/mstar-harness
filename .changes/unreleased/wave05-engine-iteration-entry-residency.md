---
category: Changed
packages: root, cli, commands, engine
---

- **Recorded main-worktree residency for workflow entry and L1:** `mstar worktree verify --entry` and L1 resolve the recorded plan `main_worktree_branch` declaration through the shared plan frontmatter reader. An `origin/main` branch base with main resident on the recorded branch now passes; switched or detached main refuses `worktree.main.residency-switched`; missing, unreadable, malformed and conflicting declarations refuse `worktree.main.declaration-{missing,unreadable,malformed,conflicting}`. Standalone plans require the header declaration, `--main-branch` still overrides L1 only, and delivery-checkout checks remain enforced. Covers duplicate I-001509.

<!-- CN -->
- **工作流入口与 L1 按记录的主工作树驻留分支校验：** `mstar worktree verify --entry` 与 L1 通过共享的 plan frontmatter 读取器解析已记录的 plan `main_worktree_branch` 声明。`branch.base` 为 `origin/main` 且主工作树位于记录分支时可正常通过；主工作树被切换或分离时以 `worktree.main.residency-switched` 拒绝；声明缺失、不可读、格式错误或相互冲突时分别以 `worktree.main.declaration-{missing,unreadable,malformed,conflicting}` 拒绝。独立 plan 也必须声明该字段，`--main-branch` 仍仅覆盖 L1，交付工作树检查保持不变。同时覆盖重复项 I-001509。
