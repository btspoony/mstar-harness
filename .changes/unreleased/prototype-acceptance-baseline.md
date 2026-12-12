---
category: Breaking
packages: root
---

- **Confirmed prototype revision at plan admission:** a `visual-e2e` or `unit-lint` plan, and any plan whose criteria judge `screenshot/video`, now declares `prototype_revision` and `prototype_confirmation: owner-confirmed`, and each visual criterion names that revision while a nonvisual criterion keeps `N/A`. A missing declaration or confirmation, a criterion naming another revision, or a nonvisual criterion naming one refuses lock; prototype confirmation approves a design baseline only and authorizes no implementation or merge.
- **Dual-baseline evidence record:** a task report's `Scenario:` block now carries `Criterion`, `Contract revision`, `Prototype revision`, `Contract result` and `Prototype result` from exactly `match | mismatch | missing`, and `Artifact: missing` states both results as `missing`. Report lint refuses a block that names a revision other than the plan's declared `goal_contract_revision` or `prototype_revision` only when given the plan (`mstar lint <report> --type report --plan <plan-file>`), naming both values; without `--plan` it proves structure only.
- **Prototype revision as the acceptance baseline:** both ADR criterion 15 iteration references and the PM acceptance procedure now judge final visual and behavioral evidence against the confirmed prototype revision beside the Goal Contract. A result that matches one baseline but not the other is a finding for acceptance, a later prototype change resets only that comparison's results to `missing`, and a human rating never substitutes for a named result.
- The plan template and every shared plan renderer (engine, CLI, dsh, omp test support) carry the two prototype declarations: a visual or behavioral fixture emits them, another fixture emits them only on request, and the template's capture checklist records the five dual-baseline fields per scenario.

<!-- CN -->
- **计划准入要求已确认的原型 revision：** `visual-e2e` 或 `unit-lint` 的 plan、以及任何以 `screenshot/video` 判定 criterion 的 plan，现须声明 `prototype_revision` 与 `prototype_confirmation: owner-confirmed`；每条视觉 criterion 写明该 revision，非视觉 criterion 保持 `N/A`。缺少声明或确认、criterion 写错 revision、或非视觉 criterion 写了 revision 均拒绝锁 plan；原型确认只批准设计基线，不构成实现或合并授权。
- **双基线证据记录：** task report 的 `Scenario:` 块现须包含 `Criterion`、`Contract revision`、`Prototype revision`、`Contract result` 与 `Prototype result`，两个结果只能取 `match | mismatch | missing`，`Artifact: missing` 时两个结果都写 `missing`。只有在传入 plan 时（`mstar lint <report> --type report --plan <plan-file>`），report lint 才把块内 revision 与 plan 声明的 `goal_contract_revision`、`prototype_revision` 对比，写出双方取值并拒绝过期记录；不给 `--plan` 时只校验结构。
- **原型 revision 成为验收基线：** ADR criterion 15 的两处 iteration 引用与 PM 验收流程现要求最终视觉与行为证据同时对照已确认的原型 revision 和 Goal Contract。只匹配一方即为验收 finding；原型后续变更只把该对照的结果重置为 `missing`，不影响 criterion；人工评分不能替代具名结果。
- plan 模板与全部共享 plan renderer（engine、CLI、dsh、omp 测试支持）都带上这两个原型声明：视觉或行为 fixture 自动产出，其他 fixture 仅在显式要求时产出；模板的取证清单要求每个 scenario 记录五个双基线字段。
