---
category: Fixed
packages: commands, cli
---

- **SDD commands advertise the inputs they enforce.** `sdd workspace` requires `planId`; `sdd task-brief` requires `planFile` and `taskNumber`; `sdd review-package` requires `base` and `head`; `sdd check-context` requires `context` and `kind`. `controlRoot`, `outfile`, and `target` stay optional. `--help` lists those required inputs, and `--context` names the six required fields of the execution-context document (`planId`, `workingBranch`, `controlHarnessRoot`, `featureCwd`, `planFile`, `sddDir`). The document schema is published as `payloadSchemas.contextDocument`.
- **One SDD refusal lists every missing or invalid field.** A call that omits several required inputs, or a context document with several empty or relative fields, returns one usage envelope whose diagnostics name each field. `taskNumber` must be a positive integer, and that failure is included in the same refusal. `controlRoot`, `outfile`, and `target` are unchanged.

<!-- CN -->
- **SDD 命令按实际强制规则声明输入。** `sdd workspace` 要求 `planId`；`sdd task-brief` 要求 `planFile` 与 `taskNumber`；`sdd review-package` 要求 `base` 与 `head`；`sdd check-context` 要求 `context` 与 `kind`。`controlRoot`、`outfile` 与 `target` 仍为可选。`--help` 列出这些必填输入，`--context` 写明执行上下文文档的六个必填字段（`planId`、`workingBranch`、`controlHarnessRoot`、`featureCwd`、`planFile`、`sddDir`）。文档 schema 以 `payloadSchemas.contextDocument` 发布。
- **一次 SDD 拒绝列出每一个缺失或无效字段。** 一次调用若缺少多个必填输入，或上下文文档里有多个空值或相对路径，会返回一份 usage 信封，其 diagnostics 逐项点名。`taskNumber` 必须是正整数，该失败与其他字段写在同一次拒绝里。`controlRoot`、`outfile` 与 `target` 的行为不变。
