---
category: Fixed
packages: root
---

- Fixed **local and mirror collaboration lanes refusing writes with `remote.selector-unavailable` when the origin cannot be reached**. A lane that has neither observed a selector nor recorded a remote binding now keeps its declared local authority, so a collaboration-backed write such as `plan complete` commits again; `remote` mode still fails closed, and a checkout that already observed a selector or is recorded as bound to one still refuses an unavailable or deleted ref.
- The refusal for an unprovable selector now states the rule that applies to every mode instead of a remote-only one, and names the supported recovery.

<!-- CN -->
- 修复**local / mirror 协作模式在 origin 不可达时以 `remote.selector-unavailable` 拒绝写入**的问题：既未观测过 selector、也未记录 remote binding 的仓库现沿用其声明的本地权威，`plan complete` 等协作写入恢复正常提交；`remote` 模式仍然失败关闭，已观测 selector 或已记录 remote binding 的仓库在查找不可用或 ref 已被删除时仍会拒绝。
- 无法证明 selector 时的拒绝文案改为说明适用于所有模式的规则，并给出受支持的恢复步骤。
