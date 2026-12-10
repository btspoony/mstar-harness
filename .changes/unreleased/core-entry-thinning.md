---
category: Changed
packages: root
---

- **Reduced core startup load.** `mstar-harness-core` keeps lifecycle, Done ownership, authorization summaries and the topic index in its entry; delivery/merge/capture details now point to their canonical contracts. Run outcome, verification boundaries and routing/long-task details load from focused references only when their action needs them. Core semantics are unchanged.

<!-- CN -->
- **降低核心启动负载。** `mstar-harness-core` 入口保留生命周期、Done 权限、授权摘要与专题索引；交付、merge、capture 细则改为指向权威契约。run outcome、验证边界、路由与长任务细则改为按动作加载，核心语义不变。
