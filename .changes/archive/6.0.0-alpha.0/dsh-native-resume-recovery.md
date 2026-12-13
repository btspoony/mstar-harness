---
category: Fixed
packages: dsh
---

- **Native resume recovery is runnable.** The post-commit adoption refusals no longer advertise the removed `--expect` flag; the emitted `mstar workflow resume --recover` route is admitted by the successor contract.
- **Native retry after a replayed transition succeeds.** A resume whose committed lifecycle transition replays no longer reports `binding.receipt-unrecognizable`; the durable execution binding it already wrote is retained and no second transition or bind is requested.

<!-- CN -->
- **原生 resume 的恢复指令可直接执行。** post-commit adoption 拒绝不再宣传已移除的 `--expect`；其给出的 `mstar workflow resume --recover` 路线可被后继契约接受。
- **已重放 transition 的原生重试视为成功。** 当已提交的生命周期 transition 被重放时，不再误报 `binding.receipt-unrecognizable`；已写入的 durable execution binding 保持不变，也不会请求第二次 transition 或 bind。
