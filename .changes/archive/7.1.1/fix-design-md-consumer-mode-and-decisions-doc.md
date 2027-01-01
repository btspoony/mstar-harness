---
category: Fixed
packages: root, engine, commands
---

- **`design-md` `consumerMode`:** `lint --type design-md` now reports `singleSource.consumerMode: "skipped-no-consumer-roots"` when `DESIGN.md` declares no `designSystem.consumerRoots` (instead of `"skipped-no-diff-base"`), skips consumer scanning in that case, and writes a stderr hint naming the missing `designSystem.consumerRoots` key when `--diff-base` is passed.
- **`decisionsScanned` wording:** `audit drift --include-decisions` and `audit health` now state in help/descriptions and docs that `decisionsScanned` counts only active (non-superseded, newest per `bundleId + decisionKey`) decision receipts, while `skippedDecisionBlocks` counts unparseable or incomplete fenced YAML blocks; the planboard candidate reason now says `active decision(s)`. Field names and numeric logic are unchanged.

<!-- CN -->
- **`design-md` `consumerMode`：** 当 `DESIGN.md` 未声明 `designSystem.consumerRoots` 时，`lint --type design-md` 现返回 `singleSource.consumerMode: "skipped-no-consumer-roots"`（不再误报 `"skipped-no-diff-base"`），跳过 consumer 扫描，并在传入 `--diff-base` 时输出 stderr 提示，点名缺失的 `designSystem.consumerRoots` 键。
- **`decisionsScanned` 口径：** `audit drift --include-decisions` 与 `audit health` 的帮助/描述及文档现已明确 `decisionsScanned` 仅统计 active（未被取代，且同 `bundleId + decisionKey` 取最新一条）决策回执，`skippedDecisionBlocks` 统计无法解析或不完整的 fenced YAML 块；planboard 候选项理由文案改为 `active decision(s)`。字段名与数值逻辑保持不变。
