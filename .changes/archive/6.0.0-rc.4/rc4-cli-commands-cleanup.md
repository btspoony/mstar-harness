---
category: Changed
packages: root, cli, commands, opencode-v2
---

- **CLI/commands pre-GA cleanup:** the OpenCode adapter now reads V2 doctor warnings (`getOpencodeDoctorWarningsV2`) and the dead V1 OpenCode host-health module is removed.
- Removed the empty `cli.aliases` plumbing from `CliSyntax`, command admission, CLI registration, and every command definition.
- Removed stale deleted-package/roadmap text and genuinely tautological or stale comments in `packages/cli/src`, `packages/commands/src`, and `packages/opencode-v2/src`, and fixed the unresolved `fixture-navigation` comment pointer.

<!-- CN -->
- **CLI/commands 预发布前清理：** OpenCode adapter 现改用 V2 doctor warning（`getOpencodeDoctorWarningsV2`），并删除已无引用的 V1 OpenCode host-health 模块。
- 从 `CliSyntax`、命令准入、CLI 注册及全部命令定义中移除空的 `cli.aliases` 管道。
- 移除 `packages/cli/src`、`packages/commands/src`、`packages/opencode-v2/src` 中已删除包/roadmap 的过期文本以及真正同义反复或过期的注释，并修复失效的 `fixture-navigation` 注释指针。
