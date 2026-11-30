---
category: Fixed
packages: root, engine
---

- Fixed a **conflict-fork merge proof** that admitted an old common ancestor of the fork: a recorded conflict now reopens admission only when the observation carries exactly one current head equal to the confirmed terminal repair event's own digest (`remoteEventHead`), the same rule for issue and project records. An ancestor, a surviving fork head, any later position, and a multi-head provider journal all stay blocked, and the blocked send is refused by the admission path with `remote.dispatch-refused`. A head that has moved past the repair does not recover by binding alone: the authorized owner publishes a successor generation, the lane is bound to it and re-observed, the registration is re-prepared under a new operation id, and only then dispatched.

<!-- CN -->
- 修复**冲突分叉合并证明**把分支的旧公共祖先误判为已合并的缺陷：已记录的冲突现在只有在观察结果恰好携带一个当前 head、且等于已确认终结修复事件自身的摘要（`remoteEventHead`）时才重新放行，issue 与 project 记录使用同一规则。分叉祖先、残余分叉 head、任何更晚的位置，以及多 head 的 provider journal 都继续被阻断；被阻断的发送由放行路径以 `remote.dispatch-refused` 拒绝。已越过修复位置的情形无法仅靠重新 bind 恢复：需由授权 owner 发布后继 generation，把 lane 绑定到该 generation 并重新观察，以新的 operation id 重新准备该注册，之后才能发送。
