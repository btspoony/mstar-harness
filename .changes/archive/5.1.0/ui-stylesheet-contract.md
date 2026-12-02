---
category: Fixed
packages: root
---

- Removed the undefined `inline-write-error` class from the project assign-failure message. The alert still uses `muted t-11`, `role="alert"`, and `data-ms-assign-error`.
- The UI package contract now matches the stylesheets that ship: `tokens.css`, `base.css`, and `product.css`. Stale `*.module.css` wording is gone from the package README, the base-layer header, and the stylesheet ambient module. The plain `*.css` ambient module stays.
- The existing `packages/ui` `check:classes` script now runs in the `test-ui` CI job.

<!-- CN -->
- 移除了项目分配失败提示上未定义的 `inline-write-error` 类。该提示仍使用 `muted t-11`、`role="alert"` 与 `data-ms-assign-error`。
- UI 包的约定已与实际样式表对齐：`tokens.css`、`base.css` 与 `product.css`。包 README、基础层文件头和样式 ambient module 中过时的 `*.module.css` 表述已删除。普通 `*.css` ambient module 保留。
- 既有的 `packages/ui` `check:classes` 脚本现已加入 `test-ui` CI 作业。
