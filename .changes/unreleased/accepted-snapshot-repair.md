---
category: Fixed
packages: root
---

- **An iteration's recorded accepted close snapshot is now repairable after the reviewed delivery line advances.** `mstar workflow delivery-snapshot --workflow <id> --head-ref <ref> --head-sha <sha> --reason <text>` replaces only `delivery.accepted_floor`, after proving in the recorded delivery checkout that the replacement is a commit there, strictly descends from the recorded snapshot, and is already contained in both the current delivery line and the resolved delivery target. Stale, foreign, unmerged or non-descendant replacements refuse with the recorded state untouched, and a repaired snapshot unblocks the existing close proof.

<!-- CN -->
- **当评审通过的交付线在首次接受快照之后继续前进时，现在可以修复迭代记录的接受收尾快照。** `mstar workflow delivery-snapshot --workflow <id> --head-ref <ref> --head-sha <sha> --reason <text>` 只替换 `delivery.accepted_floor`，并在记录的交付 checkout 中证明：替换提交存在于该 checkout、严格派生于已记录的接受快照，且已同时包含在当前交付线与解析出的交付目标中。过期、外来、未合并或非派生的替换都会被拒绝且不改变记录状态；修复后的快照可解除既有收尾证明的阻塞。
