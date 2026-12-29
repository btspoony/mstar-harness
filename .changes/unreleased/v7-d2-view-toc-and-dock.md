---
category: Fixed
packages: root, cli, commands
---

- Fixed **MStar View Markdown TOC layout** by setting `flex-direction: row` on `.doc-wrap` and `.mode-pane.doc-wrap` so `#doc-toc` renders as a full-height right-hand rail beside `#doc-main` instead of stacking underneath it.
- Scoped **TOC responsive hiding** to an unnamed `@container (max-width: 800px)` rule on `.doc-wrap` (reflecting actual reading width after sidebar and right dock) and added progressive indentation for `data-depth="5"` and `data-depth="6"`.
- Fixed **right-dock receipt clipping** by allowing `.dcard-foot .status` lines to wrap cleanly inside the 340px dock (`min-width: 0; white-space: normal; overflow-wrap: anywhere`).
- Marked explicit `?file=<path>` boot selections as file-selected so direct deep-links yield the bundle inspector and immediately show the requested Markdown pane.

<!-- CN -->
- 修复 **MStar View Markdown 目录布局**：在 `.doc-wrap` 与 `.mode-pane.doc-wrap` 上显式设置 `flex-direction: row`，使 `#doc-toc` 作为全高右侧栏与 `#doc-main` 并排显示，不再掉到下方。
- 将 **TOC 响应式隐藏断点** 收敛至 `.doc-wrap` 上的无名 `@container (max-width: 800px)`（反映扣除侧栏与右栏后的真实阅读宽度），并补齐 `data-depth="5"` / `data-depth="6"` 递增缩进。
- 修复 **右栏回执裁切溢出**：允许 `.dcard-foot .status` 在 340px 右栏内安全换行（`min-width: 0; white-space: normal; overflow-wrap: anywhere`）。
- 在启动路由命中显式 `?file=<path>` 时标记文件已选中，确保直达链接让位 bundle inspector 并直接展示目标 Markdown 面板。
