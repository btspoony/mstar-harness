---
category: Fixed
packages: engine
---

- Fixed the completion-path compass read: `mstar plan complete` now opens the iteration compass once with `O_NONBLOCK`, requires that descriptor to be a regular file whose size is at most the 1 MiB `COMPASS_READ_LIMIT_BYTES` ceiling, and then reads into a buffer of `size + 1` bytes — the extra byte detects a document that grew under the check, and a shorter read rejects it too. The existing "an unreadable compass does not block" skip now covers every path that cannot be read as a bounded regular file — a non-regular one (directory, FIFO), one above the ceiling, one that grew under the check, or a failed open or read — instead of blocking the completion or allocating for an unbounded file. A well-formed replacement file still under the ceiling is read like any other compass.

<!-- CN -->
- 修复完成路径的 compass 读取：`mstar plan complete` 现以 `O_NONBLOCK` 打开一次迭代 compass，要求该描述符是普通文件且大小不超过 1 MiB 的 `COMPASS_READ_LIMIT_BYTES` 上限，随后读入 `size + 1` 字节的缓冲区——多出的一字节用于发现校验期间被追加写入的文档，读取不足同样弃用。既有的「compass 不可读不阻断」跳过分支现在覆盖所有无法作为有界普通文件读取的路径——非常规文件（目录、FIFO）、超出上限、校验期间被追加写入，以及打开或读取失败——而不再阻塞完成或为无界文件分配内存。仍然不超过上限的合规替换文件，与其他 compass 一样会被正常读取。
