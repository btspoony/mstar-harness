---
category: Fixed
packages: commands
---

- **Cleanup recovery hints render shell-safe and workflow/harness-bound:** setup-rollback, recorded-head, detached, locked/dirty, and merge-evidence recovery hints now route through the shared command renderer, quoting paths with spaces, naming the selected workflow and explicit harness, omitting absent session/harness flags, and stating the discard promotion and scope preconditions.

<!-- CN -->
- **清理恢复提示改为 shell 安全且绑定工作流/harness：** setup-rollback、recorded-head、detached、locked/dirty 与 merge-evidence 恢复提示现统一通过共享命令渲染器输出：含空格路径会正确加引号，重试命令带上所选 workflow 与显式 harness，缺失的 session/harness 参数不再输出占位符，并明确 discard 的 promotion 与 scope 前置条件。
