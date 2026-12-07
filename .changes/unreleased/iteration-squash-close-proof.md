---
category: Added
packages: root, engine
---

- Iteration terminal close now accepts a provider squash merge when a **non-merge commit on the target branch's first-parent line** after the delivery/target fork carries the delivery tip's exact Git tree. Side-branch snapshots and merge commit trees do not qualify; the proof stays local and read-only, and needs no new evidence member or layer-ref rewrite.

<!-- CN -->
- 迭代终态关闭现在接受 provider squash 合并：delivery/target 分叉点之后，**目标分支 first-parent 主线上的非 merge 提交**须与 delivery tip 的 Git 树完全一致。侧分支快照与 merge 提交的树都不构成证明；证明保持本地只读，无需新增证据字段或重写 layer ref。
