---
category: Fixed
packages: root,engine
---

- **Same-tree close successors are recordable.** A fully landed iteration that advances its delivery history without changing the tree can now record its close delta: `delivery_close` accepts a distinct successor commit whose tree equals its base, while the equal-base, missing-predecessor, moved-head, unattached-checkout and result-without-base refusals are unchanged. The terminal close proves the chain by one of three routes: an ancestor tip; a non-merge target first-parent commit at or after the fork carrying the tip's exact tree, where the fork commit itself counts only when it sits on that first-parent line (reachability through a merged side branch never does); or a tip carrying the current target's exact tree. The latter two additionally require the accepted snapshot on the target's first-parent history at or after the accepted/target fork, so a dropped-content landing or an unrelated side branch still refuses, while a normal merge-commit landing plus a recorded same-tree successor closes without a squash. Recording a successor is independent of landing and never completes a workflow by itself.

<!-- CN -->
- **同树 close successor 可记录。** 已完整落地的迭代在不改变树的情况下推进交付历史时，现在可记录其 close delta：`delivery_close` 接受与 base 同树的 distinct successor commit，而 equal-base、缺失 predecessor、head 移动、非 detached checkout 与 result 不含 base 的拒绝保持不变。终端 close 以三条路线之一证明整链：ancestor tip；fork 之后（含 fork 提交）target first-parent 上携带 tip 精确树的非 merge 提交——其中 fork 提交本身仅当它位于该 first-parent 线上才计入，经 merge 的 side branch 可达永不计入；或 tip 树等于当前 target。仅后两条额外要求 accepted 快照在 accepted/target fork 后出现在 target first-parent 历史，因此丢弃交付内容的落地或无关 side branch 仍被拒绝，而普通 merge-commit 落地加已记录同树 successor 无需 squash 即可关闭。记录 successor 独立于落地，且本身从不完成 workflow。
