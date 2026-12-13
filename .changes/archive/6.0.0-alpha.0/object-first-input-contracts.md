---
category: Breaking
packages: cli, commands
---

- **Support-family actions admit only the fields they consume.** `sdd workspace/task-brief/review-package/check-context/checkpoint/resume/exec`, `run origin`, `dispatch validate` and `roles direct` now refuse a sibling action's field instead of silently stripping it; a call that used to succeed while the handler ignored that field now exits 2. CLI help, `schema` and MCP action admission publish the same field set.
- **Conditional fields are stated.** `sdd resume --reconciled` is accepted only with `--reset`, and `sdd exec --task-review` requires `--task` with `--operation`; `roles direct --facts` no longer accepts another selection field, and `--assignment` refuses together with `--request-kind`. Each refusal names every offending field in one usage diagnostic, including a parser-known foreign flag merged with the missing fields of the selected action.

<!-- CN -->
- **支撑族动作只接受自身消费的字段。** `sdd workspace/task-brief/review-package/check-context/checkpoint/resume/exec`、`run origin`、`dispatch validate` 与 `roles direct` 现在拒绝兄弟动作的字段，不再静默剥离；此前处理器忽略该字段却仍成功的调用现在以退出码 2 拒绝。CLI help、`schema` 与 MCP 动作准入发布同一字段集。
- **条件字段显式化。** `sdd resume --reconciled` 仅与 `--reset` 一起接受，`sdd exec --task-review` 需要 `--task` 与 `--operation`；`roles direct --facts` 不再接受其他选择字段，`--assignment` 与 `--request-kind` 同时出现会被拒绝。每个拒绝都会在一条 usage 诊断中列出全部违规字段，包括解析器已知的外部 flag 与所选动作的缺失字段合并报告。
