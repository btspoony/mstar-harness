---
category: Fixed
packages: root
---

- **`mstar sdd exec` publishes the refusal shape its sibling SDD verbs publish**: a resume cause that is an input mistake (`resume.unknown-task`, `resume.missing-operation` / `missing-task`, `resume.operation-mismatch`, `resume.invalid-boundary`) exits 2 with the `usage` status `sdd checkpoint` and `sdd resume` already return, instead of `refused` with the same exit code.
- **Every resume cause names its own repair** in `sdd exec`: the plan's declared tasks, the plan that owns the checkpoint, the settle-then-rebuild route for a live operation, the `--reset --reconciled` rebuild for an unreadable checkpoint, or the recorded task/operation pair — replacing one settle-the-operation text that most causes could not use.

<!-- CN -->
- **`mstar sdd exec` 发布与同级 SDD 动词一致的拒绝形态**：属于输入错误的 resume 原因（`resume.unknown-task`、`resume.missing-operation` / `missing-task`、`resume.operation-mismatch`、`resume.invalid-boundary`）以退出码 2 的 `usage` 状态返回（与 `sdd checkpoint`、`sdd resume` 相同），不再返回 `refused`。
- **每个 resume 原因各自给出可执行修复**：计划已声明的任务、拥有该 checkpoint 的计划、进行中操作的 settle 后重建路径、不可读 checkpoint 的 `--reset --reconciled` 重建、或记录过的 task/operation 组合，替代大多数原因无法使用的统一 settle 操作文案。
