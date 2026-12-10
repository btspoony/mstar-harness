---
category: Added
packages: root
---

- Added the **model-calibrated ablation contract** to the `skill-eval` harness: a declared `EvaluationProfile` (observed model/host, effort and request settings, usage basis, resume and tool-loading support) and a one-finding `AblationSpec` (source failure, pinned baseline commit, completion criteria, rollback, held-out boundary, re-evaluation owner), with a cohort that must include long work, current hard failures, and a removal sentinel for every removed check.
- `prepare` accepts that document, validates it (including corpus membership and, when the corpus defines one, equality with the held-out split), reconciles its baseline pin, model and usage basis with the recorded prepare-config facts (a contradiction is refused with its recovery), records it in `manifest.json`, and folds it into `configHash` only when present, so previously recorded manifests keep verifying.
- Reports publish protected-risk **non-pass** units by unit id — `fail`, `unverified`, `infrastructure_error` and `pending` all count, since only a demonstrated pass clears the protection — cap outcomes, the declared finding including usage basis, resume and tool loading, and the child-cost limitation: usage events carry no parent/child attribution, so child cost stays `null` instead of being inferred.
- `compareRunDirectories` refuses two findings or two profiles (model, host, effort, request settings, usage basis, resume and tool loading) as one experiment, labels every metric static or observed, refuses a report whose denominator omits `pendingUnits` or whose unit row omits `caseId`, `caseSplit` or a positive-integer `repeat`, counts fully recorded repeats for its sampling disclosure, distinguishes a refusal from an identity mismatch by result shape, and refuses a mixed or divergent held-out boundary.
- Documented the adoption/rollback procedure and the model/host re-evaluation trigger in the testing ADR; the record stays proposed until real-model evidence exists.

<!-- CN -->
- 为 `skill-eval` 引入**模型标定消融契约**：声明式 `EvaluationProfile`（观测模型/宿主、effort 与请求设置、用量口径、resume 与工具加载能力）与单 finding `AblationSpec`（源失败、固定基线提交、完成判据、回滚、held-out 边界、复评负责人），cohort 必须包含长任务、当前硬失败，以及每个被移除检查对应的失败哨兵。
- `prepare` 接受该文档并校验（语料成员、语料定义 held-out 时要求与之一致），将其基线 pin、模型与用量口径与 prepare 配置记录的对应事实对齐（矛盾时以具名恢复方式拒绝），写入 `manifest.json`，仅在存在时纳入 `configHash`，既有 manifest 仍可校验。
- 报告按 unit id 发布 protected-risk **非通过** unit（`fail`、`unverified`、`infrastructure_error` 与 `pending` 均计入，只有被证明的 pass 才算清除保护）、cap 结果、包含用量口径/resume/工具加载的声明 finding，以及子代理成本限制：用量事件不含父子归属，子成本保持 `null` 而不推断。
- `compareRunDirectories` 拒绝把两个 finding 或两个 profile（模型、宿主、effort、请求设置、用量口径、resume、工具加载）当作同一实验，为每个指标标注 static/observed，拒绝 denominator 缺少 `pendingUnits` 或 unit 行缺少 `caseId`、`caseSplit`、正整数 `repeat` 的报告，抽样披露基于完整记录的重复次数，用结果形状区分 refusal 与身份不匹配，并拒绝 mixed 或 divergent 的 held-out 边界。
- 在 testing ADR 记录采纳/回滚流程与模型/宿主复评触发条件；在真实模型证据出现前保持 proposed。
