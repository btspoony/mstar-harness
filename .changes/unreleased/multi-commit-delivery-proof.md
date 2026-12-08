---
category: Fixed
packages: root, engine, commands
---

- Fixed the delivery proof for a delivery that landed as several squashes: `mstar workflow evidence` now accepts `merge: { commits: [...] }` in landing order beside the single `merge: { commit }`, and the terminal close proves the aggregate against it — every recorded commit must exist and be contained in the target, the **last** one must carry the tip's content for every path the delivery changed between its fork point and its tip, and no recorded landing may change a path outside the delivery's own content. The list is for a delivery that changed something: a delivery whose tip has its fork point's tree proves nothing that way, and any landed commit would satisfy it, so the close refuses that case instead of passing.
- The several form is never weaker than the single-commit form: a one-entry list, and a list that repeats an entry, are refused at the write with `merge.commit` as their recovery, because the patch-id comparison on that form also rejects a landing carrying extra content, which the per-path rule never looks at.
- The existing shapes are unchanged: a delivery tip contained in the target, a delivery whose every commit is patch-equivalent upstream, and one recorded commit carrying the delivery's own diff all prove exactly as before, and a single squash lands through the single-commit form.
- The refusals name their own cause and recovery: an entry that is absent from the checkout, one that never landed in the target, a last landing that lacks named changed paths, a landing that carries content the delivery never had, and a delivery with no changed path each say which commit and which paths, and the close prints those repairs (fetch the target, record the provider commit, restore the delivery ref, or record an outcome with no local proof as stopped) instead of its generic lifecycle sentence. Validation stays aggregated: one response names every malformed `merge.commits` entry.
- A stored delivery block whose `merge` member carries any other spelling is now refused by name when the snapshot is validated, instead of being read as an absent member.

<!-- CN -->
- 修复以多次 squash 落地的交付的合并证明：`mstar workflow evidence` 现在在单个 `merge: { commit }` 之外接受按落地顺序排列的 `merge: { commits: [...] }`，终态关闭据此证明交付聚合——每条记录的提交都必须存在且被目标分支包含，**最后一条**必须在交付自 fork 点到 tip 改动过的每个路径上带有 tip 的内容，且任何一条落地都不得改动交付自身内容之外的路径。该形态用于确实改动了内容的交付：若交付 tip 的树与其 fork 点相同，则任何已落地提交都能满足逐路径规则，证明为空，关闭会直接拒绝而不是通过。
- 多条目形态绝不弱于单提交形态：一条的列表与重复条目的列表在写入时即被拒绝，恢复路径是改用 `merge.commit`——该形态的 patch-id 比较还能拒绝携带额外内容的落地，而逐路径规则从不检查这一点。
- 既有形态保持不变：交付 tip 被目标包含、交付的每个提交在上游都有 patch 等价提交、以及单条记录提交携带交付自身 diff，三种证明行为与之前完全一致；单次 squash 仍通过单提交形态完成。
- 拒绝文案自带原因与恢复路径：检出中不存在的条目、从未落入目标的条目、缺少点名改动路径的最后一次落地、携带交付从未有过的内容的落地、以及没有任何改动路径的交付，都会指出是哪条提交与哪些路径；关闭会打印这些修复说明（拉取目标、记录 provider 提交、恢复交付引用，或把没有本地证明的情形记录为 stopped），而不再给出通用的生命周期文案。校验仍为聚合式：一次响应即列出所有不合法的 `merge.commits` 条目。
- 已存储的交付块若 `merge` 成员为其他拼写，快照校验将按其名称拒绝它，而不再读作缺失成员。
