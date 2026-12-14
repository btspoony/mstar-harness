---
category: Breaking
packages: root, engine
---

- **Managed execution now requires a reachable engine.** The engine-absent archive skill `mstar-engine-legacy` is deleted with its conditional-load exemption, the conversation-tracking execution fallback and the manual `.mstarc` path-resolution route; a workspace without an engine is answered by the `store.not-initialized` refusal and its bootstrap recovery (`mstar harness init`, `mstar store init`, or `store init --discard-legacy` / the reviewed register migration when historical inputs remain). Persisted-data migration, the collaboration lane's `store upgrade` and the 5.0 runbook are unchanged.
- **Major engine export removal, shipped in the next layer of this release.** `LEGACY_ARCHIVE_SKILL`, `mergeLegacyArchiveReferences` and `collectLegacyArchiveReferenceTexts` leave `@mstar-harness/engine/lint` together with the exact-name load-order exemption they fed, so a stale import fails at build time instead of reading a deleted skill. The skill deletion above lands first; the export and rule removal lands in the immediately following layer of the same 6.0.0 cutover.
- **Policy supersession recorded.** The 2026-11-10 skill-corpus errata item that kept the archive as an inbound-only boundary is superseded by `docs/adr/implemented/architecture/2026-12-14-engine-required-legacy-retirement.md`; the errata record, archived ADRs and assembled changelogs keep their bytes. The ablation inventory and the routing fixtures now assert the engine-required contract, and no measured token saving is claimed.

<!-- CN -->
- **托管执行现在要求可达的 engine。** engine 缺失归档 skill `mstar-engine-legacy` 已删除，同时移除其按名豁免加载、以对话追踪代替执行的回退路径，以及手工 `.mstarc` 路径解析；没有 engine 的工作区由 `store.not-initialized` 拒绝及其引导恢复流程回答（`mstar harness init`、`mstar store init`，存在历史输入时改用 `store init --discard-legacy` 或已评审的 register 迁移）。持久化数据迁移、协作车道的 `store upgrade` 与 5.0 运行手册保持不变。
- **重要的 engine 导出移除，随本次发布的下一层落地。** `LEGACY_ARCHIVE_SKILL`、`mergeLegacyArchiveReferences` 与 `collectLegacyArchiveReferenceTexts` 随其支撑的按名加载豁免一并从 `@mstar-harness/engine/lint` 移除，陈旧的导入会在构建期失败，而不会读到已删除的 skill。上文所述的 skill 删除先落地，导出与规则移除在同一 6.0.0 切换的紧接下一层落地。
- **策略被正式取代。** 2026-11-10 skill 语料勘误中把归档保留为仅入站边界的条目，由 `docs/adr/implemented/architecture/2026-12-14-engine-required-legacy-retirement.md` 取代；勘误记录、归档 ADR 与已组装 changelog 字节不变。ablation 清单与路由 fixture 改为断言 engine-required 契约，且不主张任何实测 token 节省。
