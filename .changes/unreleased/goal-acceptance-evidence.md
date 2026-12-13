---
category: Changed
packages: root
---

- **Durable PM acceptance summary**: the main plan's `## PM Acceptance Summary` now records per-goal/AC provenance (`goal item → AC → task → evidence record`) with declared evidence type, result, applicable revisions and coverage/gaps; disputed outcomes stay tied to their original revisions; independent-review coverage is recorded with its reason — unresolved as `missing`, `truncated`, `abstained` without a human rating or `cross-family-unavailable` (a reviewer limit reported as `cross-family: unavailable`), and covered as `human-rated` with a reference to that rating where a human rating exists on the same evidence — while a criterion whose evidence is `missing` stays unmet. Reused evidence keeps its provenance and the same accepted decision; the states' meaning, unsupported-criterion consequence and recovery stay with `mstar-roles/references/project-manager/acceptance.md` § Coverage and stopping.

<!-- CN -->
- **PM 验收的持久摘要**：主 plan 的 `## PM Acceptance Summary` 现在记录逐目标/准则的来源链（`目标条目 → AC → 任务 → 证据记录`），包括声明的证据类型、结果、适用修订与覆盖/缺口；争议结论仍绑定原始修订；独立审查覆盖连同原因记录——`missing`、`truncated`、无人工评分的 `abstained` 与 `cross-family-unavailable`（审查者限制记为 `cross-family: unavailable`）属于未解决，同一证据上存在人工评分则记为 `human-rated` 并引用该评分，视为已覆盖；证据为 `missing` 的准则仍然未达成。复用证据保留其来源与同一验收决定；这些状态的语义、对准则的后果与恢复仍归 `mstar-roles/references/project-manager/acceptance.md` § Coverage and stopping 所有。
