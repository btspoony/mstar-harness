---
category: Changed
packages: engine
---

- A `remote` checkout now registers a workflow or iteration as a local execution write: `mstar workflow register` and `mstar iteration register` commit the workflow or iteration rows, their plan rows and a `catalogRevision: 0` receipt in one ACTIVE transaction, with no catalog delta, composite reservation, catalog binding or provider intent. An empty outbox and no collaboration database are enough, and registration consults no provider access or authorization.
- A registration reservation an earlier release prepared still owns its frozen provider intent: reissuing that registration under the reservation's operation id resumes it and finalizes the local lifecycle once the confirmed effect is recorded, while any other operation id refuses `collaboration.operation-partial` and creates no lifecycle. `local` and `mirror` registration keeps its single atomic transaction over the catalog delta and the execution rows, and explicit remote catalog, issue and milestone writes keep their outbox path.

<!-- CN -->
- `remote` 检出中的 workflow / iteration 注册现在是一次本地执行写入：`mstar workflow register` 与 `mstar iteration register` 在同一个 ACTIVE 事务里写入 workflow 或 iteration 行、其 plan 行与 `catalogRevision: 0` 回执，不再写 catalog delta、composite 预留、catalog binding 或 provider intent。空 outbox、无 collaboration 数据库即可注册，注册过程不查询也不使用任何 provider 访问或授权。
- 早期版本留下的注册预留仍然拥有其已冻结的 provider intent：用该预留的 operation id 重发同一注册会恢复它，并在确认效果被记录后收口本地生命周期；任何其他 operation id 以 `collaboration.operation-partial` 拒绝且不创建生命周期。`local` 与 `mirror` 的注册仍以单个事务同时写入 catalog delta 与执行行，显式的 remote catalog / issue / milestone 写入保留其 outbox 路径。
