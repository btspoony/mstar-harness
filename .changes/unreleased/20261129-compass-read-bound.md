---
category: Fixed
packages: engine
---

- Fixed the completion-path compass read: `mstar plan complete` now reads the iteration compass only when the registered path is a regular file of at most 1 MiB, so a corrupted, substituted or non-regular path (directory, FIFO) takes the existing "unreadable compass does not block" skip instead of allocating or blocking on it.

<!-- CN -->
- 修复完成路径的 compass 读取：`mstar plan complete` 现仅在登记的路径是普通文件且不超过 1 MiB 时才读取迭代 compass，因此损坏、被替换或非常规的路径（目录、FIFO）走既有的「compass 不可读不阻断」跳过分支，而不再为其分配内存或阻塞。
