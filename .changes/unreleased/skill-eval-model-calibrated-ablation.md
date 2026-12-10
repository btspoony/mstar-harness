---
category: Added
packages: root
---

- Added the **model-calibrated ablation contract** to the `skill-eval` harness: a declared `EvaluationProfile` (observed model/host, effort and request settings, usage basis, resume and tool-loading support) and a one-finding `AblationSpec` (source failure, pinned baseline commit, completion criteria, rollback, held-out boundary, re-evaluation owner), with a cohort that must include long work, current hard failures, and a removal sentinel for every removed check.
- `prepare` accepts that document, validates it (including corpus membership and, when the corpus defines one, equality with the held-out split), records it in `manifest.json`, and folds it into `configHash` only when present, so previously recorded manifests keep verifying.
- Reports publish protected-risk failures by unit id, cap outcomes, the declared finding, and the child-cost limitation: usage events carry no parent/child attribution, so child cost stays `null` instead of being inferred.
- `compareRunDirectories` refuses two findings or two profiles as one experiment, labels every metric static or observed, discloses sampling below three repeats per arm, and refuses a mixed or divergent held-out boundary.
- Documented the adoption/rollback procedure and the model/host re-evaluation trigger in the testing ADR; the record stays proposed until real-model evidence exists.

<!-- CN -->
- 为 `skill-eval` 引入**模型标定消融契约**：声明式 `EvaluationProfile`（观测模型/宿主、effort 与请求设置、用量口径、resume 与工具加载能力）与单 finding `AblationSpec`（源失败、固定基线提交、完成判据、回滚、held-out 边界、复评负责人），cohort 必须包含长任务、当前硬失败，以及每个被移除检查对应的失败哨兵。
- `prepare` 接受该文档并校验（语料成员、语料定义 held-out 时要求与之一致），写入 `manifest.json`，仅在存在时纳入 `configHash`，既有 manifest 仍可校验。
- 报告按 unit id 发布 protected-risk 失败、cap 结果、声明的 finding 与子代理成本限制：用量事件不含父子归属，子成本保持 `null` 而不推断。
- `compareRunDirectories` 拒绝把两个 finding 或两个 profile 当作同一实验，为每个指标标注 static/observed，披露每臂不足 3 次重复的抽样限制，并拒绝 mixed 或 divergent 的 held-out 边界。
- 在 testing ADR 记录采纳/回滚流程与模型/宿主复评触发条件；在真实模型证据出现前保持 proposed。
