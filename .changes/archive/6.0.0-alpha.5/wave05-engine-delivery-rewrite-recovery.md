---
category: Added
packages: root, cli, commands, engine
---

- **Rewritten delivery snapshot recovery:** `mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>` (with `--expect <revision>` and `--operation <id>` as applicable) recovers a running iteration whose accepted delivery snapshot was replaced by rewritten post-acceptance work, records the proven landed layer with `delivery.snapshot_rewrite` provenance, and lets `workflow close --outcome completed` succeed. The default `delivery-snapshot` path stays strictly descendant-only; close refusals, `next[]` and recovery text name the recovery only when the engine proves it admissible, while CLI help and schema always publish the valueless `--accept-rewritten` option.

<!-- CN -->
- **重写交付快照恢复：** `mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>`（按需附带 `--expect <revision>` 与 `--operation <id>`）可恢复其已接受交付快照被验收后重写工作替换的运行中迭代，记录经证明已落地的层及 `delivery.snapshot_rewrite` 溯源信息，并让 `workflow close --outcome completed` 随后成功完成。默认的 `delivery-snapshot` 路径仍保持严格后继约束；关闭拒绝、`next[]` 与恢复提示仅在引擎证明可适用时才给出该恢复方式，而 CLI 帮助与 schema 始终公开无值的 `--accept-rewritten` 选项。
