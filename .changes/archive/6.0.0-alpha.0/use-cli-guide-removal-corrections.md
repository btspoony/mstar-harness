---
category: Fixed
packages: root
---

- **Guide text matches the removed routes.** The CLI guide now states that retired status/persist routes are cleanly absent (the parser or input schema refuses them with exit `2`, `command.invalid-input`) and points capture/disposition at `mstar plan issue-add` / `mstar plan issue-close` or the unscoped `mstar issue` routes.
- **One audit-report selector contract.** The guide drops the legacy parenthetical and states the single rule: `--dir` is exclusive with `--level` / `--round` / `--reviews-dir`; without `--dir` those selectors derive the run directory.

<!-- CN -->
- **指南文本与已移除路线一致。** 指南说明退役的 status/persist 路线已被干净移除（解析器或输入 schema 以 exit `2`、`command.invalid-input` 拒绝），并把捕获/处置指向 `mstar plan issue-add` / `mstar plan issue-close` 或未限定作用域的 `mstar issue` 路线。
- **audit report 选择器只有一条契约。** 指南删除旧版括注，只陈述一条规则：`--dir` 与 `--level` / `--round` / `--reviews-dir` 互斥；不给 `--dir` 时这些选择器推导运行目录。
