---
category: Fixed
packages: root, engine
---

- Fixed a **conflict-fork merge proof** that admitted an old common ancestor of the fork: a recorded conflict now reopens admission only when the observation carries a single current head equal to the confirmed terminal repair event's own digest. Any other head — the fork's ancestor, a surviving fork head, or a later provider write on top of the repair — stays blocked and keeps the existing `remote.operation-conflict` refusal.

<!-- CN -->
- 修复**冲突分叉合并证明**把分支的旧公共祖先误判为已合并的缺陷：已记录的冲突现在只有在观察结果携带的唯一当前 head 等于已确认终结修复事件自身的摘要时才重新放行。其它任何 head（分叉祖先、残余分叉 head、或在修复之上产生的后续写入）继续被阻断，并保持既有的 `remote.operation-conflict` 拒绝。
