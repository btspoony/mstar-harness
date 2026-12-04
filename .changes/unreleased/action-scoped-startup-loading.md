---
category: Changed
packages: root
---

- **Reduced Morning Star startup loading** by moving operational contracts into action-scoped canonical references. PM, direct, host-runtime and leaf audit/plan detail now loads at its owning action; lifecycle, Done, merge and host-hook semantics are unchanged.

<!-- CN -->
- **降低 Morning Star 启动加载量**：将操作契约下沉为按动作加载的 canonical reference。PM、direct、宿主运行时以及 leaf 审计/计划细节均在对应动作发生时加载；生命周期、Done、merge 与 host-hook 语义不变。
