---
category: Fixed
packages: root, engine
---

- **Terminal adoption relinquishes the invoking coordinator's own ACTIVE row:** an unregistered header whose current-epoch ACTIVE coordinator row names the adopting session no longer refuses its generated settlement as self-settlement. The adoption revokes that caller-owned row as a relinquishment without claiming the still-invoking session stopped, while every other addressed ACTIVE holder still needs stopped/reloaded attestation and a supplied proof naming the invoking session stopped still refuses. `mstar workflow resume --adopt` now completes from the bound coordinator itself and leaves no ACTIVE coordinator row behind. A supplied proof that names the caller stopped still refuses and its recovery names the omit-attestation or remove-caller correction.

<!-- CN -->
- **终态收养改为放弃调用方自己的 ACTIVE coordinator 行：** 未注册工作流头部的当前 epoch ACTIVE coordinator 行若就是发起收养的会话，其自动生成的结算不再被当作自我结算而拒绝。收养会把调用方自己的行作为放弃予以撤销，不会虚假声明仍在调用的会话已停止；其余被寻址的 ACTIVE 持有者仍需停止/重载证明，而显式提供并把调用方自身声明为已停止的证明仍会被拒绝。`mstar workflow resume --adopt` 现可由绑定该工作流的 coordinator 自身完成，且不留下任何 ACTIVE coordinator 行。显式证明若把调用方声明为已停止仍会被拒绝，其恢复提示会给出省略 --attestation 或移除调用方的修正方式。
