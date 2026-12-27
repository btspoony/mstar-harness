---
category: Changed
packages: root, engine, commands
---

- Tightened `mstar.review/v1` finding validation with the closed lowercase **`PR_REVIEW_CATEGORIES`** enum (`bug`, `security`, `perf`, `tests`, `tech-debt`, `migration`, `dx`, `docs`) and exported **`normalizePrReviewCategory`** to normalize observed aliases inside `synthesizeReview`.
- Added dedicated **`coverage_notes`** and **`truncated_scopes`** fields to `mstar.review/v1`, enforced repo-relative **`file_path`** on categorized findings, and exported **`extractFilePathFromEvidence`** as a non-mutating fallback in `synthesizeReview`.
- Extended **`prReviewSeatPrompt`** and `review.seat-prompt` with optional `--pr-intent` and `--prior-findings` passthrough (fenced as untrusted data with closing-tag neutralization) and aligned Stage 2 instructions with the category enum, noise cap (`may-fix + nit <= 5`), staged-slice handling, and coverage-note routing.

<!-- CN -->
- 收紧 `mstar.review/v1` 发现项校验：引入封闭小写 **`PR_REVIEW_CATEGORIES`** 枚举（`bug`、`security`、`perf`、`tests`、`tech-debt`、`migration`、`dx`、`docs`），并导出 **`normalizePrReviewCategory`** 在 `synthesizeReview` 中归一化常见别名。
- 为 `mstar.review/v1` 新增 **`coverage_notes`** 与 **`truncated_scopes`** 专用字段，对带 `category` 的发现项强制要求仓库相对路径 **`file_path`**，并导出 **`extractFilePathFromEvidence`** 在 `synthesizeReview` 中进行无副作用回填。
- 扩展 **`prReviewSeatPrompt`** 与 `review.seat-prompt`，新增可选 `--pr-intent` 与 `--prior-findings` 透传（以不可信数据围栏包裹并中和闭合标签），并使 Stage 2 输出契约对齐分类枚举、噪声上限（`may-fix + nit <= 5`）、分阶段开关处理与覆盖说明分流。
