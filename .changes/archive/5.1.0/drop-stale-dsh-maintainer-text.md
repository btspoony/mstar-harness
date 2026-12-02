---
category: Removed
packages: dsh
---

- Removed the finished dsh entry-split inventory. It was a completed move plan outside the published package file list, and its sections still described a module graph the package no longer has. The coordinator-seat derivation comment no longer schedules a later merge into the commands package; the duplicate derivation stays, and `packages/dsh/tests/leaf-seat.spec.ts` keeps the two consumers on one rule.

<!-- CN -->
- 移除已完成的 dsh entry-split 盘点。它是一份已结束的搬迁方案，不在已发布的包文件清单中，且其中各节仍描述包内已不存在的模块图。coordinator-seat 派生注释不再约定日后并入 commands 包；重复派生保留，由 `packages/dsh/tests/leaf-seat.spec.ts` 把两侧消费者钉在同一条规则上。
