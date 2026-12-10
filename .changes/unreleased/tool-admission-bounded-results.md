---
category: Changed
packages: root
---

- **Bounded readiness text:** `mstar_model_handoff`'s not-ready result now renders at most five distinct readiness details and at most five distinct next steps, and names the count of distinct details it withheld; the complete list stays in `details.mstarModelHandoff.diagnostics`.
- **Aligned tool descriptions:** `mstar_coordinator`, `mstar_model_handoff` and `mstar_phase2` state their applicability, host-derived authority, refusal semantics, exclusions and retrieval handles; a disabled `modelHandoff` preference is described as the ok `preference-off` no-op it is.

<!-- CN -->
- **有界 readiness 文本**：`mstar_model_handoff` 的 not-ready 结果最多呈现五条不同的 readiness 明细，并标明未展示数量；完整列表保留在 `details.mstarModelHandoff.diagnostics`。
- **工具描述对齐**：`mstar_coordinator`、`mstar_model_handoff` 与 `mstar_phase2` 明确适用场景、宿主派生权限、拒绝语义、排除项与检索句柄；关闭 `modelHandoff` 时按实际的 `preference-off` 成功 no-op 描述。
