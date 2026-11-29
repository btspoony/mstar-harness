---
category: Fixed
packages: engine
---

- Fixed the completion-path compass read: `mstar plan complete` now opens the iteration compass once with `O_NONBLOCK`, requires that descriptor to be a regular file of at most 1 MiB, and reads only the bytes that check covered. A corrupted, substituted or non-regular path (directory, FIFO) therefore takes the existing "an unreadable compass does not block" skip instead of blocking the completion or allocating past the ceiling.

<!-- CN -->
- 修复完成路径的 compass 读取：`mstar plan complete` 现以 `O_NONBLOCK` 打开一次迭代 compass，要求该描述符是普通文件且不超过 1 MiB，并只读取该校验覆盖的字节。因此损坏、被替换或非常规的路径（目录、FIFO）走既有的「compass 不可读不阻断」跳过分支，而不再阻塞完成或超额分配内存。
