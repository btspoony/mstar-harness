---
category: Changed
packages: root
---

- **Durable PM acceptance summary**: the main plan's `## PM Acceptance Summary` now records per-goal/AC provenance (`goal item → AC → task → evidence record`) with declared evidence type, result, applicable revisions and coverage/gaps; disputed outcomes stay tied to their original revisions; unresolved independent-review coverage (`missing`, `truncated`, `abstained`, `human-rated`) or a reviewer limit (`cross-family: unavailable`, reported as `cross-family-unavailable`) is recorded with its reason. Reused evidence keeps its provenance and the same accepted decision; coverage semantics stay in `acceptance.md` rather than being restated.

<!-- CN -->
- **PM 验收的持久摘要**：主 plan 的 `## PM Acceptance Summary` 现在记录逐目标/准则的来源链（`目标条目 → AC → 任务 → 证据记录`），包括声明的证据类型、结果、适用修订与覆盖/缺口；争议结论仍绑定原始修订；未解决的独立审查覆盖（`missing`、`truncated`、`abstained`、`human-rated`）或审查者限制（`cross-family: unavailable`，报告中记为 `cross-family-unavailable`）连同原因一并记录。复用证据保留其来源与同一验收决定；覆盖语义仍归 `acceptance.md` 所有，不在摘要中重复。
