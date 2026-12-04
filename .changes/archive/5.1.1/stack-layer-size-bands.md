---
category: Changed
packages: root
---

- **Layer PR sizing now has three bands:** iteration layers publish below 2,500 changed lines, a 2,500–5,000 layer records an explicit split assessment before publishing, and above 5,000 publication stops for a split unless the owner's written size exception is recorded. The compass `PR stack` row gains a `Size` cell for that band and its recorded assessment; the review-depth `adviseSplit` advisory at ~1,000 lines stays independent and no longer gates publication, and `mstar-iteration/references/pr-stack.md`「Sizing」is the SSOT.

<!-- CN -->
- **Layer PR 尺寸改为三档**：迭代 layer 在 2,500 行以下直接发布；2,500–5,000 行需记录显式拆分评估后再发布；超过 5,000 行停止发布并拆分，除非记录了 owner 的书面尺寸例外。compass `PR stack` 行新增 `Size` 单元承载档位与评估记录；审查深度的 `adviseSplit`（~1,000 行）保持独立，不再作为发布门禁，以 `mstar-iteration/references/pr-stack.md`「Sizing」为准。
