---
category: Fixed
packages: commands
---

- `mstar pr-review post` now folds an inline range comment into the review body before the first POST when the verified head diff cannot anchor it — a cross-hunk range, an unknown path, a missing base or an unavailable compare diff — under `## Inline comments folded into this summary`. A verified single-hunk range and every single-line comment still post inline, and the fold is not a retry.
- A review is retried at most once, without inline comments, only when the publisher classifies the failure as a definite 4xx rejection and the status is 422, with the remaining entries appended to the same folded section. A 5xx, a signalled process, a parenthesized status line or any unclassified failure is an unknown outcome and is never retried, because a review may already exist; another definite 4xx status reports `pr-review.post.rejected` and no review is created.

<!-- CN -->
- `mstar pr-review post` 现在会在首次 POST 前，把已验证 head diff 无法锚定的 inline range comment 折入 review body —— 跨 hunk、未知路径、缺少 base 或 compare diff 不可用 —— 写入 `## Inline comments folded into this summary`。已验证的单 hunk range 与所有单行 comment 仍走 inline，该折叠不是重试。
- review 最多重试一次、且不带 inline comment，仅当 publisher 判定为明确的 4xx 拒绝且 status 为 422，并把剩余条目追加到同一折叠节。5xx、进程被 signal、括号内的状态行或任何未分类失败都属结果未知、永不重试，因为 review 可能已创建；其他明确的 4xx 状态以 `pr-review.post.rejected` 拒绝，且不创建 review。
