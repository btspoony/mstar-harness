---
category: Changed
packages: engine
---

- A `remote` checkout now registers a workflow or iteration as a local execution write: `mstar workflow register` and `mstar iteration register` commit the workflow or iteration rows, their plan rows and a `catalogRevision: 0` receipt in one ACTIVE transaction, with no catalog delta, composite reservation, catalog binding or provider intent. An empty outbox and no collaboration database are enough, and registration consults no provider access or authorization.
- A registration reservation an earlier release prepared settles by its own state: one that froze a provider intent resumes under the reservation's operation id through the composite path and finalizes the local lifecycle once the confirmed effect is recorded, while one that froze no provider effect settles inside the execution-only transaction that creates the local lifecycle, with no provider call. Any other operation id refuses `collaboration.operation-partial` and creates no lifecycle, and a settlement with a sibling reservation still enqueued, unconfirmed or conflicted waits until that sibling is settled. `local` and `mirror` registration keeps its single atomic transaction over the catalog delta and the execution rows, and explicit remote catalog, issue and milestone writes keep their outbox path.

<!-- CN -->
- `remote` 检出中的 workflow / iteration 注册现在是一次本地执行写入：`mstar workflow register` 与 `mstar iteration register` 在同一个 ACTIVE 事务里写入 workflow 或 iteration 行、其 plan 行与 `catalogRevision: 0` 回执，不再写 catalog delta、composite 预留、catalog binding 或 provider intent。空 outbox、无 collaboration 数据库即可注册，注册过程不查询也不使用任何 provider 访问或授权。
- 早期版本留下的注册预留按自身状态结算：冻结了 provider intent 的预留，用其 operation id 经 composite 路径恢复，并在确认效果被记录后收口本地生命周期；未冻结任何 provider 效果的预留，由同一 operation id 在创建本地生命周期的 execution-only 事务内结算，不发起任何 provider 调用。任何其他 operation id 以 `collaboration.operation-partial` 拒绝且不创建生命周期；仍有兄弟预留处于 enqueued / unconfirmed / conflict 时，结算须等该兄弟预留先结算。`local` 与 `mirror` 的注册仍以单个事务同时写入 catalog delta 与执行行，显式的 remote catalog / issue / milestone 写入保留其 outbox 路径。
