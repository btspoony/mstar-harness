---
category: Added
packages: root, engine, commands, cli
---

- **Bounded remote bulk migration**: `mstar store collaboration migrate-export --harness <abs> --project <id> --migration-id <uuid> --out <abs>` exports one project's issues, their five history members and its milestones from one read snapshot, publishes the portable manifest create-only, and discloses its digest and item counts (fixes #938).
- **Windowed admission over the existing outbox**: after `remote bind` and one `remote observe`, `mstar store collaboration remote migrate-admit --harness <abs> --project <id> --input <manifest> [--from <i>]` admits at most 100 items per window, each keyed and attempt-numbered. The milestone set counts as one item, so a manifest with milestones takes 99 issues plus the milestone item at `--from 0` and the next window starts at `--from 99`, while a manifest without milestones takes 100 issues per window. An earlier unsettled intent of the binding refuses `remote.dispatch-refused` (FIFO) and the admission writes nothing.
- **One-transaction receipts, per-item recovery**: `mstar store collaboration remote migrate-receipt --harness <abs> --input <receipts>` settles a whole window in one transaction and invalidates the observation base at most once; a partial receipt is legal, and every item remains an ordinary `remote_outbox` intent recoverable with `outbox-reconcile`, `outbox-resolve` or `outbox-abandon`. A provably-unsent item is re-admitted under a new attempt with a fresh operation id.
- **Lane v9 and published documents**: the collaboration lane gains `remote_outbox_batches` plus `remote_outbox.batch_id` and `migration_key`; the admission manifest and receipt shapes publish through `mstar schema --command store.collaboration.remote.migrate-admit|migrate-receipt`.

<!-- CN -->
- **有界 remote 批量迁移**：`mstar store collaboration migrate-export --harness <abs> --project <id> --migration-id <uuid> --out <abs>` 从一次读快照导出单个项目的 issues、其五项历史成员与 milestones，以 create-only 方式发布可移植 manifest，并披露摘要与条目计数（修复 #938）。
- **基于既有 outbox 的分窗准入**：在 `remote bind` 与一次 `remote observe` 之后，`mstar store collaboration remote migrate-admit --harness <abs> --project <id> --input <manifest> [--from <i>]` 每个窗口最多准入 100 项，逐项按 key 与 attempt 编号。milestone 集合计为一项，因此带 milestone 的 manifest 在 `--from 0` 取 99 个 issue 加 milestone 项，下一窗口从 `--from 99` 开始；不带 milestone 的 manifest 每窗口 100 个 issue。绑定上仍有未结算的既有 intent 时，写入前以 `remote.dispatch-refused` 按 FIFO 拒绝，本次准入不写入任何内容。
- **单事务回执，逐项恢复**：`mstar store collaboration remote migrate-receipt --harness <abs> --input <receipts>` 在一个事务内结算整个窗口，并使观测基线至多失效一次；部分回执合法，每一项仍是普通 `remote_outbox` intent，可用 `outbox-reconcile`、`outbox-resolve` 或 `outbox-abandon` 恢复。可证明未发送的项以新的 attempt 与新的 operation id 重新准入。
- **lane v9 与公开文档**：collaboration lane 新增 `remote_outbox_batches` 以及 `remote_outbox.batch_id`、`migration_key`；准入 manifest 与回执结构通过 `mstar schema --command store.collaboration.remote.migrate-admit|migrate-receipt` 发布。
