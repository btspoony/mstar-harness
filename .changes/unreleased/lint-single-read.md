---
category: Fixed
packages: engine,commands
---

- **One corpus read:** `lint --type adr|specs|knowledge` resolves from the `.mstarc` fact it reports in a refusal, so the config is read once per run instead of twice.
- **One Markdown read:** `lint --type markdown --wrap` judges the source text the link scan already read instead of reopening every source.

<!-- CN -->
- **语料目录只读一次**：`lint --type adr|specs|knowledge` 用拒绝信息里报告的 `.mstarc` 事实解析，每次运行只读一次配置而非两次。
- **Markdown 只读一次**：`lint --type markdown --wrap` 直接使用链接扫描已读取的源文本，不再重新打开每个文件。
