---
category: Fixed
packages: engine
---

- Fixed **ingest drift for labels mstar never wrote**: `issue-sync ingest` now treats only the label mstar actually pushed for that issue — the local row's kind through the `[linear.mapping]` `kind` facet — as its own. A human adding another kind-vocabulary label (`risk` beside mstar's `bug`, or a differently-cased `BUG`) no longer reads as a changed payload, so an unchanged mstar-owned field stops reporting drift that a retry could never clear. Changing or removing mstar's own label still reports drift.
- Fixed the completion-path compass read: `mstar plan complete` now opens the iteration compass once with `O_NONBLOCK`, requires that descriptor to be a regular file whose size is at most the 1 MiB `COMPASS_READ_LIMIT_BYTES` ceiling, and then reads into a buffer of `size + 1` bytes — the extra byte detects a document that grew under the check, and a shorter read rejects it too. The existing "an unreadable compass does not block" skip now covers every path that cannot be read as a bounded regular file — a non-regular one (directory, FIFO), one above the ceiling, one that grew under the check, or a failed open or read — instead of blocking the completion or allocating for an unbounded file. A well-formed replacement file still under the ceiling is read like any other compass.

<!-- CN -->
- 修复**mstar 从未写入的标签导致的 ingest 漂移**：`issue-sync ingest` 现在只把 mstar 为该项目实际推送的那一个标签——本地行 kind 经 `[linear.mapping]` 的 `kind` facet 映射后的名字——视作自己的标签。人手动追加另一个 kind 词汇表内的标签（mstar 的 `bug` 旁的 `risk`，或大小写不同的 `BUG`）不再被判为载荷变更，因此未变的 mstar 自有字段不再报出重试也无法消除的漂移。改动或移除 mstar 自己的标签仍会报漂移。
- 修复完成路径的 compass 读取：`mstar plan complete` 现以 `O_NONBLOCK` 打开一次迭代 compass，要求该描述符是普通文件且大小不超过 1 MiB 的 `COMPASS_READ_LIMIT_BYTES` 上限，随后读入 `size + 1` 字节的缓冲区——多出的一字节用于发现校验期间被追加写入的文档，读取不足同样弃用。既有的「compass 不可读不阻断」跳过分支现在覆盖所有无法作为有界普通文件读取的路径——非常规文件（目录、FIFO）、超出上限、校验期间被追加写入，以及打开或读取失败——而不再阻塞完成或为无界文件分配内存。仍然不超过上限的合规替换文件，与其他 compass 一样会被正常读取。
