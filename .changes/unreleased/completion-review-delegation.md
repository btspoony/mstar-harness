---
category: Changed
packages: root
---

- **Bounded lead execution and context-partitioned delegation policy (#1090):** `project-manager.md` § PM Execution Boundary is now the single rule table for stay-in-lead versus must-dispatch decisions, including the `DelegationDecision` record contract (`project-manager/dispatch-and-assignment.md`), protected controls and PM Acceptance; blanket lead-implementation bans in the affected skill references (`mstar-dispatch-gates`, `mstar-iteration`, `mstar-sdd`, `mstar-pr-loop`, and `project-manager/operating-contract.md`) are replaced by qualified one-line cross-references while PM-only dispatch, anti-recursion, worktree isolation, protected controls and PM Acceptance stay intact.

<!-- CN -->
- **Bounded lead execution 与 context-partitioned delegation 策略（#1090）：** `project-manager.md` § PM Execution Boundary 现为 stay-in-lead / must-dispatch 决策及 `DelegationDecision` 记录契约（`project-manager/dispatch-and-assignment.md`）、protected controls、PM Acceptance 的单一规则表；受影响 skill 参考文件（`mstar-dispatch-gates`、`mstar-iteration`、`mstar-sdd`、`mstar-pr-loop` 与 `project-manager/operating-contract.md`）中一刀切禁止 lead 实现的表述改为限定语境的单句交叉引用，同时保留 PM-only dispatch、anti-recursion、worktree isolation、protected controls 与 PM Acceptance。
