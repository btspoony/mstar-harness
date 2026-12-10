---
category: Fixed
packages: engine, commands
---

- **A migration manifest's digest is recomputable from the file it published.** `migrate-export` now hashes the exact text it writes (pretty JSON, two-space indent, trailing newline), and `migrate-admit` records that same digest for the same published content instead of one derived from a different encoding, so an operator or reviewer can recompute the declared digest from `--out`.

<!-- CN -->
- **迁移清单的摘要现在可从其发布的文件重算。** `migrate-export` 现在对自身写入的确切文本（两空格缩进的格式化 JSON 加结尾换行）计算摘要，`migrate-admit` 对同一已发布内容记录同一摘要，而不再记录另一种编码得出的摘要；操作者或审阅者因此可以直接从 `--out` 重算声明的摘要。
