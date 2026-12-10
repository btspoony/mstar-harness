---
category: Fixed
packages: engine, root
---

- **Role capability triggers fail closed again:** any present `trigger` outside `CAPABILITY_TRIGGER_FACTS` is refused as `roles.capability.trigger.unknown` during declaration validation, and `selectCapabilityClosure` refuses an unknown supplied task-fact trigger instead of quietly selecting nothing. The canonical role packages stay clean.
- **`/amazing-pr-review` advertises its direct single-seat output only:** `quick` is the tier the direct entry runs, while `default`/`deep` independent verdicts and the posted GitHub review stay with the lead pipeline. The PR-review pipeline and tier intros state the same boundary, and a direct report keeps a minimal `type` / `generated_at` / `head` / `base` frontmatter so a later re-review can locate it and re-check its findings. That provenance never stands in for a settled lead tally or independent-seat coverage, so without separately proven lead coverage of the old diff a lead re-review scans the full target diff.

<!-- CN -->
- **角色能力 trigger 恢复 fail closed**：声明校验中任何存在的 `trigger` 若不在 `CAPABILITY_TRIGGER_FACTS` 内，即以 `roles.capability.trigger.unknown` 拒绝；`selectCapabilityClosure` 对未知的调用方 trigger 同样拒绝，不再静默选空。canonical 角色包保持零违规。
- **`/amazing-pr-review` 只声明 direct 单席产出**：`quick` 是 direct 入口实际执行的档位，`default`/`deep` 的独立裁决与 GitHub review 发布仍归 lead 流水线。PR review 流水线与档位引言同步说明该边界；direct 报告保留 `type` / `generated_at` / `head` / `base` 最小 frontmatter，使后续 re-review 能定位该报告并复检其 findings。该 provenance 不能替代已结算的 lead tally 或独立席位覆盖，因此在没有另行证明旧 diff 的 lead 覆盖时，lead re-review 会完整扫描目标 diff。
