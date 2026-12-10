---
category: Added
packages: root
---

- **Explicit eval case selection:** `executeManifest` accepts an optional `caseIds` array that narrows a run to exactly those cases inside its `split`. Omitted keeps the whole-split selection; a supplied selection is normalized to a sorted identity, recorded in scheduler state, published in `report.request.caseIds`, and part of the comparison identity.
- An empty, unknown, repeated or cross-split selection refuses with exit 2 before any spawn or state write, and a resume with a different selection is refused instead of mixing evidence in one run directory.

<!-- CN -->
- **评测用例显式选择**：`executeManifest` 新增可选 `caseIds`，将一次运行收窄到所选 `split` 内的指定用例。省略时保持整 split 选择；提供时归一化为有序身份，写入调度状态、发布为 `report.request.caseIds`，并进入比对身份。
- 空选择、未知用例、重复用例或跨 split 选择在 spawn 与状态写入前以 exit 2 拒绝；续跑时选择不一致会被拒绝，不会在同一运行目录混入两份证据。
