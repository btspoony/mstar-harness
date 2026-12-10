---
category: Fixed
packages: cli, commands
---

- **`--input -` refuses bytes it cannot read verbatim.** A stdin payload that is not valid UTF-8 refuses `command.stdin-invalid-utf8`, and one that begins with a UTF-8 byte-order mark refuses `command.stdin-bom`, instead of being decoded with replacement characters or with the mark silently dropped; manifest files refuse both the same way before anything is admitted.

<!-- CN -->
- **`--input -` 拒绝无法逐字节读取的内容。** 标准输入不是合法 UTF-8 时拒绝 `command.stdin-invalid-utf8`，以 UTF-8 字节序标记开头时拒绝 `command.stdin-bom`，而不再以替换字符解码或静默丢弃该标记；清单文件同样在准入任何内容之前按这两种情况拒绝。
