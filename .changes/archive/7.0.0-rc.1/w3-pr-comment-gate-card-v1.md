---
category: Changed
packages: root, engine
---

- Replaced the legacy vertical PR-review body with the **Gate Card V1** layout rendered by `renderReviewMarkdown(review, options?)`: `## <emoji> Verdict: \`<token>\` · <score> / 100`, an optional `Round N · \`<sha7>\` · Gate <floor>` metadata line, a centered one-row four-column severity tally with bold non-zero counts, inline `summary_md`, and an always-present `### Findings` section with `#### <emoji> <location> — <title>` `Why`/`Fix` blocks and empty-findings text.
- Exported `RenderReviewMarkdownOptions`, `renderVerdictHead`, `renderTallyTable`, and `renderFindingBlock` from `@mstar-harness/engine/review-qc` alongside `renderReviewMarkdown(review, options?)`, and changed `REVIEW_EMOJI.nit` to `⚪` (`\u26AA`).
- Added optional `fix?: string` to `MstarReviewFinding` (closed envelope key set, validated as `review.invalid-fix`, carried through `synthesizeReview` and rendered as `- **Fix**:` only when non-empty); `validateFindingDoc({ prVariant: true })` behavior is unchanged.
- Kept `mstar pr checks` parsing and settlement compatible with Gate Card V1 bodies (`parseBotReviewComment` / `evaluatePrChecks`); `mstar-inspector` publication code can adapt to the new layout through the exported renderers, the `fix` field, and the `⚪` nit emoji.

<!-- CN -->
- 以引擎渲染的 **Gate Card V1** 布局替换旧版纵向 PR 评审正文：由 `renderReviewMarkdown(review, options?)` 输出 `## <emoji> Verdict: \`<token>\` · <score> / 100`、可选的 `Round N · \`<sha7>\` · Gate <floor>` 元数据行、居中单行四列严重度统计表（非零计数加粗）、内联 `summary_md`，以及始终存在的 `### Findings` 段落（`#### <emoji> <location> — <title>` 下的 `Why`/`Fix` 块与空发现项文案）。
- 从 `@mstar-harness/engine/review-qc` 导出 `RenderReviewMarkdownOptions`、`renderVerdictHead`、`renderTallyTable`、`renderFindingBlock` 以及 `renderReviewMarkdown(review, options?)`，并将 `REVIEW_EMOJI.nit` 改为 `⚪`（`\u26AA`）。
- 为 `MstarReviewFinding` 新增可选 `fix?: string` 字段（纳入封闭信封键集，校验错误码 `review.invalid-fix`，经 `synthesizeReview` 透传，且仅在非空时渲染 `- **Fix**:`）；`validateFindingDoc({ prVariant: true })` 行为保持不变。
- 保持 `mstar pr checks` 对 Gate Card V1 正文的解析与结算兼容（`parseBotReviewComment` / `evaluatePrChecks`）；`mstar-inspector` 发布代码可通过导出的渲染器、`fix` 字段与 `⚪` nit 表情适配新布局。
