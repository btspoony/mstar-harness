---
category: Changed
packages: root, engine
---

- **Scoring V2 single delivery score:** the Gate Card head and metadata line now print only the single `0–100` delivery score (`## <emoji> Verdict: \`<token>\` · <scorePct> / 100`, `Round N · \`<sha7>\` · Gate <floor>[ passed]`); the side-by-side confidence percentage and meta confidence segment are removed while `confidence`, `confidenceTitleTier`, `readTallyConfidence`, and `evaluateReviewGate` stay exported and unchanged.
- **Soft sufficiency caps instead of `score × confidence`:** `computeDeliveryScore` caps the delivery score at `85` (`quick-depth`, `truncated-scopes`, `context-incomplete`, `partial-seat-coverage`) or `80` (`high-risk-unverified`, `incomplete-verdict`) via the exported `DELIVERY_SUFFICIENCY_CAP_CEILINGS`, fills `DeliveryScoreResult.caps` in canonical `SCORING_V2_CAP_CODES` order, and recomputes `band`; `synthesizeReview` merges delivery and confidence caps while keeping the `mstar.review/v1` envelope backward compatible (zero D1 migration).
- **Collapsed `Score breakdown`:** keeps the four-dimension table, review confidence, calibration status, and confidence limits, and adds a short `Delivery score cap: <ceiling> (<reasons>).` line when caps are active; the block stays under 800 characters at the reachable maximum.
- Updated the PR-review contract docs (`skills/mstar-audit/references/pr-review.md`, `pr-review-operations.md`), the Scoring V2 ADR, and the render-ownership knowledge note to describe the single-score Gate Card.

<!-- CN -->
- **Scoring V2 单一交付分：** Gate Card 标题与元数据行只展示唯一的 `0–100` 交付分（`## <emoji> Verdict: \`<token>\` · <scorePct> / 100`、`Round N · \`<sha7>\` · Gate <floor>[ passed]`）；移除并排的置信度百分比与元数据中的置信度段，同时 `confidence`、`confidenceTitleTier`、`readTallyConfidence`、`evaluateReviewGate` 保持导出且签名不变。
- **以克制高分封顶取代 `score × confidence` 硬乘：** `computeDeliveryScore` 通过导出的 `DELIVERY_SUFFICIENCY_CAP_CEILINGS` 将交付分封顶在 `85`（`quick-depth`、`truncated-scopes`、`context-incomplete`、`partial-seat-coverage`）或 `80`（`high-risk-unverified`、`incomplete-verdict`），按 `SCORING_V2_CAP_CODES` 规范顺序填充 `DeliveryScoreResult.caps` 并重算 `band`；`synthesizeReview` 合并交付分与置信度 caps，同时保持 `mstar.review/v1` 信封向后兼容（零 D1 迁移）。
- **折叠 `Score breakdown`：** 保留 4 维评分表、审查置信度、校准状态与置信度限制；当封顶生效时新增简短说明行 `Delivery score cap: <ceiling> (<reasons>).`；可达最大长度仍小于 800 字符。
- 同步更新 PR 审查契约文档（`skills/mstar-audit/references/pr-review.md`、`pr-review-operations.md`）、Scoring V2 ADR 与渲染所有权知识文档，描述单分制 Gate Card。
