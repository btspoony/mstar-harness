---
category: Fixed
packages: root, engine
---

- **Override invariant in `renderVerdictHead`**: `renderVerdictHead` (and `renderReviewMarkdown`) now requires both `verdict === "ship it"` and `incomplete === undefined` before rendering `Gate <floor> passed`, preventing `needs fixes`, `blocked`, and `incomplete` reviews from displaying a contradictory passing gate label.
- Added optional `gatePassed?: boolean` to `RenderReviewMarkdownOptions` so callers can pass a computed gate decision (for example `evaluateReviewGate(...).pass` incorporating `minConfidence`) while still enforcing the non-blocking verdict invariant.

<!-- CN -->
- **在 `renderVerdictHead` 中强制执行覆盖不变量**：`renderVerdictHead`（及 `renderReviewMarkdown`）现在要求同时满足 `verdict === "ship it"` 且 `incomplete === undefined` 才渲染 `Gate <floor> passed`，避免 `needs fixes`、`blocked` 和 `incomplete` 评审在分数达线时仍显示矛盾的门禁通过标记。
- 在 `RenderReviewMarkdownOptions` 中新增可选字段 `gatePassed?: boolean`，允许调用方传入已计算的门禁结果（如包含 `minConfidence` 判定的 `evaluateReviewGate(...).pass`），同时仍强制受非阻断结论不变量约束。
