---
category: Breaking
packages: root, engine, commands, cli
---

- **Registration is one execution transaction in every mode**: `mstar workflow register` and `mstar iteration register` commit their workflow/plan rows, catalog delta, pin and binding together with the receipt, and roll the whole registration back on any refusal; `local`, `mirror` and `remote` checkouts no longer open a collaboration lane or freeze a provider intent for registration.
- **Three outcomes, no half states**: an identical request replays its recorded receipt (`replayed: true`), a different request under the same operation id refuses `execution.operation-conflict`, and a stale catalog expectation refuses `catalog.revision-conflict`; `prepare` reads its catalog facts and pending-journal state inside its own transaction.
- **The composite plumbing is deleted**: registration and execution-import reservations, the split journal and the remote registration resume are gone, `execution-import` is execution-only, and collaboration composites are limited to the issue-writing kinds (`residual-add`, `residual-close`, `issue-move`).
- **Prepared legacy registrations no longer resume**: `store upgrade` refuses `store.upgrade-composite-open` and names every prepared `execution-register`/`execution-import` row. Release each through `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>` (idempotent when already declined, refused when confirmed), and v24 archives terminal legacy rows as evidence in `execution_collaboration_intents_legacy`.

<!-- CN -->
- **注册在每种模式下都是单个执行事务**：`mstar workflow register` 与 `mstar iteration register` 把 workflow/plan 行、catalog delta、pin、binding 与回执一并提交，任一步拒绝则整体回滚；`local`、`mirror`、`remote` 检出都不再为注册打开 collaboration lane 或冻结 provider intent。
- **三种结果，没有半完成状态**：相同请求重放已记录的回执（`replayed: true`）；同一 operation id 下的不同请求以 `execution.operation-conflict` 拒绝；过期的 catalog 期望以 `catalog.revision-conflict` 拒绝。`prepare` 在自己的事务内读取 catalog 事实与未结算 journal 状态。
- **composite 机制已删除**：注册与 execution-import 预留、split journal、remote 注册恢复全部移除；`execution-import` 只写执行存储；collaboration composite 仅保留写入 issue 的三类（`residual-add`、`residual-close`、`issue-move`）。
- **旧版 prepared 注册不再恢复**：`store upgrade` 以 `store.upgrade-composite-open` 拒绝并逐行点名每个 prepared `execution-register`/`execution-import` 行。用 `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>` 逐条释放（已 declined 时幂等，已 confirmed 时拒绝），v24 把终态旧行作为证据归档到 `execution_collaboration_intents_legacy`。
