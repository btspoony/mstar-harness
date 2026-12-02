---
category: Fixed
packages: root, engine, commands, cli
---

- **`remote` registration no longer requires a collaboration lane**: `plan prepare --execution`, `mstar workflow register` and `mstar iteration register` succeed under `remote` with no collaboration database, emit no `project-replace` intent, and commit the catalog delta locally in the same transaction (fixes #939).
- **Catalog verbs work under `remote`**: `catalog register|update|link|list|show|discover|import|export` behave exactly as in `local` — execution-store reads and writes, no provider intent and no `remote.unavailable` — while `plan prepare --execution` previously refused `collaboration.mode-unavailable`.
- **Remote project writes refuse a catalog payload**: a `project-replace` carrying `catalogEntities` or `catalogLinks` refuses `remote.input-invalid` at that member path, aggregated with any sibling defects, and remote project reads expose project identity (id, title, description, lifecycle) only.

<!-- CN -->
- **`remote` 注册不再需要 collaboration lane**：`plan prepare --execution`、`mstar workflow register` 与 `mstar iteration register` 在没有 collaboration 数据库的 `remote` 检出中成功，不产生 `project-replace` intent，catalog delta 在同一事务内本地提交（修复 #939）。
- **catalog 动词在 `remote` 下可用**：`catalog register|update|link|list|show|discover|import|export` 与 `local` 完全一致 —— 执行存储读写、不产生 provider intent、不再返回 `remote.unavailable`；`plan prepare --execution` 此前以 `collaboration.mode-unavailable` 拒绝。
- **remote 项目写入拒绝 catalog 载荷**：携带 `catalogEntities` 或 `catalogLinks` 的 `project-replace` 在该成员路径以 `remote.input-invalid` 拒绝，并与其它同级缺陷一并报告；remote 项目读取只暴露项目身份（id、title、description、lifecycle）。
