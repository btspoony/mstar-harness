---
category: Changed
packages: root,engine
---

- **Screenshot/video criteria require `visual-e2e`.** A plan whose criterion declares evidence type `screenshot/video` now refuses plan lock with `lint.plan.prototype.mode` unless `ui_verification_mode` is the owner-confirmed `visual-e2e`; the refusal names the declared mode and the recovery. `unit-lint` and `N/A` keep their confirmed prototype declaration as a design baseline, their criteria stay `N/A`, and they owe no capture.
- The mode boundary is explicit in the phase-gate, task-handoff and acceptance policies: only `visual-e2e` owes the local capture task, its scenario records and its acceptance readback.

<!-- CN -->
- **screenshot/video 判据只属于 `visual-e2e`。** criterion 声明 evidence type `screenshot/video` 时，若 `ui_verification_mode` 不是 owner 确认的 `visual-e2e`，plan 锁现在以 `lint.plan.prototype.mode` 拒绝，并报出实际模式与修复方式；`unit-lint` 与 `N/A` 可保留已确认的 prototype 声明作为设计基线，但其判据保持 `N/A`，也不承担任何 capture。
- phase-gate、task-handoff 与 acceptance 策略明确了该模式边界：只有 `visual-e2e` 承担本地 capture task、其 scenario 记录与 acceptance 复读。
