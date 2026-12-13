---
category: Fixed
packages: omp
---

- **A cleaned-up workflow no longer reports a Phase-2 authority failure.** After a terminal close ran `mstar workflow cleanup`, the adopted `mstar_phase2` observation kept diagnosing `execution.session-unavailable` every turn because the resume failed before the authority read could see the end. The probe now classifies that refusal through the engine's retained terminal evidence — the surviving discard receipt a cleanup keeps, or the retained terminal header a close keeps — records the retirement durably, and stays silent afterwards. A stale epoch or a missing store is never read as an ended workflow; a genuinely invalidated session on an ACTIVE lifecycle keeps its engine refusal, and a later bind supersedes the retirement.

<!-- CN -->
- **已清理的 workflow 不再误报 Phase-2 授权失败。** 终态关闭并执行 `mstar workflow cleanup` 之后，已绑定的 `mstar_phase2` 观察会在每一轮持续诊断 `execution.session-unavailable`，因为 resume 在授权读取看到终态之前就已失败。现在探测会通过引擎保留的终态证据重新分类该拒绝——cleanup 保留的 discard receipt，或 close 保留的终态 header——并把退役持久记录下来，此后保持静默。过期 epoch 与缺失 store 绝不会被读成 workflow 已结束；ACTIVE 生命周期上真正失效的 session 仍保留引擎拒绝，后续 bind 也会覆盖该退役记录。
