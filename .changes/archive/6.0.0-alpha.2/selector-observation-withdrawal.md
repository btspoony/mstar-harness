---
category: Added
packages: root, engine, commands
---

- **Explicit selector-observation withdrawal.** A checkout that recorded `collaboration-selector-observation.json` kept refusing `collaboration.stale-binding` after its canonical origin stopped publishing `refs/heads/mstar-collaboration-authority`, with no supported way out. The CLI-only `mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>` now clears it: a live lookup must prove the origin reachable and the ref absent, the observation must belong to this repository, and the create-only receipt is published BEFORE the first removal, so the evidence outlives the files it names. A still-published selector, an unreachable origin, a foreign observation, a malformed binding and a cache with any unsettled outbox intent all refuse `collaboration.withdrawal-refused` and remove nothing; a v3 remote binding is retired only behind a proven zero-intent cache, and a v2 binding is retained.
- **Mode and observation coverage wording now matches the code.** The collaboration authority spec and boundary knowledge state that the *resolved* mode — the declared value or the `local` default — is what a published selector is compared against, and that a confirmation failing after the first probe still records the commit it saw.

<!-- CN -->
- **新增显式的选择器观测撤回。** 已记录 `collaboration-selector-observation.json` 的检出，在规范 origin 不再发布 `refs/heads/mstar-collaboration-authority` 之后会一直以 `collaboration.stale-binding` 拒绝，此前没有受支持的退出方式。现在 CLI 专用的 `mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>` 可以清除它：实时查询必须证明 origin 可达且该 ref 不存在，观测必须属于本仓库，且只创建不覆盖的回执在第一次删除之前先行发布，因此证据比它所述的文件更长久。选择器仍在发布、origin 不可达、观测属于其他仓库、绑定格式损坏、缓存仍存在未结算的 outbox 意图，都会以 `collaboration.withdrawal-refused` 拒绝且不删除任何东西；v3 远程绑定只在该缓存被证明零未结算意图后退役，v2 绑定则保留。
- **模式与观测覆盖的措辞已与代码一致。** 协作权威规范与边界知识现已说明：与已发布选择器比较的是**解析后的模式**（声明值或 `local` 默认值），并且第一次探测之后的确认失败仍会记录它看到的 commit。
