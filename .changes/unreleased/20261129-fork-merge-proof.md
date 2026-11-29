---
category: Fixed
packages: root, engine
---

- Fixed a **conflict-fork merge proof** that admitted an old common ancestor of the fork: a recorded conflict now reopens admission only when the observed head set contains the confirmed terminal repair event's own digest (`remoteEventHead`). An issue head that is the fork's ancestor, a surviving fork head, or any position the repair never reached does not contain it and stays blocked on the existing `remote.operation-conflict` refusal; a provider journal head set that carries the repair digest is the post-repair shape the project change admits.

<!-- CN -->
- 修复**冲突分叉合并证明**把分支的旧公共祖先误判为已合并的缺陷：已记录的冲突现在只有在观察到的 head 集合包含已确认终结修复事件自身的摘要（`remoteEventHead`）时才重新放行。若 issue 的 head 是分叉祖先、残余分叉 head，或修复从未到达的位置，集合中不含该摘要，就继续以既有的 `remote.operation-conflict` 拒绝；而 provider journal 的 head 集合若携带修复摘要，即为 project 变更所放行的修复后形态。
