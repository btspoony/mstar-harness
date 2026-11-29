---
category: Fixed
packages: engine
---

- Fixed the completion-path compass read: `mstar plan complete` now opens the iteration compass once with `O_NONBLOCK`, requires that descriptor to be a regular file whose size is at most the 1 MiB `COMPASS_READ_LIMIT_BYTES` ceiling, and then reads into a buffer of `size + 1` bytes — the extra byte detects a document that grew under the check, and a shorter read rejects it too. A corrupted, substituted or non-regular path (directory, FIFO) therefore takes the existing "an unreadable compass does not block" skip instead of blocking the completion or allocating for an unbounded file.

<!-- CN -->
- 修复完成路径的 compass 读取：`mstar plan complete` 现以 `O_NONBLOCK` 打开一次迭代 compass，要求该描述符是普通文件且大小不超过 1 MiB 的 `COMPASS_READ_LIMIT_BYTES` 上限，随后读入 `size + 1` 字节的缓冲区——多出的一字节用于发现校验期间被追加写入的文档，读取不足同样弃用。因此损坏、被替换或非常规的路径（目录、FIFO）走既有的「compass 不可读不阻断」跳过分支，而不再阻塞完成或为无界文件分配内存。
