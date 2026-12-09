---
category: Fixed
packages: engine, commands, cli
---

- **A migration manifest's digest is recomputable from the file it published.** `migrate-export` now hashes the exact text it writes (pretty JSON, two-space indent, trailing newline), and `migrate-admit` records that same digest for the same published content instead of one derived from a different encoding, so an operator or reviewer can recompute the declared digest from `--out`.
- **`--input -` refuses bytes it cannot read verbatim.** A stdin payload that is not valid UTF-8 refuses `command.stdin-invalid-utf8`, and one that begins with a UTF-8 byte-order mark refuses `command.stdin-bom`, instead of being decoded with replacement characters or with the mark silently dropped; manifest files refuse both the same way before anything is admitted.

<!-- CN -->
- **迁移清单的摘要现在可从其发布的文件重算。** `migrate-export` 现在对自身写入的确切文本（两空格缩进的格式化 JSON 加结尾换行）计算摘要，`migrate-admit` 对同一已发布内容记录同一摘要，而不再记录另一种编码得出的摘要；操作者或审阅者因此可以直接从 `--out` 重算声明的摘要。
- **`--input -` 拒绝无法逐字节读取的内容。** 标准输入不是合法 UTF-8 时拒绝 `command.stdin-invalid-utf8`，以 UTF-8 字节序标记开头时拒绝 `command.stdin-bom`，而不再以替换字符解码或静默丢弃该标记；清单文件同样在准入任何内容之前按这两种情况拒绝。
