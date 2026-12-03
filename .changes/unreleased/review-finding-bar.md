---
category: Changed
packages: root
---

- **Review reports a higher-severity bar:** L2 task review, L3 plan QC, audit and PR review now report only defects with a concrete, reachable normal-path trigger and an observable wrong outcome, or a separately demonstrated security / data-loss / public-contract failure. Extremely rare edge cases, theoretical race windows, corrupted external state with no current producer, hypothetical future callers and defensive-hardening requests are omitted or advisory unless the Assignment explicitly scopes edge-case/concurrency hardening; theoretical constructibility no longer earns Critical/Warning/Important/must-fix, and rejected candidates start no automatic fix loop. Rule SSOT → `mstar-review-qc/references/review-responsibility-boundaries.md` § Default finding bar.

<!-- CN -->
- **审查报告门槛提高**：L2 任务审查、L3 计划 QC、审计与 PR 审查现在只报告具备具体、可达正常路径触发条件与可观察错误结果（或单独证实的 security / 数据丢失 / 公共契约失败）的缺陷。极罕见边界情形、理论竞态窗口、无当前生产者的外部状态损坏、假设的未来调用方与防御性加固请求一律省略或仅作提示，除非 Assignment 显式限定边界/并发加固；理论上可构造不再使候选成为 Critical/Warning/Important/must-fix，被拒候选不触发自动修复循环。规则 SSOT → `mstar-review-qc/references/review-responsibility-boundaries.md` § Default finding bar。
