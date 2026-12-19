---
category: Fixed
packages: root, commands
---

- **Knowledge lint rejects malformed frontmatter through the shared reader:** `mstar lint --type knowledge` and `--type compound` now parse fenced frontmatter with the same document reader and schema rules as document discovery, so indented tabs and other parser-refused shapes are refused under `document.frontmatter.invalid` instead of passing; existing schema diagnostics such as invalid tags remain reported.

<!-- CN -->
- **知识校验通过共享读取器拒绝畸形 frontmatter：** `mstar lint --type knowledge` 与 `--type compound` 现使用与文档发现相同的文档读取器和模式规则解析围栏 frontmatter，因此制表符缩进等被解析器拒绝的写法会以 `document.frontmatter.invalid` 被拒绝，不再通过；既有的标签非法等模式诊断仍会报告。
