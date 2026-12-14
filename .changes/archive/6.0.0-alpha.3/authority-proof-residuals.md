---
category: Fixed
packages: root, engine, commands, cli
---

- Applied the recorded per-table discard set: workflow cleanup/discard now also deletes the workflow-keyed `dsh_ledger_events`, `dsh_accepted_identities` and `dsh_scan_bounds` host-state rows plus the `projection_plans`/`projection_leases` read projections, and deletes only `prepared` `execution_collaboration_intents` rows — `confirmed`/`declined` rows stay as cross-authority replay history, stated in `store-authority.md`.
- Recorded why terminal delivery repair needs no activation attestation: the repair ends no lifecycle, so an `ActivationAttestation` here would publish an empty stop list as though it had; the operation receipt plus the coordinator identity and positive header revision CAS are the provenance, and the unit suite asserts no attestation path is resolved.
- Replaced the prose help-copy assertions on `workflow.resume`/`workflow.cleanup`/`workflow.evidence` with flag and schema behaviour checks, so the close suite no longer pins user-facing wording.
- Derived each disposed session's attestation `host` from the caller's own identity source, recording `unknown` for a historical row instead of hard-coding `local`.
- `discarded.receipts` is now the change count of the pruning delete itself, removing the redundant pre-delete `count(*)` scan over unindexed `execution_operations`.
- A `workflow.discard-not-terminal` refusal for an already-terminal header that still holds an ACTIVE `execution_registry` row now names replaying that outcome's own close as the runnable next step; a non-terminal header keeps the lifecycle close.
- `mstar workflow cleanup --reason` rejects a whitespace-only value as a usage error (exit 2, `command.invalid-input`) while a real justification still validates.

<!-- CN -->
- 按已记录的逐表清单执行 discard：workflow cleanup/discard 现在同时删除 workflow 键下的 `dsh_ledger_events`、`dsh_accepted_identities`、`dsh_scan_bounds` 主机态行以及 `projection_plans`/`projection_leases` 读投影，并且只删 `prepared` 状态的 `execution_collaboration_intents` 行——`confirmed`/`declined` 行保留为跨授权重放历史，已在 `store-authority.md` 写明。
- 记录终态交付修复为何不需要激活证明：该修复不结束任何生命周期，在这里写 `ActivationAttestation` 会把空停机列表当成真的停过；来源由操作回执、coordinator 身份与正的头版本 CAS 共同构成，单元测试断言不解析任何证明路径。
- 把 `workflow.resume`/`workflow.cleanup`/`workflow.evidence` 中复述帮助文案的断言换成 flag 与 schema 行为断言，close 套件不再钉住面向用户的措辞。
- 被清理会话的证明 `host` 改为从调用方自身身份来源推导，历史行记录 `unknown`，不再硬编码 `local`。
- `discarded.receipts` 改为取清理删除本身的影响行数，去掉对无索引 `execution_operations` 的一次多余删除前 `count(*)` 扫描。
- 对已进入终态、但仍留有 ACTIVE `execution_registry` 行的 header，`workflow.discard-not-terminal` 拒绝现在给出「重放该终态自身的 close」作为可执行的下一步；非终态 header 仍指向生命周期 close。
- `mstar workflow cleanup --reason` 对纯空白值按用法错误处理（exit 2，`command.invalid-input`），真实理由仍正常通过。
