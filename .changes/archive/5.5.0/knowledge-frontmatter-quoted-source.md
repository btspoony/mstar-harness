---
category: Fixed
packages: root
---

- **Malformed knowledge frontmatter no longer breaks document-backed dashboard reads.** `docs/knowledge/tooling-decisions/opencode-v2-host-presence-and-generation.md` carried an unquoted `source: {ITERATION_ID}`, which YAML reads as an inline flow map; the document-profile parser refused the file and every document-backed read answered `store.read-corpus-unavailable`. The value is now a quoted literal string, so the document parses and its corpus loads again.

<!-- CN -->
- **修复知识文档 frontmatter 导致的文档类仪表盘读取失败。** `docs/knowledge/tooling-decisions/opencode-v2-host-presence-and-generation.md` 的 `source: {ITERATION_ID}` 未加引号，YAML 会将其解析为内联 flow map；文档 profile 解析器因此拒绝该文件，所有依赖文档的读取都返回 `store.read-corpus-unavailable`。现改为带引号的字面字符串，文档重新可解析、语料重新可加载。
