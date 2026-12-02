---
category: Changed
packages: engine
---

- A `remote` checkout now registers a workflow or iteration as a local execution write: `mstar workflow register` and `mstar iteration register` commit the workflow or iteration rows, their plan rows and a `catalogRevision: 0` receipt in one ACTIVE transaction, with no catalog delta, composite reservation, catalog binding or provider intent. An empty outbox and no collaboration database are enough, and registration consults no provider access or authorization.
- A registration reservation an earlier release prepared settles oldest first: only the oldest reservation's operation id may resume it — composite when it froze a provider intent, inside the execution-only transaction when it froze none — and any sibling operation id refuses `collaboration.operation-partial` and creates no lifecycle until the older reservation is settled, while a settlement with another reservation still enqueued, unconfirmed or conflicted also waits. `local` and `mirror` registration keeps the collaboration + execution composite, reporting `collaboration.operation-partial` for an outstanding half, and explicit remote catalog, issue and milestone writes keep their outbox path.

<!-- CN -->
- `remote` 检出中的 workflow / iteration 注册现在是一次本地执行写入：`mstar workflow register` 与 `mstar iteration register` 在同一个 ACTIVE 事务里写入 workflow 或 iteration 行、其 plan 行与 `catalogRevision: 0` 回执，不再写 catalog delta、composite 预留、catalog binding 或 provider intent。空 outbox、无 collaboration 数据库即可注册，注册过程不查询也不使用任何 provider 访问或授权。
- 早期版本留下的注册预留按最旧优先结算：只有最旧预留的 operation id 可以恢复它 —— 冻结了 provider intent 时经 composite 路径，未冻结时在 execution-only 事务内结算；任何兄弟 operation id 以 `collaboration.operation-partial` 拒绝，且在旧预留结算前不创建生命周期；仍有兄弟预留处于 enqueued / unconfirmed / conflict 时，结算同样须等待。`local` 与 `mirror` 的注册仍保持 collaboration + execution composite，分两阶段写入 catalog 效果与执行行，未完成的一半报告 `collaboration.operation-partial`；显式的 remote catalog / issue / milestone 写入保留其 outbox 路径。
