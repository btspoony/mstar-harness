---
category: Changed
packages: root
---

- Added a **versioned bridge runbook** for a legacy schema-18 combined store: published `5.0.0`/`5.0.1`/`5.1.0` are the bridge line, `5.2.0` and later refuse the store, and the 4.x line has no collaboration publisher. It gives the exact order — consistent backup, upgrade on an isolated copy, read-only preflight, single-row cleanup on that copy only, plan/apply/activate, manifest review, retain the original, adopt, upgrade, move the intermediate store aside, `store init`, readback.
- Added a **read-only preflight and classification**: a foreign-key blocker confined to disposable execution tables is removed as one named row on a copy (`changes() == 1`, no count delta elsewhere, zero FK violations, `integrity_check` ok); a collaboration or unknown blocker is never cleaned. Whole-copy verification at activation stays strict.
- Changed `store.schema-unsupported`, `collaboration.stale-binding`, `collaboration.cutover-conflict`, `collaboration.backup-incomplete` and `store init --discard-legacy` refusals to name the **next supported action**: the bridge line, `store collaboration adopt`, the isolated cleanup, or a plain `mstar store init`.
- Changed `store collaboration adopt` to bind a lane at **any supported generation**, so a lane an earlier release published is adopted and then upgraded; provenance, scope, lineage and claim checks are unchanged.
- Changed `store init --discard-legacy` to admit an ACTIVE lane whose active cutover publication describes the live generation, so file-era inputs left after the schema-18 bridge are moved to `retired-legacy/<epoch>/` and recorded in `legacy_input_retirement` without being imported into the lane.

<!-- CN -->
- 新增**带版本的桥接运行手册**，面向旧的 schema-18 合并存储：已发布的 `5.0.0`/`5.0.1`/`5.1.0` 是桥接线，`5.2.0` 及之后拒绝该存储，4.x 线没有协作发布者。手册给出精确顺序——一致性备份、在隔离副本上升级、只读预检、仅在副本上清理单行、plan/apply/activate、核对清单、保留原始存储、adopt、upgrade、把中间存储移走、`store init`、回读验证。
- 新增**只读预检与分类**：仅限于一次性执行表的外键阻塞，可在副本上按指定行删除（`changes() == 1`、其他表计数无变化、零外键违规、`integrity_check` 为 ok）；协作类或未知阻塞绝不清理。激活时的整副本校验保持严格。
- `store.schema-unsupported`、`collaboration.stale-binding`、`collaboration.cutover-conflict`、`collaboration.backup-incomplete` 和 `store init --discard-legacy` 的拒绝现在指出**下一步受支持的操作**：桥接线、`store collaboration adopt`、隔离清理，或普通的 `mstar store init`。
- `store collaboration adopt` 现可绑定**任一受支持的代际**，早期版本发布的 lane 可先 adopt 再 upgrade；来源、范围、谱系与 claim 校验不变。
- `store init --discard-legacy` 现接受带有活跃 cutover 发布记录的 ACTIVE lane，因此 schema-18 桥接后残留的 file-era 输入会被移入 `retired-legacy/<epoch>/` 并记录到 `legacy_input_retirement`，不会导入 lane。
