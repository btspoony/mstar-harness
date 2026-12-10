---
category: Added
packages: root
---

- Added a **selection evidence fixture** for the admitted tools: `packages/omp/test/tool-selection.test.ts` asserts that a fixed task list maps every intent to exactly one record's declared `routingIntents` and that its receipt table covers exactly the admitted inventory, reading the shipped manifest directly with no local routing table.
- The fixture is deterministic, model-free and static: it evidences that the declared capability surface is total and unambiguous, and claims no model efficacy or observed routing behavior.

<!-- CN -->
- 新增准入工具的**选择证据 fixture**：`packages/omp/test/tool-selection.test.ts` 断言固定任务集的每个意图在清单的 `routingIntents` 中恰有一个所属记录，且 fixture 回执集合与准入清单完全一致；直接读取随仓清单，不维护第二份路由表。
- 该 fixture 确定性、不调用模型且为静态断言：证明声明的能力面完整且无歧义，不声称模型有效性或实际路由行为。
