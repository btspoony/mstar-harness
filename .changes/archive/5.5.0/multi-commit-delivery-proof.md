---
category: Fixed
packages: root, engine, commands
---

- Fixed the delivery proof for a delivery that landed as several squashes: `mstar workflow evidence` now accepts `merge: { commits: [...] }` in landing order beside the single `merge: { commit }`, and the terminal close proves the aggregate against it — every recorded commit must exist and be contained in the target, and the **last** one must carry the tip's content for every path the delivery changed between its fork point and its tip. Paths the delivery never changed prove nothing, so unrelated commits still refuse.
- The existing shapes are unchanged: a delivery tip contained in the target, a delivery whose every commit is patch-equivalent upstream, and one recorded commit carrying the delivery's own diff all prove exactly as before, and a single squash lands through the single-commit form.
- The refusals name their own cause and recovery: an entry that is absent from the checkout, one that never landed in the target, and a last landing that lacks named changed paths each say which commit and which paths, and the close prints those repairs (fetch the target, record the provider commit, restore the delivery ref, or record a conflict-resolved squash as stopped) instead of its generic lifecycle sentence. Validation stays aggregated: one response names every malformed `merge.commits` entry.

<!-- CN -->
- 修复以多次 squash 落地的交付的合并证明：`mstar workflow evidence` 现在在单个 `merge: { commit }` 之外接受按落地顺序排列的 `merge: { commits: [...] }`，终态关闭据此证明交付聚合——每条记录的提交都必须存在且被目标分支包含，且**最后一条**必须在交付自 fork 点到 tip 改动过的每个路径上带有 tip 的内容。交付从未改动的路径不构成证明，因此无关提交仍会被拒绝。
- 既有形态保持不变：交付 tip 被目标包含、交付的每个提交在上游都有 patch 等价提交、以及单条记录提交携带交付自身 diff，三种证明行为与之前完全一致；单次 squash 仍通过单提交形态完成。
- 拒绝文案自带原因与恢复路径：检出中不存在的条目、从未落入目标的条目、以及缺少点名改动路径的最后一次落地，都会指出是哪条提交与哪些路径；关闭会打印这些修复说明（拉取目标、记录 provider 提交、恢复交付引用，或把冲突解决的 squash 记录为 stopped），而不再给出通用的生命周期文案。校验仍为聚合式：一次响应即列出所有不合法的 `merge.commits` 条目。
