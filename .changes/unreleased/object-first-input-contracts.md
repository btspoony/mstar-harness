---
category: Changed
packages: cli, commands
---

- **Support-family actions admit only the fields they consume.** `sdd workspace/task-brief/review-package/check-context/checkpoint/resume/exec`, `run origin`, `dispatch validate` and `roles direct` now refuse a sibling action's field instead of silently stripping it, and CLI help, `schema` and MCP action admission publish the same field set.
- **Conditional fields are stated.** `sdd resume --reconciled` is accepted only with `--reset`, and `sdd exec --task-review` requires `--task` with `--operation`; `roles direct --facts` no longer accepts another selection field. A call that supplied a field its handler ignored now refuses with a usage diagnostic.

<!-- CN -->
- **支撑族动作只接受自身消费的字段。** `sdd workspace/task-brief/review-package/check-context/checkpoint/resume/exec`、`run origin`、`dispatch validate` 与 `roles direct` 现在拒绝兄弟动作的字段，不再静默剥离；CLI help、`schema` 与 MCP 动作准入发布同一字段集。
- **条件字段显式化。** `sdd resume --reconciled` 仅与 `--reset` 一起接受，`sdd exec --task-review` 需要 `--task` 与 `--operation`；`roles direct --facts` 不再接受其他选择字段。此前被处理器忽略的字段现在会以 usage 诊断拒绝。
