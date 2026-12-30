---
category: Fixed
packages: root, commands
---

- Reworded the `audit.decision-eval` command description in `packages/commands/src/families/audit.ts` from `calibration eval` to `calibration evaluation` so the HOL plugin security scanner no longer raises a false-positive `DANGEROUS_DYNAMIC_EXECUTION` finding on the prose preceding the parenthetical mode list.

<!-- CN -->
- 将 `packages/commands/src/families/audit.ts` 中 `audit.decision-eval` 命令描述的 `calibration eval` 改为 `calibration evaluation`，消除 HOL 插件安全扫描器对括号模式列表前英文文案误报 `DANGEROUS_DYNAMIC_EXECUTION` 高危告警的问题。
