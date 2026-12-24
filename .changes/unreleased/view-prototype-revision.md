---
category: Fixed
packages: root, engine, commands, cli
---

- **Prefixed prototype revisions:** `mstar view` now infers prototype revisions from prefixed prototype filenames (such as `provider-model-picker-p1.html`), treats a newer on-disk prototype as a newer revision, and reopens owner-confirmed approvals when a newer prototype arrives.
- **Stale approval re-approval:** approving a newer prototype revision now requires an explicit supersede target and appends the superseding receipt while preserving prior decision history.
- **Sidebar prototype badge:** the web view sidebar shows a short prototype revision badge instead of the full revision string.
- **Warning receipt color:** decided `request-changes` and `request-revision` receipts use the warning color instead of the success color.

<!-- CN -->
- **带前缀原型版本：** `mstar view` 现可从带前缀的原型文件名（如 `provider-model-picker-p1.html`）推断原型版本，将更新的磁盘原型视为更新版本，并在新原型到达时重新打开已由 owner 确认的审批。
- **过期审批重新审批：** 审批更新的原型版本时需显式指定被替代回执，并在保留历史决策记录的同时追加替代回执。
- **侧栏原型短徽章：** Web 视图侧栏改为显示简短的原型版本徽章，不再显示完整版本文本。
- **warning 回执配色：** 已决定的 `request-changes` 与 `request-revision` 回执使用 warning 配色，而非 success 配色。
