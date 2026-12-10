---
category: Added
packages: root
---

- Added a **synthetic selection fixture** for the admitted tools: one fixed task list runs against baseline, removed-interface and overlapping-interface capability tables and reports selection errors, counterfactual retries, receipt bytes, success and boundary violations using the skill-eval row field names as a documented local subset.
- The fixture is deterministic and model-free; its baseline table is derived from each record's declared routing intents, and static inventory facts are asserted separately from the observed routing rows.

<!-- CN -->
- 新增准入工具的**合成选择 fixture**：固定任务集分别跑基线、移除接口、重叠接口三张能力表，按 skill-eval 行字段名（文档化的本地子集）记录选择错误、反事实重试、回执字节、成功数与边界违规。
- 该 fixture 确定性且不调用模型；基线表由每条记录声明的路由意图推导，静态清单事实与实际路由行分开断言。
