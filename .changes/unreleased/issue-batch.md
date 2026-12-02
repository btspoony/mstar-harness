---
category: Added
packages: root, engine, commands, cli
---

- **Atomic local issue batch**: `mstar issue batch --file <manifest|-> --actor <role> [--operation-id <id>]` applies up to 100 mutations in one transaction with one store-revision advance. `add`, `occurrence`, `triage`, `close`, `reopen`, `move`, `link` and `assign-milestone` compose in order, and any refusal rolls back every item and the batch receipt.
- **Two diagnostic shapes**: a structurally invalid manifest is refused before any write with one `details.errors` entry per failure — `{index, op, path, code, message}` — under the first entry's code (`issue.invalid-payload`, or the more specific disposition code), while a coded refusal from an item's body — `IssueError` or `StoreError`, the latter also covering the lane's raw `issue.move-in-progress` abort normalized to `collaboration.operation-partial` — keeps its own code and details and gains `details.index` and `details.op` (plus its issue id). A missing store pin is reported once at the manifest-root path `expectStore`.
- **References and store CAS inside one batch**: an item may name an earlier item as `$<index>` or by its portable `mstar:issue:<uuid>` id; a manifest that moves an issue or assigns a milestone must carry `expectStore`, compared against the revision the batch found on entry, so an earlier item's advance does not invalidate a later move.
- **Replay, not a second subscription**: an identical manifest replays its recorded receipt (`replayed: true`), a different manifest under the same operation id refuses `store.operation-conflict`, and an issue is deleted by `close` with disposition `obsolete` — append-only, evidence-required and reopenable — not by a separate delete op.
- **Local authority only**: `issue batch` refuses `collaboration.mode-unavailable` under `remote`, and the manifest schema publishes through `mstar schema --command issue.batch`; payload- and scope-shaped batch refusals name that same schema command in their recovery.

<!-- CN -->
- **本地 issue 原子批处理**：`mstar issue batch --file <manifest|-> --actor <role> [--operation-id <id>]` 在一个事务内应用最多 100 个变更，只推进一次 store revision。`add`、`occurrence`、`triage`、`close`、`reopen`、`move`、`link`、`assign-milestone` 按顺序组合，任一步拒绝则回滚全部条目与该批回执。
- **两种诊断结构**：结构非法的 manifest 在任何写入之前被拒绝，每个失败项对应一条 `details.errors` —— `{index, op, path, code, message}` —— 外层 code 取第一条（`issue.invalid-payload` 或更具体的处置码）；事务内条目自身抛出的编码拒绝（`IssueError` 或 `StoreError`，后者也承接车道 `issue.move-in-progress` 原始中止归一出的 `collaboration.operation-partial`）保留其 code 与 details，并追加 `details.index`、`details.op`（以及其 issue id）。缺失的 store pin 只在 manifest 根路径 `expectStore` 报告一次。
- **批内引用与 store CAS**：条目可用 `$<index>` 或可移植的 `mstar:issue:<uuid>` id 引用更早的条目；包含 move 或 assign-milestone 的 manifest 必须携带 `expectStore`，与批处理进入时读到的 revision 比较，因此前面条目的推进不会让后面的 move 失效。
- **重放而非再次订阅**：相同 manifest 重放已记录的回执（`replayed: true`）；同一 operation id 下的不同 manifest 以 `store.operation-conflict` 拒绝；删除 issue 由 `close` + `obsolete` 处置表达 —— 追加写入、需要移除证据、可重新打开 —— 而不是单独的 delete 操作。
- **仅限本地权威**：`issue batch` 在 `remote` 下以 `collaboration.mode-unavailable` 拒绝；manifest 结构通过 `mstar schema --command issue.batch` 发布，payload 与 scope 类的 batch 拒绝 recovery 指向同一 schema 命令。
