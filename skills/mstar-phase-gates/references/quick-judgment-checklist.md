# Quick judgment checklist

## 快速判定（PM）

先按 **Red / Yellow** 分类（`mstar-phase-gates` § Decision Rules）：只有 Red 阻断，Yellow 记 `recovery.warnings[]` 后继续。机械字段已由引擎命令托管：`mstar lint --profile mstar --type plan <file>`（Goal Contract / revision / 六列 criteria / `Satisfies` / verification 组合；默认 `generic` profile 以 exit 2 拒绝 `--type plan`）、`mstar roles dispatch <assignment>`、`mstar worktree verify --workflow <id> --entry|--plan <id>`。

**Red（任一命中则 `Gate decision: blocked`）**

1. 是否越过安全 / 合并 / 存储完整性边界（直接向 `main` 提交功能、未授权 PR merge、绕过原子写锁或路径约束）？
2. 是否存在明确的盲包污染（`verify.packet-contaminated`）？
3. 是否存在已显式打开且未处置的 Steering Memo（`coordination.steering-unresolved`）？

**Yellow（advisory 警告，不阻断）**

- 本地 QC 报告 / PM Acceptance 报告缺失或不完美：提供时如实记录元数据，缺失或 lint 不完美写 `recovery.warnings[]`。
- plan 质量 lint（`lint.plan-quality.*`）、`delivery-compass.md` 表头不匹配、缺失 checkpoints / `manifest.json`、本地 squash 合并证明不匹配、缺失可选字段或本地 layer ref：警告后继续。
- 质量兜底看 PR CI、`mstar-inspector` 与 Steering Memo；语义判断项（如目标判据能否排除错误结果）只作提示，不作硬门禁。

> 迭代级活动（specs/ADR promotion / iteration-close）见 `mstar-iteration`；per-plan compound 见 `mstar-knowledge`。
