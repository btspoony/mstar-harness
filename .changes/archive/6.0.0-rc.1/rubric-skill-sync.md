---
category: Changed
packages: root
---

- Added the product-review rubric (`docs/product-review-rubric.md`) (revision `r1`, five separately reported dimensions with observable 0–4 anchors) and the blind-review rating record (`docs/product-review-rating-record.md`) template as documents only: no judge service, scoring dependency, store row, command or automatic completion, product-direction or merge gate. No human-rated anchor set or judge-human agreement is recorded yet, so every score without recorded agreement is reported as `uncalibrated`.
- Updated the goal-driven delivery ADR (`docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md`) status note: the Goal Contract, prototype baseline, independent blind product-review stages and rubric/rating-record template are delivered, while human-rated anchor calibration and fixed-cohort adoption evidence stay pending; the record remains `proposed`.
- Synced skill and Assignment-template prose with shipped review contracts: `mstar-sdd` per-round `resume` review default, `mstar-use-cli` `review seats` Assignment front-matter `review_risks`/`review_handoffs` fallback, the `host-context-window` run limit row in `mstar-harness-core`, and the optional delegation and review-selection keys in the canonical Assignment Template (`sdd` requires `review_risks`, `none` allowed).

<!-- CN -->
- 新增产品评审评分标准（`docs/product-review-rubric.md`）（修订 `r1`，五个分别报告的维度与可观察的 0–4 锚点）和盲审评分记录（`docs/product-review-rating-record.md`）模板，仅作为文档存在：不附带评审服务、评分依赖、store 行、命令，也不作自动完成、产品方向或合并门禁。尚未记录人工评分锚点集或评审者-人工一致率，因此凡无已记录一致性的评分均报告为 `uncalibrated`。
- 更新目标驱动交付 ADR（`docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md`）状态说明：Goal Contract、原型基线、独立盲产品评审阶段及评分标准/评分记录模板已交付，人工锚点校准与固定队列采用证据仍待完成；该记录保持 `proposed`。
- 同步技能与 Assignment 模板文案至已交付的评审契约：`mstar-sdd` 的逐轮 `resume` 评审默认值、`mstar-use-cli` `review seats` 的 Assignment front-matter `review_risks`/`review_handoffs` 回退、`mstar-harness-core` 的 `host-context-window` 运行限制行，以及 canonical Assignment Template 中的可选 delegation 与评审选择键（`sdd` 必须声明 `review_risks`，可为 `none`）。
