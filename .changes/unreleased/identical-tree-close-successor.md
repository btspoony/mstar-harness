---
category: Fixed
packages: root,engine
---

- **Same-tree close successors are recordable.** A fully landed iteration that advances its delivery history without changing the tree can now record its close delta: `delivery_close` accepts a distinct successor commit whose tree equals its base, while the equal-base, missing-predecessor, moved-head, unattached-checkout and result-without-base refusals are unchanged. The terminal close also accepts a reconciliation merge of the current target into the delivery line — the tip contains the target and carries its exact tree while still containing the accepted predecessor — and keeps refusing an unrelated side branch that merely shares that tree. Both non-ancestor proofs now additionally require the accepted snapshot's tree on the target's first-parent history at or after the accepted/target fork, so a reconciliation merge that drops delivered content still refuses. Recording a successor never completes a workflow by itself.

<!-- CN -->
- **同树 close successor 可记录。** 已完整落地的迭代在不改变树的情况下推进交付历史时，现在可记录其 close delta：`delivery_close` 接受与 base 同树的 distinct successor commit，而 equal-base、缺失 predecessor、head 移动、非 detached checkout 与 result 不含 base 的拒绝保持不变。终端 close 同时接受把当前 target 合并回交付线的 reconciliation merge——tip 包含 target 且树与之相同，并仍包含 accepted predecessor——而对仅共享该树的无关 side branch 继续拒绝。两条非 ancestor 证明现在还额外要求 accepted 快照的树出现在 target first-parent 历史中（从 accepted/target fork 起算），因此丢弃交付内容的 reconciliation merge 仍被拒绝。记录 successor 本身从不完成 workflow。
