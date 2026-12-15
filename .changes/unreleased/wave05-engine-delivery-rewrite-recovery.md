---
category: Added
packages: root, cli, commands, engine
---

- **Rewritten delivery snapshot recovery:** `mstar workflow delivery-snapshot --accept-rewritten --reason <text>` recovers a running iteration whose accepted delivery snapshot was replaced by rewritten post-acceptance work, records the proven landed layer with `delivery.snapshot_rewrite` provenance, and lets `workflow close --outcome completed` succeed. The default `delivery-snapshot` path stays strictly descendant-only; close refusals, `next[]`, recovery text and CLI help/schema name the recovery only when the engine proves it admissible.

<!-- CN -->
- **重写交付快照恢复：** `mstar workflow delivery-snapshot --accept-rewritten --reason <text>` 可恢复其已接受交付快照被验收后重写工作替换的运行中迭代，记录经证明已落地的层及 `delivery.snapshot_rewrite` 溯源信息，并让 `workflow close --outcome completed` 随后成功完成。默认的 `delivery-snapshot` 路径仍保持严格后继约束；关闭拒绝、`next[]`、恢复提示及 CLI 帮助/schema 仅在引擎证明可适用时才给出该恢复方式。
