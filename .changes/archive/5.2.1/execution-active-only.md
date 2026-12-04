---
category: Breaking
packages: root, engine, commands, cli, dsh, omp
---

- **Execution state is active-only.** A fresh execution store creates only the active working set — workflows, plans, sessions, leases, current inputs, in-flight operation receipts, projections, host state and the discard ledger. Its single migration row is `execution-base-active-only`; a store recorded as the retired `execution-base` generation refuses `store.schema-unsupported` and is not read or upgraded. Because `store init` is create-only, recovery preserves any collaboration rows through a compatible cutover, confirms the file owns none, then moves or removes the retired file and runs a fresh `mstar store init` (or continues from a fresh clone).
- **Execution recovery is gone.** `store execution export|restore-preview|restore`, the execution half of `store upgrade`, `store backup --pre-cutover` and file-era execution import no longer exist. `store upgrade --operator <name>` advances an admitted older collaboration lane or establishes it when absent, `store backup --out` publishes only the verified collaboration image, and `store init --discard-legacy` retires execution-era inputs through the `legacy_input_retirement` ledger.
- **Four authority lanes, stated explicitly.** Git owns tracked documents; the collaboration lane owns issues, milestones and project identity under `local`/`mirror`; the bound provider owns them under `remote`, where the lane is a verified observation cache and outbox; the execution store holds only the disposable active working set.

<!-- CN -->
- **执行状态只保留 active working set。** 新的执行存储只创建活跃工作集——workflow、plan、session、lease、当前输入、in-flight 操作回执、projection、host state 与 discard ledger。唯一的迁移行改名为 `execution-base-active-only`；记录为旧 `execution-base` 世代的存储按 `store.schema-unsupported` 拒绝，不再被读取或升级。由于 `store init` 是 create-only，恢复流程先用兼容版本完成 collaboration 数据交接、确认该文件不再持有 collaboration 数据，再移走或删除旧文件并运行全新的 `mstar store init`（或改用全新 clone）。
- **执行恢复能力已删除。** `store execution export|restore-preview|restore`、`store upgrade` 的执行部分、`store backup --pre-cutover` 以及 file-era 执行导入全部移除。`store upgrade --operator <name>` 只推进或按需建立 collaboration lane，`store backup --out` 只发布经验证的 collaboration 镜像，`store init --discard-legacy` 通过 `legacy_input_retirement` ledger 退役执行时代输入。
- **明确四条权威通道。** Git 拥有受版本控制的文档；`local`/`mirror` 下 collaboration lane 拥有 issue、milestone 与 project identity；`remote` 下由绑定的 provider 拥有，lane 只是经验证的 observation cache 与 outbox；执行存储只保存可丢弃的活跃工作集。
